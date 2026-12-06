import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Camera,
  CameraOff,
  ScanFace,
  AlertCircle,
  Clock,
  Eye,
  CheckCircle,
  Sparkles,
  ClipboardPenLine,
  X,
  Volume2,
  VolumeX,
  ShieldCheck,
  UserCheck,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Search,
  CalendarOff,
  Lock,
} from 'lucide-react';
import { getWIBDateString } from '../utils/timezone.ts';
import { getHolidayInfoForDate, formatIndonesianShortDate } from '../utils/holidays.ts';
import {
  initFaceApi,
  detectFaceMediaPipeVideo,
  extractDescriptorFromLandmarks,
  matchFaceToStudents,
  updateChallengeLivenessFromResult,
  createInitialChallengeLivenessState,
  getChallengeMeta,
  ChallengeLivenessState,
  LivenessChallengeAction,
  playAttendanceSound,
} from '../utils/faceRecognition.ts';
import {
  showAttendanceSuccess,
  showDuplicateAlert,
  showUnrecognizedAlert,
  showSuccess,
  showError
} from '../utils/sweetalert.ts';
import { Student, AttendanceRecord, SystemSettings } from '../types/index.ts';

interface RegisteredStudentData {
  student_id: number;
  student_name: string;
  nis: string;
  class_name: string;
  photo_url?: string;
  descriptors: number[][];
}

interface AbsensiPageProps {
  settings: SystemSettings;
}

