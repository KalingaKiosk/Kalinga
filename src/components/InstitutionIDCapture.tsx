'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import Webcam from 'react-webcam';
import { createWorker } from 'tesseract.js';
import { expectedIdLength, isValidId } from '@/lib/id-validation';

const PICAMERA_URL = 'http://localhost:5555';
const SCAN_ANGLES = [0, 90, 180, 270] as const;

interface InstitutionIDCaptureProps {
  role: 'student' | 'employee';
  onSubmit: (data: {
    id: string;
    name: string;
    sex: string;
    age: string;
    allergies: string;
    grade_level: string;
    section: string;
    department: string;
    address: string;
    contact_number: string;
    guardian_name: string;
    guardian_contact: string;
  }) => void;
  onBack: () => void;
}

type Mode = 'choose' | 'camera' | 'manual';

interface MemberInfo {
  institution_id: string;
  member_name: string;
  sex: string;
  age: number | null;
  role: string;
  grade_level: string;
  section: string;
  department: string;
  address: string;
  contact_number: string;
  guardian_name: string;
  guardian_contact: string;
  allergies: string;
}

/**
 * Rotates an image data URL clockwise by 0, 90, 180, or 270 degrees.
 */
function rotateDataUrl(imageSrc: string, degrees: number): Promise<string> {
  if (degrees % 360 === 0) return Promise.resolve(imageSrc);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const radians = (degrees * Math.PI) / 180;
      const swapDimensions = degrees === 90 || degrees === 270;

      const canvas = document.createElement('canvas');
      canvas.width = swapDimensions ? img.height : img.width;
      canvas.height = swapDimensions ? img.width : img.height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas 2D context unavailable'));
        return;
      }

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(radians);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Failed to load image for rotation'));
    img.src = imageSrc;
  });
}

/**
 * Converts a Blob into a base64 data URL for canvas rotation and OCR.
 */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to convert snapshot blob'));
    reader.readAsDataURL(blob);
  });
}