export const AbsensiPage: React.FC<AbsensiPageProps> = ({ settings }) => {
  const lateCutoffTime = settings.late_cutoff_time || '07:15';
  const todayWibDate = getWIBDateString();
  const todayHoliday = getHolidayInfoForDate(todayWibDate, settings);
  const isAttendanceLocked = todayHoliday.isHoliday && todayHoliday.blockAttendance;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState<boolean>(true);
  const [registeredStudents, setRegisteredStudents] = useState<RegisteredStudentData[]>([]);
  const [recentAttendances, setRecentAttendances] = useState<AttendanceRecord[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Recognition UI state
  const [liveness, setLiveness] = useState<ChallengeLivenessState>(() =>
    createInitialChallengeLivenessState()
  );
  const [activeAction, setActiveAction] = useState<LivenessChallengeAction | null>(null);
  const [livenessMessage, setLivenessMessage] = useState<string>('Menyiapkan kamera...');
  const [livenessProgress, setLivenessProgress] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(7);
  const [stepLabel, setStepLabel] = useState<string>('1/2');
  const [faceDetectedInFrame, setFaceDetectedInFrame] = useState<boolean>(false);
  const [isProcessingAttendance, setIsProcessingAttendance] = useState<boolean>(false);

  // Refs to prevent stale closures inside requestAnimationFrame loop
  const livenessRef = useRef<ChallengeLivenessState>(createInitialChallengeLivenessState());
  const isProcessingRef = useRef<boolean>(false);
  const unrecognizedStreakRef = useRef<number>(0);
  const noFaceFramesRef = useRef<number>(0);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const registeredStudentsRef = useRef<RegisteredStudentData[]>([]);

  // Manual Attendance Modal
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [allStudents, setAllStudents] = useState<Student[]>([]);
  const [manualSearch, setManualSearch] = useState('');
  const [manualClassFilter, setManualClassFilter] = useState('Semua Kelas');
  const [manualDate, setManualDate] = useState<string>(() => getWIBDateString());
  const [manualStudentId, setManualStudentId] = useState<number | ''>('');
  const [manualStatus, setManualStatus] = useState<'Hadir' | 'Terlambat' | 'Izin' | 'Sakit'>('Izin');
  const [manualNotes, setManualNotes] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    registeredStudentsRef.current = registeredStudents;
  }, [registeredStudents]);

  const loadRegisteredDescriptors = async () => {
    try {
      const res = await fetch('/api/students/descriptors');
      const data = await res.json();
      if (data.success && Array.isArray(data.data)) {
        setRegisteredStudents(data.data);
      }
    } catch (err) {
      console.error('Failed to load face descriptors:', err);
    }
  };

  const loadAllStudents = async () => {
    try {
      const res = await fetch('/api/students');
      const data = await res.json();
      if (data.success && Array.isArray(data.students)) {
        setAllStudents(data.students);
      }
    } catch (err) {
      console.error('Failed to load students list:', err);
    }
  };

  const loadRecentAttendances = async () => {
    try {
      const res = await fetch('/api/attendance/stats/today');
      const data = await res.json();
      if (data.success && Array.isArray(data.recentAttendances)) {
        setRecentAttendances(data.recentAttendances);
      }
    } catch (err) {
      console.error('Failed to load recent attendances:', err);
    }
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await initFaceApi('/models');
        if (mounted) {
          setModelLoading(false);
          await Promise.all([
            loadRegisteredDescriptors(),
            loadAllStudents(),
            loadRecentAttendances(),
          ]);
        }
      } catch (err) {
        console.error('Face-api init error:', err);
        if (mounted) {
          setModelLoading(false);
          setCameraError('Gagal memuat model neural network wajah.');
        }
      }
    })();

    return () => {
      mounted = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const resetLivenessState = useCallback(() => {
    const initial = createInitialChallengeLivenessState(livenessRef.current?.challenges[0]);
    livenessRef.current = initial;
    unrecognizedStreakRef.current = 0;
    noFaceFramesRef.current = 0;
    setLiveness(initial);
    setActiveAction(initial.challenges[0]);
    setLivenessProgress(0);
    setRemainingSeconds(7);
    setStepLabel('1/2');
    const firstMeta = getChallengeMeta(initial.challenges[0]);
    setLivenessMessage(`Arahkan wajah ke kamera · Langkah 1/2: ${firstMeta.instruction}`);
  }, []);

  // Camera start / stop
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setFaceDetectedInFrame(false);
    resetLivenessState();
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  }, [resetLivenessState]);

  useEffect(() => {
    if (isAttendanceLocked && cameraActive) {
      stopCamera();
    }
  }, [isAttendanceLocked, cameraActive, stopCamera]);

  const startCamera = async () => {
    if (isAttendanceLocked) {
      await showError(
        'Absensi Ditutup (Hari Libur)',
        `Hari ini (${formatIndonesianShortDate(todayWibDate)}) ditetapkan sebagai ${todayHoliday.name}. Pemindai wajah sedang dikunci.`
      );
      return;
    }

    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30 },
          facingMode: 'user',
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play();
          setCameraActive(true);
          resetLivenessState();
        };
      }
    } catch (err: unknown) {
      console.error('Camera access error:', err);
      const errorMsg = err instanceof Error ? err.message : 'Kamera tidak dapat diakses.';
      setCameraError(`Izin kamera diperlukan: ${errorMsg}. Silakan berikan izin webcam di browser.`);
    }
  };

  // Auto-submit attendance immediately upon blink + face match (no manual confirmation)
  const autoSubmitAttendance = useCallback(
    async (studentId: number) => {
      if (isProcessingRef.current) return;
      isProcessingRef.current = true;
      setIsProcessingAttendance(true);

      try {
        const res = await fetch('/api/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            student_id: studentId,
            method: 'face',
            notes: 'Presensi otomatis AI Face Recognition',
          }),
        });

        const data = await res.json();

        if (res.status === 403 || data.isHoliday) {
          if (soundEnabledRef.current) playAttendanceSound(true);
          await showError(
            'Hari Libur Sekolah',
            data.message || 'Absensi ditutup karena hari ini merupakan hari libur.'
          );
        } else if (res.status === 409 || data.isDuplicate) {
          if (soundEnabledRef.current) playAttendanceSound(true);
          await showDuplicateAlert(
            data.message.split(' (NIS:')[0] || 'Siswa',
            data.existing?.time || 'Hari ini',
            data.existing?.status || 'Tercatat'
          );
        } else if (data.success && data.record) {
          const isLate = data.record.status === 'Terlambat';
          if (soundEnabledRef.current) playAttendanceSound(isLate);

          await loadRecentAttendances();

          await showAttendanceSuccess({
            studentName: data.record.student_name,
            nis: data.record.nis,
            className: data.record.class_name,
            time: data.record.time,
            status: data.record.status,
            photoUrl: data.record.photo_url,
          });
        } else {
          await showError('Gagal Mencatat Absensi', data.message || 'Terjadi kesalahan sistem.');
        }
      } catch (err) {
        await showError('Kesalahan Server', 'Tidak dapat mengirim absensi ke server.');
      } finally {
        resetLivenessState();
        // Short cooldown before next student scan
        setTimeout(() => {
          isProcessingRef.current = false;
          setIsProcessingAttendance(false);
        }, 1200);
      }
    },
    [resetLivenessState]
  );

  // Trigger SweetAlert directly when face is not registered
  const triggerUnrecognizedAlert = useCallback(async () => {
    if (isProcessingRef.current) return;
    isProcessingRef.current = true;
    setIsProcessingAttendance(true);

    if (soundEnabledRef.current) playAttendanceSound(true);
    await showUnrecognizedAlert();

    resetLivenessState();
    setTimeout(() => {
      isProcessingRef.current = false;
      setIsProcessingAttendance(false);
    }, 1200);
  }, [resetLivenessState]);

  // Main recognition loop (stable, ref-driven)
  useEffect(() => {
    let animId: number;
    let isDetecting = false;

    const runRecognition = async () => {
      if (!cameraActive || !videoRef.current || !canvasRef.current) {
        animId = requestAnimationFrame(runRecognition);
        return;
      }

      if (isProcessingRef.current || isDetecting) {
        animId = requestAnimationFrame(runRecognition);
        return;
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video.readyState !== 4) {
        animId = requestAnimationFrame(runRecognition);
        return;
      }

      isDetecting = true;

      try {
        const videoWidth = video.videoWidth || 640;
        const videoHeight = video.videoHeight || 480;
        if (canvas.width !== videoWidth || canvas.height !== videoHeight) {
          canvas.width = videoWidth;
          canvas.height = videoHeight;
        }

        // 1. Ultra-fast 30-60 FPS MediaPipe tracking + neural blendshapes
        const mpFrame = await detectFaceMediaPipeVideo(video);
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (mpFrame) {
          noFaceFramesRef.current = 0;
          setFaceDetectedInFrame(true);
          const box = mpFrame.box;

          // Draw smooth bounding box around detected face
          if (ctx) {
            ctx.save();
            ctx.lineWidth = 3;
            ctx.strokeStyle = livenessRef.current.isLive ? '#10b981' : '#f59e0b';
            ctx.shadowColor = livenessRef.current.isLive ? '#10b981' : '#f59e0b';
            ctx.shadowBlur = 10;
            const r = 12;
            ctx.beginPath();
            ctx.moveTo(box.x + r, box.y);
            ctx.lineTo(box.x + box.width - r, box.y);
            ctx.quadraticCurveTo(box.x + box.width, box.y, box.x + box.width, box.y + r);
            ctx.lineTo(box.x + box.width, box.y + box.height - r);
            ctx.quadraticCurveTo(box.x + box.width, box.y + box.height, box.x + box.width - r, box.y + box.height);
            ctx.lineTo(box.x + r, box.y + box.height);
            ctx.quadraticCurveTo(box.x, box.y + box.height, box.x, box.y + box.height - r);
            ctx.lineTo(box.x, box.y + r);
            ctx.quadraticCurveTo(box.x, box.y, box.x + r, box.y);
            ctx.stroke();
            ctx.restore();
          }

          // 2. Anti-video-replay random 2-step challenge liveness + frontal verification
          const livenessResult = updateChallengeLivenessFromResult(
            livenessRef.current,
            mpFrame.rawResult,
            mpFrame.landmarks
          );
          livenessRef.current = livenessResult.updatedState;
          setLiveness(livenessResult.updatedState);
          setActiveAction(livenessResult.activeAction);
          setLivenessMessage(livenessResult.message);
          setLivenessProgress(livenessResult.progress);
          setRemainingSeconds(livenessResult.remainingSeconds);
          setStepLabel(livenessResult.stepLabel);

          // 3. Extract 128-D descriptor only after both random challenges pass AND face is frontal
          if (livenessResult.updatedState.isLive && !isProcessingRef.current) {
            const descriptor = await extractDescriptorFromLandmarks(video, mpFrame.landmarks);
            if (descriptor) {
              const matchResult = matchFaceToStudents(
                descriptor,
                registeredStudentsRef.current,
                0.56
              );

              if (matchResult.match) {
                unrecognizedStreakRef.current = 0;
                await autoSubmitAttendance(matchResult.match.student_id);
              } else {
                unrecognizedStreakRef.current += 1;
                if (unrecognizedStreakRef.current >= 2) {
                  await triggerUnrecognizedAlert();
                }
              }
            }
          }
        } else {
          noFaceFramesRef.current += 1;
          // Tolerate brief 10-frame absence before resetting & reshuffling challenge
          if (noFaceFramesRef.current >= 10) {
            setFaceDetectedInFrame(false);
            if (!isProcessingRef.current) {
              if (
                livenessRef.current.stepStartedAt !== null ||
                livenessRef.current.currentStepIndex > 0 ||
                livenessRef.current.isLive
              ) {
                resetLivenessState();
              } else {
                setLivenessMessage('Arahkan wajah ke kamera untuk memulai tantangan...');
                setLivenessProgress(0);
              }
            }
          }
        }
      } catch (err) {
        console.error('Frame recognition error:', err);
      } finally {
        isDetecting = false;
        animId = requestAnimationFrame(runRecognition);
      }
    };

    animId = requestAnimationFrame(runRecognition);
    return () => cancelAnimationFrame(animId);
  }, [cameraActive, autoSubmitAttendance, triggerUnrecognizedAlert, resetLivenessState]);

  const openManualModal = (initialStatus: 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit' = 'Izin') => {
    setManualStatus(initialStatus);
    setManualDate(getWIBDateString());
    setManualSearch('');
    setManualClassFilter('Semua Kelas');
    setManualStudentId('');
    setManualNotes('');
    setIsManualModalOpen(true);
    loadAllStudents();
  };

  // Handle Manual Attendance Submit
  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualStudentId) {
      showError('Validasi Gagal', 'Silakan pilih siswa yang akan diabsen.');
      return;
    }

    const defaultNote =
      manualStatus === 'Izin'
        ? 'Izin (dicatat manual oleh Admin)'
        : manualStatus === 'Sakit'
        ? 'Sakit (dicatat manual oleh Admin)'
        : 'Presensi manual oleh Admin';

    setManualSubmitting(true);
    try {
      const res = await fetch('/api/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          student_id: Number(manualStudentId),
          status: manualStatus,
          date: manualDate || undefined,
          method: 'manual',
          notes: manualNotes.trim() || defaultNote,
        }),
      });

      const data = await res.json();
      if (res.status === 409 || data.isDuplicate) {
        await showDuplicateAlert(
          data.message.split(' (NIS:')[0] || 'Siswa',
          data.existing?.time || 'Tanggal tersebut',
          data.existing?.status || 'Tercatat'
        );
      } else if (data.success) {
        await loadRecentAttendances();
        await showSuccess('Absensi Manual Berhasil', data.message);
        setIsManualModalOpen(false);
        setManualStudentId('');
        setManualNotes('');
      } else {
        showError('Gagal Absensi', data.message);
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat mencatat absensi manual.');
    } finally {
      setManualSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Pemindai Wajah AI Real-Time
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Ikuti 2 tantangan gerakan acak di kamera — sistem anti-video palsu memverifikasi keaktifan wajah dan mencatat absensi otomatis.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Sound Toggle */}
          <button
            onClick={() => setSoundEnabled(!soundEnabled)}
            className={`p-2.5 rounded-xl border transition-colors flex items-center gap-1.5 text-xs font-semibold ${
              soundEnabled
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}
            title={soundEnabled ? 'Suara Chime Aktif' : 'Suara Dimatikan'}
          >
            {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            <span className="hidden sm:inline">{soundEnabled ? 'Suara Aktif' : 'Mute'}</span>
          </button>

          {/* Manual Input Button (Izin / Sakit / Hadir / Terlambat) */}
          <button
            type="button"
            onClick={() => openManualModal('Izin')}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <ClipboardPenLine className="w-4 h-4 text-blue-700" />
            <span>Absen Manual (Izin / Sakit)</span>
          </button>

          {/* Camera On / Off Button */}
          {cameraActive ? (
            <button
              onClick={stopCamera}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold shadow-md shadow-rose-500/20 transition-all"
            >
              <CameraOff className="w-4 h-4" />
              <span>Matikan Kamera</span>
            </button>
          ) : (
            <button
              onClick={startCamera}
              disabled={modelLoading || isAttendanceLocked}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold shadow-md shadow-emerald-600/25 transition-all disabled:opacity-50"
            >
              {isAttendanceLocked ? <Lock className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
              <span>
                {isAttendanceLocked
                  ? 'Terkunci (Hari Libur)'
                  : modelLoading
                  ? 'Memuat Model AI...'
                  : 'Nyalakan Kamera'}
              </span>
            </button>
          )}
        </div>
      </div>

      {todayHoliday.isHoliday && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
              <CalendarOff className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-amber-950">
                Hari Libur Sekolah: {todayHoliday.name}
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                {formatIndonesianShortDate(todayWibDate)} ·{' '}
                {isAttendanceLocked
                  ? 'Pemindai wajah dan pencatatan absensi dikunci hari ini sesuai pengaturan hari libur.'
                  : 'Tanggal ini terdaftar sebagai hari libur, namun penguncian absensi dinonaktifkan.'}
              </p>
            </div>
          </div>
          {isAttendanceLocked && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-bold text-amber-900 shrink-0 self-start sm:self-center">
              <Lock className="w-3.5 h-3.5" />
              <span>Absensi Ditutup</span>
            </span>
          )}
        </div>
      )}

      {/* Main Scanner Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Viewport: Live Camera & Overlay (7 cols) */}
        <div className="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col items-center">
          {/* Camera Frame Container */}
          <div className="relative w-full aspect-[4/3] bg-slate-950 rounded-2xl overflow-hidden shadow-inner flex items-center justify-center border-4 border-slate-100">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover transform -scale-x-100 ${
                cameraActive ? 'block' : 'hidden'
              }`}
            />

            <canvas
              ref={canvasRef}
              className={`absolute inset-0 w-full h-full object-cover pointer-events-none transform -scale-x-100 ${
                cameraActive ? 'block' : 'hidden'
              }`}
            />

            {/* Zero-state when camera is turned off */}
            {!cameraActive && (
              <div className="text-center p-6 text-slate-400 max-w-sm">
                <div className="w-16 h-16 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto mb-3 text-emerald-400">
                  {isAttendanceLocked ? (
                    <CalendarOff className="w-8 h-8 text-amber-400" />
                  ) : (
                    <ScanFace className="w-8 h-8" />
                  )}
                </div>
                <h4 className="text-base font-bold text-white mb-1">
                  {isAttendanceLocked
                    ? `Absensi Ditutup · ${todayHoliday.name}`
                    : 'Kamera Sedang Tidak Aktif'}
                </h4>
                <p className="text-xs text-slate-400 mb-4 leading-relaxed">
                  {isAttendanceLocked
                    ? 'Sesuai pengaturan hari libur sekolah, pemindai wajah tidak beroperasi pada hari ini.'
                    : 'Tekan tombol di bawah untuk menyalakan webcam laptop dan memulai pemindaian wajah siswa secara langsung.'}
                </p>
                <button
                  onClick={startCamera}
                  disabled={modelLoading || isAttendanceLocked}
                  className="px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-400 text-emerald-950 font-bold rounded-xl text-xs shadow-lg shadow-emerald-500/20 hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50"
                >
                  {isAttendanceLocked
                    ? 'Absensi Dikunci (Hari Libur)'
                    : modelLoading
                    ? 'Memuat AI...'
                    : 'Mulai Pemindaian Wajah'}
                </button>
              </div>
            )}

            {/* Camera Error banner */}
            {cameraError && (
              <div className="absolute inset-x-4 top-4 p-3 rounded-xl bg-rose-950/90 border border-rose-500/50 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{cameraError}</span>
              </div>
            )}

            {/* Clean Top HUD overlay */}
            {cameraActive && (
              <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-4">
                <div className="flex justify-between items-center text-xs">
                  <span className="px-2.5 py-1 rounded-md bg-emerald-950/70 border border-emerald-500/30 text-emerald-300 font-mono text-[11px] backdrop-blur-sm">
                    REC · LIVE WEBCAM
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-slate-900/70 text-slate-300 font-mono text-[11px] backdrop-blur-sm">
                    {registeredStudents.length} Siswa Terdaftar
                  </span>
                </div>

                {faceDetectedInFrame && !liveness.isLive && (
                  <div className="self-center px-4 py-2 rounded-xl bg-slate-950/85 border border-amber-400/50 text-white text-xs font-semibold backdrop-blur-sm flex items-center gap-2.5">
                    {activeAction === 'turn_left' ? (
                      <ArrowLeft className="w-4 h-4 text-amber-300 shrink-0" />
                    ) : activeAction === 'turn_right' ? (
                      <ArrowRight className="w-4 h-4 text-amber-300 shrink-0" />
                    ) : activeAction === 'blink' || activeAction === 'blink_twice' ? (
                      <Eye className="w-4 h-4 text-amber-300 shrink-0" />
                    ) : (
                      <ScanFace className="w-4 h-4 text-emerald-300 shrink-0" />
                    )}
                    <span className="font-mono tabular-nums text-amber-300">{stepLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{livenessMessage}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-amber-200">{remainingSeconds} dtk</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Random Challenge Anti-Spoof Liveness Guidance & Progress */}
          {cameraActive && (
            <div className="w-full mt-4 p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-xs font-bold text-slate-800">
                    Verifikasi Anti-Video Palsu (Tantangan Acak)
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={resetLivenessState}
                    className="text-[11px] font-semibold text-slate-600 hover:text-emerald-700 inline-flex items-center gap-1 cursor-pointer"
                    title="Acak ulang 2 tantangan gerakan"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Acak Ulang</span>
                  </button>
                  <span className="text-xs font-mono tabular-nums font-bold text-emerald-700">
                    {livenessProgress}%
                  </span>
                </div>
              </div>

              {/* 2-Step Sequence Indicators */}
              <div className="grid grid-cols-2 gap-2">
                {liveness.challenges.map((challengeAction, idx) => {
                  const meta = getChallengeMeta(challengeAction);
                  const isDone = liveness.currentStepIndex > idx || liveness.isLive;
                  const isCurrent = liveness.currentStepIndex === idx && !liveness.isLive;
                  return (
                    <div
                      key={`${challengeAction}-${idx}`}
                      className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                        isDone
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                          : isCurrent
                          ? 'bg-amber-50 border-amber-200 text-amber-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-500'
                      }`}
                    >
                      <span className="truncate font-mono tabular-nums">
                        {idx + 1}. {meta.shortLabel}
                      </span>
                      {isDone ? (
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : isCurrent ? (
                        <span className="text-[11px] font-mono tabular-nums text-amber-700 shrink-0">
                          {faceDetectedInFrame ? `${remainingSeconds}s` : 'Aktif'}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-200 rounded-full"
                  style={{ width: `${livenessProgress}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <p className="flex items-center gap-1.5 font-medium">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{livenessMessage}</span>
                </p>
                {liveness.isLive && (
                  <span className="font-bold text-emerald-700 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Keaktifan Terverifikasi
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Viewport: Live Auto-Scan Status & Today's Recent Feed (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          {/* Status Card */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200">
            <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
              <ScanFace className="w-4 h-4 text-emerald-600" />
              <span>Status Pemindaian Otomatis</span>
            </h3>

            {isProcessingAttendance ? (
              <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 text-center space-y-2">
                <Sparkles className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                <p className="text-sm font-bold text-emerald-900">Memproses Presensi...</p>
                <p className="text-xs text-emerald-700">Mencatat hasil ke database &amp; menampilkan notifikasi.</p>
              </div>
            ) : !cameraActive ? (
              <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-500">
                Nyalakan kamera untuk memulai absensi otomatis dengan tantangan gerakan acak.
              </div>
            ) : faceDetectedInFrame ? (
              <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3">
                <ShieldCheck className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-amber-950">
                    {liveness.awaitingFrontal ? 'Hadap Lurus ke Kamera' : `Tantangan ${stepLabel}`}
                  </p>
                  <p className="text-xs text-amber-900 mt-0.5">{livenessMessage}</p>
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center">
                <ScanFace className="w-9 h-9 mx-auto text-slate-300 mb-2 stroke-[1.5]" />
                <p className="text-sm font-semibold text-slate-700">Menunggu Wajah Siswa</p>
                <p className="text-xs text-slate-400 mt-1">
                  Siswa menghadap kamera lalu mengikuti 2 instruksi acak (tengok kiri/kanan, kedip 1x, atau kedip 2x) dalam batas waktu 7 detik per langkah.
                </p>
              </div>
            )}
          </div>

          {/* Recent Attendance Live Feed */}
          <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 mb-3 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-emerald-600" />
              Presensi Terbaru Hari Ini
            </h3>

            {recentAttendances.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">
                Belum ada siswa yang tercatat hadir hari ini.
              </p>
            ) : (
              <div className="space-y-2.5">
                {recentAttendances.map((rec) => {
                  const isLate = rec.status === 'Terlambat';
                  const isIzin = rec.status === 'Izin';
                  const isSakit = rec.status === 'Sakit';
                  return (
                    <div
                      key={rec.id}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-800 truncate">{rec.student_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {rec.nis} · {rec.class_name}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isLate
                              ? 'bg-amber-100 text-amber-800'
                              : isIzin
                              ? 'bg-blue-100 text-blue-800'
                              : isSakit
                              ? 'bg-violet-100 text-violet-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {rec.status}
                        </span>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                          {rec.time}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Rules Card */}
          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/60 text-xs text-emerald-950 space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-emerald-900">
              <Clock className="w-4 h-4 text-emerald-700" />
              <span>Ketentuan Presensi Anti-Video Palsu:</span>
            </div>
            <p>
              • Wajib menyelesaikan <b>2 tantangan gerakan acak</b> (tengok kiri/kanan, kedip 1x, atau kedip 2x) dalam 7 detik per langkah.
            </p>
            <p>
              • Jika waktu habis atau wajah hilang dari frame, sistem otomatis mengacak ulang tantangan baru.
            </p>
            <p>
              • Absensi setelah pukul <b className="font-mono tabular-nums">{lateCutoffTime} WIB</b> otomatis berstatus <b>Terlambat</b>.
            </p>
          </div>
        </div>
      </div>

      {/* MODAL: Input Absensi Manual (Izin, Sakit, Hadir, Terlambat) */}
      {isManualModalOpen && (() => {
        const manualClassOptions = [
          'Semua Kelas',
          ...Array.from(new Set(allStudents.map((s) => s.class_name).filter(Boolean))).sort(),
        ];
        const filteredManualStudents = allStudents.filter((s) => {
          if (manualClassFilter !== 'Semua Kelas' && s.class_name !== manualClassFilter) {
            return false;
          }
          if (manualSearch.trim()) {
            const q = manualSearch.trim().toLowerCase();
            return (
              s.name.toLowerCase().includes(q) ||
              s.nis.toLowerCase().includes(q) ||
              s.class_name.toLowerCase().includes(q)
            );
          }
          return true;
        });

        const reasonPresets =
          manualStatus === 'Sakit'
            ? ['Demam / Kurang Sehat', 'Surat Keterangan Dokter', 'Rawat Jalan / Istirahat']
            : manualStatus === 'Izin'
            ? ['Izin Keperluan Keluarga', 'Dispensasi Lomba / Sekolah', 'Urusan Pribadi']
            : [];

        const manualHoliday = getHolidayInfoForDate(manualDate, settings);
        const isManualDateLocked = manualHoliday.isHoliday && manualHoliday.blockAttendance;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
              <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <ClipboardPenLine className="w-5 h-5 text-emerald-300" />
                  <div>
                    <h3 className="font-bold text-base">Absensi Manual Siswa (Izin / Sakit)</h3>
                    <p className="text-[11px] text-emerald-200">
                      Catat siswa yang berhalangan hadir karena izin, sakit, atau presensi manual lainnya.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsManualModalOpen(false)}
                  className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleManualSubmit} className="p-6 space-y-4 overflow-y-auto">
                {/* Filter & Search Student */}
                <div className="space-y-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                    Cari &amp; Pilih Siswa *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={manualSearch}
                        onChange={(e) => setManualSearch(e.target.value)}
                        placeholder="Cari nama atau NIS..."
                        className="w-full pl-8 pr-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                      />
                    </div>
                    <select
                      value={manualClassFilter}
                      onChange={(e) => setManualClassFilter(e.target.value)}
                      className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {manualClassOptions.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </div>

                  <select
                    value={manualStudentId}
                    onChange={(e) => setManualStudentId(e.target.value ? Number(e.target.value) : '')}
                    required
                    className="w-full px-3.5 py-2.5 text-xs text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="">
                      {filteredManualStudents.length === 0
                        ? '-- Tidak ada siswa cocok --'
                        : `-- Pilih Siswa (${filteredManualStudents.length} tersedia) --`}
                    </option>
                    {filteredManualStudents.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.nis} - {s.class_name})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Date & Status */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      Tanggal *
                    </label>
                    <input
                      type="date"
                      value={manualDate}
                      onChange={(e) => setManualDate(e.target.value)}
                      required
                      className="w-full px-3 py-2 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      Status Kehadiran *
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          { value: 'Izin', activeClass: 'bg-blue-600 text-white border-blue-600' },
                          { value: 'Sakit', activeClass: 'bg-violet-600 text-white border-violet-600' },
                          { value: 'Hadir', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
                          { value: 'Terlambat', activeClass: 'bg-amber-600 text-white border-amber-600' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setManualStatus(opt.value)}
                          className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                            manualStatus === opt.value
                              ? opt.activeClass
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.value}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Notes + Quick Presets */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    Keterangan / Alasan {manualStatus === 'Izin' || manualStatus === 'Sakit' ? `(${manualStatus})` : ''}
                  </label>
                  <input
                    type="text"
                    value={manualNotes}
                    onChange={(e) => setManualNotes(e.target.value)}
                    placeholder={
                      manualStatus === 'Sakit'
                        ? 'Contoh: Demam, surat keterangan dokter'
                        : manualStatus === 'Izin'
                        ? 'Contoh: Izin acara keluarga, dispensasi lomba'
                        : 'Catatan tambahan absensi manual'
                    }
                    className="w-full px-3.5 py-2.5 text-xs text-slate-800 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  {reasonPresets.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {reasonPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setManualNotes(preset)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {manualHoliday.isHoliday && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
                    <CalendarOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span>
                      Tanggal <b>{formatIndonesianShortDate(manualDate)}</b> adalah hari libur (<b>{manualHoliday.name}</b>).{' '}
                      {isManualDateLocked
                        ? 'Penguncian absensi hari libur sedang aktif sehingga penyimpanan absensi pada tanggal ini diblokir.'
                        : 'Anda tetap dapat mencatat manual karena penguncian hari libur tidak diaktifkan.'}
                    </span>
                  </div>
                )}

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsManualModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={manualSubmitting || isManualDateLocked}
                    className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4" />
                    <span>{manualSubmitting ? 'Menyimpan...' : `Simpan Status ${manualStatus}`}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