export default function InstitutionIDCapture({ role, onSubmit, onBack }: InstitutionIDCaptureProps) {
  const [mode, setMode] = useState<Mode>('choose');
  const [institutionId, setInstitutionId] = useState('');
  const [name, setName] = useState('');
  const [sex, setSex] = useState('');
  const [age, setAge] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [section, setSection] = useState('');
  const [department, setDepartment] = useState('');
  const [address, setAddress] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianContact, setGuardianContact] = useState('');
  const [allergies, setAllergies] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [memberFound, setMemberFound] = useState<MemberInfo | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  const [piCameraAvailable, setPiCameraAvailable] = useState(false);
  const [piCameraChecked, setPiCameraChecked] = useState(false);
  const webcamRef = useRef<Webcam>(null);

  const roleLabel = role === 'student' ? 'Student' : 'Employee';

  // Check if PiCamera server is available on mount
  useEffect(() => {
    const checkPiCamera = async () => {
      try {
        const res = await fetch(`${PICAMERA_URL}/health`, { signal: AbortSignal.timeout(2000) });
        const data = await res.json();
        setPiCameraAvailable(data.status === 'ok' && data.camera_ready);
      } catch {
        setPiCameraAvailable(false);
      } finally {
        setPiCameraChecked(true);
      }
    };
    checkPiCamera();
  }, []);

  // Extract ID from OCR text — supports LRN format (XX-XXXX-XXX), plain 9 digits (students),
  // and plain 7 digits (employees). Role determines which length is preferred.
  const extractID = useCallback((text: string): string | null => {
    // LRN format always takes priority (formatted with dashes)
    const lrnMatch = text.match(/\d{2}-\d{4}-\d{3}/);
    if (lrnMatch) {
      return lrnMatch[0].replace(/-/g, '');
    }
    // Try the role-preferred length first, then the other
    const patterns = role === 'employee'
      ? [/\b\d{7}\b/, /\b\d{9}\b/]
      : [/\b\d{9}\b/, /\b\d{7}\b/];
    for (const p of patterns) {
      const m = text.match(p);
      if (m) return m[0];
    }
    return null;
  }, [role]);

  /**
   * Scans an image at 0°, then rotates 90° clockwise repeatedly (90°, 180°, 270°)
   * until an ID is detected or all 4 orientations have been checked.
   */
  const scanImageAllOrientations = useCallback(async (baseImageSrc: string): Promise<string | null> => {
    const worker = await createWorker('eng');
    try {
      for (const angle of SCAN_ANGLES) {
        setScanStatusText(angle === 0 ? 'Scanning (0°)...' : `Rotating & scanning (${angle}°)...`);
        const rotatedImage = await rotateDataUrl(baseImageSrc, angle);
        const { data: { text } } = await worker.recognize(rotatedImage);
        const extracted = extractID(text);
        if (extracted) {
          return extracted;
        }
      }
      return null;
    } finally {
      await worker.terminate();
      setScanStatusText('');
    }
  }, [extractID]);

  const populateFromMember = (member: MemberInfo) => {
    setName(member.member_name);
    setSex(member.sex || '');
    setAge(member.age ? String(member.age) : '');
    setGradeLevel(member.grade_level || '');
    setSection(member.section || '');
    setDepartment(member.department || '');
    setAddress(member.address || '');
    setContactNumber(member.contact_number || '');
    setGuardianName(member.guardian_name || '');
    setGuardianContact(member.guardian_contact || '');
    setAllergies(member.allergies || '');
  };

  const lookupMember = useCallback(async (idValue: string) => {
    if (!isValidId(idValue, role)) return;

    setLookingUp(true);
    setMemberFound(null);
    setNotFound(false);

    try {
      const res = await fetch(`/api/member/lookup?id=${encodeURIComponent(idValue)}`);
      const data = await res.json();
      if (data.found && data.member) {
        setMemberFound(data.member);
        populateFromMember(data.member);
      } else {
        setNotFound(true);
      }
    } catch {
      setNotFound(true);
    } finally {
      setLookingUp(false);
    }
  }, [role]);

  // Scan using PiCamera server (with 4-orientation client-side fallback if /scan misses)
  const scanWithPiCamera = useCallback(async () => {
    setScanning(true);
    setScanStatusText('Scanning LRN...');
    setError('');

    try {
      const res = await fetch(`${PICAMERA_URL}/scan`);
      const data = await res.json();

      if (data.found && data.lrn_digits) {
        setInstitutionId(data.lrn_digits);
        setMode('manual');
        await lookupMember(data.lrn_digits);
        return;
      }

      // If PiCamera server returned a base64 image or exposes /snapshot, run 0° -> 90° -> 180° -> 270° OCR
      let snapshotDataUrl: string | null = data.image || null;
      if (!snapshotDataUrl) {
        try {
          const snapRes = await fetch(`${PICAMERA_URL}/snapshot`);
          if (snapRes.ok) {
            const blob = await snapRes.blob();
            snapshotDataUrl = await blobToDataUrl(blob);
          }
        } catch {
          // /snapshot not available on server
        }
      }

      if (snapshotDataUrl) {
        const extracted = await scanImageAllOrientations(snapshotDataUrl);
        if (extracted) {
          setInstitutionId(extracted);
          setMode('manual');
          await lookupMember(extracted);
          return;
        }
      }

      setError('Could not detect LRN number in any orientation. Please try again or enter manually.');
    } catch {
      setError('PiCamera server not responding. Please enter the ID manually.');
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  }, [lookupMember, scanImageAllOrientations]);

  // Scan using browser webcam + tesseract.js across all 4 orientations (0°, 90°, 180°, 270°)
  const scanWithWebcam = useCallback(async () => {
    if (!webcamRef.current) return;
    const screenshot = webcamRef.current.getScreenshot();
    if (!screenshot) {
      setError('Failed to capture image. Please try again.');
      return;
    }

    setScanning(true);
    setError('');

    try {
      const extracted = await scanImageAllOrientations(screenshot);
      if (extracted) {
        setInstitutionId(extracted);
        setMode('manual');
        await lookupMember(extracted);
      } else {
        setError('Could not find LRN / Institution ID in any orientation. Please try again or enter manually.');
      }
    } catch {
      setError('OCR processing failed. Please enter the ID manually.');
    } finally {
      setScanning(false);
      setScanStatusText('');
    }
  }, [lookupMember, scanImageAllOrientations]);

  const handleIDChange = (value: string) => {
    const maxLimit = expectedIdLength(role);
    const digits = value.replace(/\D/g, '').slice(0, maxLimit);
    setInstitutionId(digits);
    setMemberFound(null);
    setNotFound(false);
    if (digits.length === maxLimit) {
      lookupMember(digits);
    }
  };

  const handleSubmit = () => {
    const expectedLen = expectedIdLength(role);
    if (!institutionId || !isValidId(institutionId, role)) {
      setError(`Please enter a valid ${expectedLen}-digit ${role === 'employee' ? 'Employee' : 'Institution'} ID.`);
      return;
    }
    if (!name.trim()) {
      setError('Please enter the member name.');
      return;
    }
    if (!sex) {
      setError('Please select Sex (Male/Female).');
      return;
    }
    onSubmit({
      id: institutionId,
      name: name.trim(),
      sex,
      age: age.trim(),
      allergies: allergies.trim(),
      grade_level: gradeLevel.trim(),
      section: section.trim(),
      department: department.trim(),
      address: address.trim(),
      contact_number: contactNumber.trim(),
      guardian_name: guardianName.trim(),
      guardian_contact: guardianContact.trim(),
    });
  };

  const inputClass = "mt-1 w-full rounded-xl border-2 border-gray-200 px-4 py-3 text-gray-900 transition-colors focus:border-indigo-500";

  return (
    <div className="flex min-h-screen flex-col bg-gray-50">
      {/* Header */}
      <div className="px-6 py-5" style={{ background: 'linear-gradient(135deg, #1a1a4e, #2d2d6b)' }}>
        <button
          onClick={mode === 'choose' ? onBack : () => { setMode('choose'); }}
          className="mb-2 flex items-center gap-1 text-sm text-blue-300/70 hover:text-white"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </button>
        <h1 className="text-2xl font-bold text-white">{roleLabel} Identification</h1>
        <p className="mt-1 text-sm text-blue-200/70">
          {mode === 'choose' && 'Choose how to enter the Institution ID'}
          {mode === 'camera' && 'Point camera at the ID card'}
          {mode === 'manual' && 'Enter or verify patient information'}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-md">
          {/* Mode Selection */}
          {mode === 'choose' && (
            <div className="space-y-4">
              <button
                onClick={() => setMode('camera')}
                className="flex w-full items-center gap-4 rounded-2xl bg-white p-5 shadow-sm transition-all hover:shadow-md"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-xl" style={{ background: '#eef0ff' }}>
                  <svg className="h-7 w-7" style={{ color: '#6c63ff' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                </div>
                <div className="text-left">
                  <div className="font-semibold text-gray-900">Scan ID Card</div>
                  <div className="text-sm text-gray-500">
                    {piCameraChecked && piCameraAvailable
                      ? 'Use PiCamera to scan the LRN from ID card'
                      : 'Use camera to scan the Institution ID from ID card'}
                  </div>
                  {piCameraChecked && piCameraAvailable && (
                    <div className="mt-1 flex items-center gap-1 text-xs text-green-600">
                      <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
                      PiCamera Connected
                    </div>
                  )}
                </div>
              </button>

              <button
                onClick={() => setMode('manual')}
                className="flex w-full items-center gap-4 rounded-2xl bg-white p-5 shadow-sm transition-all hover:shadow-md"
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-xl" style={{ background: '#f0fdf4' }}>
                  <svg className="h-7 w-7 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </div>
                <div className="text-left">
                  <div className="font-semibold text-gray-900">Enter Manually</div>
                  <div className="text-sm text-gray-500">{`Type the ${expectedIdLength(role)}-digit ${role === 'employee' ? 'Employee' : 'Institution'} ID`}</div>
                </div>
              </button>
            </div>
          )}

          {/* Camera Mode */}
          {mode === 'camera' && (
            <div className="space-y-4">
              {piCameraAvailable ? (
                /* PiCamera Mode — live MJPEG stream from Python server */
                <>
                  <div className="overflow-hidden rounded-2xl bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
