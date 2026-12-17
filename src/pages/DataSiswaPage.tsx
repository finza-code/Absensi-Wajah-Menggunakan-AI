import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  UserPlus,
  Search,
  Filter,
  Trash2,
  Edit,
  Eye,
  Camera,
  CameraOff,
  ScanFace,
  CheckCircle,
  X,
  Sparkles,
  Users,
  Save,
  Upload,
  UserCog,
  KeyRound,
  EyeOff,
  CheckCircle2,
  XCircle,
  AlertCircle,
  FileSpreadsheet,
  Download,
  FileUp,
} from 'lucide-react';
import { Student, SystemSettings, User } from '../types/index.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showSuccess, showError, showConfirm } from '../utils/sweetalert.ts';
import {
  exportStudentsToExcel,
  downloadStudentImportTemplate,
  parseStudentImportFile,
  ParsedImportStudentRow,
} from '../utils/exportReports.ts';
import {
  detectFaceAndDescriptor,
  detectFaceMediaPipeVideo,
  extractDescriptorFromLandmarks,
  updateLivenessFromResult,
  createInitialLivenessState,
  LivenessState,
  initFaceApi,
} from '../utils/faceRecognition.ts';

interface DataSiswaPageProps {
  initialSearch?: string;
  onOpenAkunSiswa?: (searchNis?: string) => void;
  settings?: SystemSettings;
  user?: User | null;
}

const DEFAULT_STUDENT_PASSWORD = '12345678';

function StudentAvatar({
  src,
  name,
  sizeClass = 'w-9 h-9 text-xs',
}: {
  src?: string;
  name: string;
  sizeClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  if (!src || imgFailed) {
    return (
      <div
        aria-label={name}
        className={`${sizeClass} rounded-full bg-emerald-100 text-emerald-800 font-bold flex items-center justify-center shrink-0 border border-emerald-200`}
      >
        {initials || 'S'}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${sizeClass} rounded-full object-cover border border-slate-200 shrink-0`}
    />
  );
}

export const DataSiswaPage: React.FC<DataSiswaPageProps> = ({
  initialSearch,
  onOpenAkunSiswa,
  settings,
  user,
}) => {
  const scopedClass = user?.role === 'walikelas' ? (user.assigned_class || '') : '';
  const [students, setStudents] = useState<Student[]>([]);
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(initialSearch || '');
  const [selectedClass, setSelectedClass] = useState(scopedClass || 'Semua Kelas');

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isFaceCaptureModalOpen, setIsFaceCaptureModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  // Selection & Bulk delete students state
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [bulkDeleteMode, setBulkDeleteMode] = useState<'selected' | 'filtered' | 'all'>('selected');
  const [bulkConfirmText, setBulkConfirmText] = useState('');
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);

  // Import Students (without face) state
  const [importFileName, setImportFileName] = useState('');
  const [importRows, setImportRows] = useState<ParsedImportStudentRow[]>([]);
  const [importCreateAccounts, setImportCreateAccounts] = useState(false);
  const [isParsingImport, setIsParsingImport] = useState(false);
  const [isSubmittingImport, setIsSubmittingImport] = useState(false);

  // Active / selected student
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [studentDetailAttendances, setStudentDetailAttendances] = useState<Array<{
    date: string;
    time: string;
    status: string;
    method: string;
    notes?: string;
  }>>([]);

  // Form states
  const [formData, setFormData] = useState({
    nis: '',
    name: '',
    gender: 'L' as 'L' | 'P',
    class_name: '',
    photo_url: '',
    phone: '',
    address: '',
  });

  // Integrated Student Account state inside Add Student modal
  const [createAccountWithStudent, setCreateAccountWithStudent] = useState(false);
  const [accountUsernameEdited, setAccountUsernameEdited] = useState(false);
  const [showAddAccountPassword, setShowAddAccountPassword] = useState(false);
  const [addAccountData, setAddAccountData] = useState({
    username: '',
    password: DEFAULT_STUDENT_PASSWORD,
    is_active: true,
  });

  // Quick Create Account modal for existing student row without an account
  const [quickAccountStudent, setQuickAccountStudent] = useState<Student | null>(null);
  const [quickAccountForm, setQuickAccountForm] = useState({
    username: '',
    password: '',
    is_active: true,
  });
  const [showQuickAccountPassword, setShowQuickAccountPassword] = useState(false);
  const [submittingQuickAccount, setSubmittingQuickAccount] = useState(false);

  // Face Registration Camera State
  const faceVideoRef = useRef<HTMLVideoElement>(null);
  const faceCanvasRef = useRef<HTMLCanvasElement>(null);
  const livenessRef = useRef<LivenessState>(createInitialLivenessState());
  const isCapturingRef = useRef<boolean>(false);
  const noFaceFramesRef = useRef<number>(0);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [capturedDescriptors, setCapturedDescriptors] = useState<number[][]>([]);
  const [isCapturingSamples, setIsCapturingSamples] = useState(false);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [faceReadyInPreview, setFaceReadyInPreview] = useState(false);
  const [blinkHint, setBlinkHint] = useState('Posisikan wajah menghadap kamera...');
  const [blinkProgress, setBlinkProgress] = useState(0);

  // Auto attach stream when camera becomes active or modal renders
  useEffect(() => {
    if (cameraStream && faceVideoRef.current) {
      if (faceVideoRef.current.srcObject !== cameraStream) {
        faceVideoRef.current.srcObject = cameraStream;
        faceVideoRef.current.play().catch((err) => console.warn('Video auto-play error:', err));
      }
    }
  }, [cameraStream, isCameraActive, isAddModalOpen, isFaceCaptureModalOpen]);

  // Load students
  const fetchStudents = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchQuery) params.append('q', searchQuery);
      const effectiveClass = scopedClass || selectedClass;
      if (effectiveClass && effectiveClass !== 'Semua Kelas') {
        params.append('class_name', effectiveClass);
      }

      const res = await staffFetch(`/api/students?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setStudents(data.students);
        setSelectedStudentIds([]);
        if (Array.isArray(data.classes)) {
          setAvailableClasses(data.classes);
        }
      }
    } catch (err) {
      console.error('Failed to load students:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialSearch !== undefined) {
      setSearchQuery(initialSearch);
      setSelectedClass(scopedClass || 'Semua Kelas');
    }
  }, [initialSearch, scopedClass]);

  useEffect(() => {
    if (scopedClass) {
      setSelectedClass(scopedClass);
    }
  }, [scopedClass]);

  useEffect(() => {
    fetchStudents();
  }, [searchQuery, selectedClass, scopedClass]);

  // Extract unique classes dynamically for filter
  const classOptions = scopedClass ? [scopedClass] : ['Semua Kelas', ...availableClasses];

  // Open Detail
  const handleOpenDetail = async (student: Student) => {
    setSelectedStudent(student);
    setIsDetailModalOpen(true);
    try {
      const res = await staffFetch(`/api/students/${student.id}`);
      const data = await res.json();
      if (data.success) {
        setSelectedStudent(data.student);
        setStudentDetailAttendances(data.recentAttendances || []);
      }
    } catch (err) {
      console.error('Failed to load student detail:', err);
    }
  };

  // Open Edit
  const handleOpenEdit = (student: Student) => {
    setSelectedStudent(student);
    setFormData({
      nis: student.nis,
      name: student.name,
      gender: student.gender,
      class_name: student.class_name,
      photo_url: student.photo_url || '',
      phone: student.phone || '',
      address: student.address || '',
    });
    setIsEditModalOpen(true);
  };

  // Delete Student
  const handleDeleteStudent = async (student: Student) => {
    const confirmed = await showConfirm(
      'Hapus Data Siswa?',
      `Apakah Anda yakin ingin menghapus "${student.name}" (NIS: ${student.nis})? Seluruh riwayat presensi dan data wajah siswa ini akan terhapus.`,
      'Ya, Hapus Data',
      'Batal'
    );

    if (confirmed) {
      try {
        const res = await staffFetch(`/api/students/${student.id}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
          await showSuccess('Data Berhasil Dihapus', data.message);
          fetchStudents();
        } else {
          showError('Gagal Menghapus', data.message);
        }
      } catch (err) {
        showError('Kesalahan Server', 'Tidak dapat menghapus data siswa.');
      }
    }
  };

  // Bulk delete selected / filtered / all students
  const handleBulkDeleteStudentsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkDeleteMode === 'selected' && selectedStudentIds.length === 0) {
      showError('Belum Ada Data Dipilih', 'Centang minimal 1 siswa terlebih dahulu.');
      return;
    }
    if (bulkConfirmText.trim().toLowerCase() !== 'hapus data') {
      showError('Validasi Gagal', 'Anda wajib mengetik kata "hapus data" dengan benar.');
      return;
    }

    setIsDeletingBulk(true);
    try {
      const payload: Record<string, unknown> = {
        mode: bulkDeleteMode,
        confirmation: bulkConfirmText.trim().toLowerCase(),
      };

      if (bulkDeleteMode === 'selected') {
        payload.ids = selectedStudentIds;
      } else if (bulkDeleteMode === 'filtered') {
        if (searchQuery) payload.q = searchQuery;
        const effectiveClass = scopedClass || selectedClass;
        if (effectiveClass && effectiveClass !== 'Semua Kelas') {
          payload.class_name = effectiveClass;
        }
      }

      const res = await staffFetch('/api/students', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setIsBulkDeleteModalOpen(false);
        setBulkConfirmText('');
        setSelectedStudentIds([]);
        await showSuccess('Data Siswa Dihapus', data.message);
        fetchStudents();
      } else {
        showError('Gagal Menghapus', data.message || 'Tidak dapat menghapus data siswa.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat terhubung ke server.');
    } finally {
      setIsDeletingBulk(false);
    }
  };

  // Submit Add Student
  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.nis || !formData.name || !formData.class_name) {
      showError('Validasi Gagal', 'NIS, Nama Siswa, dan Kelas wajib diisi.');
      return;
    }

    if (createAccountWithStudent) {
      if (!addAccountData.username.trim() || !addAccountData.password.trim()) {
        showError('Validasi Akun Gagal', 'Username dan Password akun login siswa wajib diisi.');
        return;
      }
      if (addAccountData.password.trim().length < 4) {
        showError('Password Terlalu Pendek', 'Password akun siswa minimal 4 karakter.');
        return;
      }
    }

    try {
      const effectiveFormData = scopedClass
        ? { ...formData, class_name: scopedClass }
        : formData;
      const payload = {
        ...effectiveFormData,
        descriptors: capturedDescriptors,
        create_account: createAccountWithStudent,
        account_username: createAccountWithStudent ? addAccountData.username.trim() : undefined,
        account_password: createAccountWithStudent ? addAccountData.password.trim() : undefined,
        account_is_active: addAccountData.is_active,
      };

      const res = await staffFetch('/api/students', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success) {
        await showSuccess('Berhasil!', data.message);
        setIsAddModalOpen(false);
        setFormData({
          nis: '',
          name: '',
          gender: 'L',
          class_name: scopedClass || '',
          photo_url: '',
          phone: '',
          address: '',
        });
        setCreateAccountWithStudent(false);
        setAccountUsernameEdited(false);
        setAddAccountData({ username: '', password: DEFAULT_STUDENT_PASSWORD, is_active: true });
        setCapturedDescriptors([]);
        fetchStudents();
      } else {
        showError('Gagal Menambah Siswa', data.message);
      }
    } catch (err) {
      showError('Kesalahan Server', 'Tidak dapat menambahkan siswa.');
    }
  };

  // Open Quick Create Account Modal for existing student
  const openQuickCreateAccount = (student: Student) => {
    setQuickAccountStudent(student);
    setQuickAccountForm({
      username: student.name,
      password: DEFAULT_STUDENT_PASSWORD,
      is_active: true,
    });
    setShowQuickAccountPassword(false);
  };

  const handleQuickCreateAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAccountStudent) return;

    if (!quickAccountForm.username.trim() || !quickAccountForm.password.trim()) {
      showError('Validasi Gagal', 'Username login dan Password wajib diisi.');
      return;
    }
    if (quickAccountForm.password.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password akun siswa minimal 4 karakter.');
      return;
    }

    setSubmittingQuickAccount(true);
    try {
      const res = await staffFetch('/api/student-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'existing_student',
          student_id: quickAccountStudent.id,
          username: quickAccountForm.username.trim(),
          password: quickAccountForm.password.trim(),
          is_active: quickAccountForm.is_active,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Membuat Akun', data.message || 'Tidak dapat membuat akun login.');
        return;
      }

      const targetStudent = quickAccountStudent;
      setQuickAccountStudent(null);
      await showSuccess('Akun Login Dibuat', data.message);
      fetchStudents();
      if (isDetailModalOpen && selectedStudent?.id === targetStudent.id) {
        handleOpenDetail(targetStudent);
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server.');
    } finally {
      setSubmittingQuickAccount(false);
    }
  };

  // Submit Edit Student
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent) return;

    try {
      const res = await staffFetch(`/api/students/${selectedStudent.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          scopedClass ? { ...formData, class_name: scopedClass } : formData
        ),
      });

      const data = await res.json();
      if (data.success) {
        await showSuccess('Data Diperbarui', data.message);
        setIsEditModalOpen(false);
        fetchStudents();
      } else {
        showError('Gagal Memperbarui', data.message);
      }
    } catch (err) {
      showError('Kesalahan Server', 'Tidak dapat memperbarui data siswa.');
    }
  };

  const resetCaptureLiveness = useCallback(() => {
    livenessRef.current = createInitialLivenessState();
    noFaceFramesRef.current = 0;
    setFaceReadyInPreview(false);
    setBlinkProgress(0);
    setBlinkHint('Posisikan wajah menghadap kamera...');
  }, []);

  // Face Capture Webcam Controls
  const startFaceCamera = async () => {
    setIsStartingCamera(true);
    try {
      await initFaceApi('/models');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' },
        audio: false,
      });
      isCapturingRef.current = false;
      resetCaptureLiveness();
      setCameraStream(stream);
      setIsCameraActive(true);

      if (faceVideoRef.current) {
        faceVideoRef.current.srcObject = stream;
        faceVideoRef.current.play().catch((err) => console.warn('Play error:', err));
      }
    } catch (err: unknown) {
      console.error('Kamera error in DataSiswaPage:', err);
      showError(
        'Kamera Tidak Dapat Dibuka',
        'Pastikan izin akses kamera webcam diizinkan di peramban Anda, atau gunakan opsi Unggah Foto.'
      );
    } finally {
      setIsStartingCamera(false);
    }
  };

  const stopFaceCamera = useCallback(() => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((track) => track.stop());
      setCameraStream(null);
    }
    if (faceVideoRef.current) {
      faceVideoRef.current.srcObject = null;
    }
    if (faceCanvasRef.current) {
      const ctx = faceCanvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, faceCanvasRef.current.width, faceCanvasRef.current.height);
    }
    isCapturingRef.current = false;
    setIsCameraActive(false);
    setIsCapturingSamples(false);
    resetCaptureLiveness();
  }, [cameraStream, resetCaptureLiveness]);

  // Automatic blink-validated face sample capture loop (no manual capture button)
  useEffect(() => {
    if (!isCameraActive || (!isAddModalOpen && !isFaceCaptureModalOpen)) {
      return;
    }

    let animId: number;
    let isDetecting = false;
    let cancelled = false;

    const runAutoCaptureLoop = async () => {
      if (cancelled) return;

      const video = faceVideoRef.current;
      const canvas = faceCanvasRef.current;

      if (!video || !canvas || video.readyState < 2 || isCapturingRef.current || isDetecting) {
        animId = requestAnimationFrame(runAutoCaptureLoop);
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

        const mpFrame = await detectFaceMediaPipeVideo(video);
        if (cancelled) return;

        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (mpFrame) {
          noFaceFramesRef.current = 0;
          setFaceReadyInPreview(true);

          const box = mpFrame.box;
          if (ctx) {
            ctx.save();
            ctx.lineWidth = 3;
            ctx.strokeStyle = livenessRef.current.hasBlinked ? '#10b981' : '#f59e0b';
            ctx.shadowColor = livenessRef.current.hasBlinked ? '#10b981' : '#f59e0b';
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

          const livenessResult = updateLivenessFromResult(livenessRef.current, mpFrame.rawResult);
          livenessRef.current = livenessResult.updatedState;
          setBlinkProgress(livenessResult.progress);

          if (livenessResult.updatedState.hasBlinked) {
            setBlinkHint('Kedipan terverifikasi! Menyimpan sampel wajah...');
            isCapturingRef.current = true;
            setIsCapturingSamples(true);
            setCaptureProgress(50);

            const descriptor = await extractDescriptorFromLandmarks(video, mpFrame.landmarks);
            setCaptureProgress(100);

            if (descriptor) {
              const sample = [Array.from(descriptor)];
              setCapturedDescriptors(sample);

              if (selectedStudent && isFaceCaptureModalOpen) {
                try {
                  const res = await staffFetch(`/api/students/${selectedStudent.id}/face-samples`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      descriptors: sample,
                    }),
                  });
                  const data = await res.json();
                  if (data.success) {
                    stopFaceCamera();
                    setIsFaceCaptureModalOpen(false);
                    fetchStudents();
                    await showSuccess(
                      'Pendaftaran Wajah Berhasil',
                      `Kedipan terverifikasi & data wajah ${selectedStudent.name} otomatis tersimpan!`
                    );
                  } else {
                    setIsCapturingSamples(false);
                    isCapturingRef.current = false;
                    resetCaptureLiveness();
                    showError('Gagal Menyimpan Wajah', data.message);
                  }
                } catch (err) {
                  setIsCapturingSamples(false);
                  isCapturingRef.current = false;
                  resetCaptureLiveness();
                  showError('Kesalahan Server', 'Tidak dapat menyimpan data wajah siswa.');
                }
              } else {
                stopFaceCamera();
                await showSuccess(
                  'Sampel Wajah Tersimpan',
                  'Kedipan terverifikasi! 1 sampel wajah otomatis disimpan dan siap didaftarkan.'
                );
              }
            } else {
              setIsCapturingSamples(false);
              isCapturingRef.current = false;
              resetCaptureLiveness();
            }
          } else if (livenessResult.updatedState.eyesClosedDetected) {
            setBlinkHint('Kedipan terdeteksi, buka mata Anda...');
          } else {
            setBlinkHint('Wajah terdeteksi — Kedipkan mata 1x untuk simpan otomatis');
          }
        } else {
          noFaceFramesRef.current += 1;
          if (noFaceFramesRef.current >= 8) {
            resetCaptureLiveness();
          }
        }
      } catch (err) {
        console.error('Auto face sample capture error:', err);
      } finally {
        isDetecting = false;
        if (!cancelled) {
          animId = requestAnimationFrame(runAutoCaptureLoop);
        }
      }
    };

    animId = requestAnimationFrame(runAutoCaptureLoop);
    return () => {
      cancelled = true;
      cancelAnimationFrame(animId);
    };
  }, [
    isCameraActive,
    isAddModalOpen,
    isFaceCaptureModalOpen,
    selectedStudent,
    stopFaceCamera,
    resetCaptureLiveness,
  ]);

  // Alternative option: Upload photo file directly and extract face descriptor
  const handleImageFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCapturingSamples(true);
      await initFaceApi('/models');

      const reader = new FileReader();
      reader.onload = async (event) => {
        const dataUrl = event.target?.result as string;
        const img = new Image();
        img.onload = async () => {
          const detection = await detectFaceAndDescriptor(img);
          setIsCapturingSamples(false);

          if (detection && detection.descriptor) {
            const sample = [Array.from(detection.descriptor)];
            setCapturedDescriptors(sample);

            // If in dedicated Face Capture Modal for existing student
            if (selectedStudent && isFaceCaptureModalOpen) {
              const res = await staffFetch(`/api/students/${selectedStudent.id}/face-samples`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  descriptors: sample,
                }),
              });
              const data = await res.json();
              if (data.success) {
                await showSuccess('Pendaftaran Wajah Berhasil', `Data wajah ${selectedStudent.name} berhasil didaftarkan dari foto!`);
                stopFaceCamera();
                setIsFaceCaptureModalOpen(false);
                fetchStudents();
              } else {
                showError('Gagal Menyimpan Wajah', data.message);
              }
            } else {
              await showSuccess('Foto Wajah Berhasil Terdeteksi', 'Wajah dari foto berhasil dideteksi dan siap didaftarkan.');
            }
          } else {
            showError(
              'Wajah Tidak Ditemukan',
              'Sistem tidak menemukan wajah pada foto yang diunggah. Pastikan foto memperlihatkan wajah siswa secara jelas.'
            );
          }
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    } catch (err) {
      setIsCapturingSamples(false);
      showError('Gagal Memproses Foto', 'Terjadi kesalahan saat membaca berkas foto.');
    }
  };

  // Export Students to Excel
  const handleExportStudentsExcel = () => {
    if (students.length === 0) {
      showError('Data Kosong', 'Belum ada data siswa pada tampilan saat ini untuk diekspor.');
      return;
    }
    exportStudentsToExcel(students, {
      academicYear: settings?.academic_year || '2026/2027',
      filterClass: selectedClass,
    });
    showSuccess('Ekspor Berhasil', `${students.length} data siswa berhasil diekspor ke Excel (.xlsx).`);
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsParsingImport(true);
    try {
      const parsed = await parseStudentImportFile(file);
      if (parsed.length === 0) {
        showError('File Kosong', 'Tidak ada baris data siswa yang ditemukan di dalam file.');
        setImportRows([]);
        setImportFileName('');
      } else {
        const scopedParsed = scopedClass
          ? parsed.map((row) =>
              row.isValid && row.class_name.trim().toLowerCase() !== scopedClass.toLowerCase()
                ? {
                    ...row,
                    isValid: false,
                    error: `Kelas harus ${scopedClass}`,
                  }
                : row
            )
          : parsed;
        setImportRows(scopedParsed);
        setImportFileName(file.name);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV.';
      showError('Format File Tidak Sesuai', msg);
      setImportRows([]);
      setImportFileName('');
    } finally {
      setIsParsingImport(false);
      e.target.value = '';
    }
  };

  const handleSubmitImport = async () => {
    const validRows = importRows.filter((r) => r.isValid);
    if (validRows.length === 0) {
      showError(
        'Tidak Ada Data Valid',
        scopedClass
          ? `Perbaiki kolom NIS, Nama, JK (L/P), dan pastikan Kelas sesuai dengan ${scopedClass}.`
          : 'Perbaiki kolom NIS, Nama, JK (L/P), dan Kelas terlebih dahulu.'
      );
      return;
    }

    setIsSubmittingImport(true);
    try {
      const res = await staffFetch('/api/students/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: validRows.map((r) => ({
            nis: r.nis,
            name: r.name,
            gender: r.gender,
            class_name: r.class_name,
            phone: r.phone,
            address: r.address,
          })),
          create_accounts: importCreateAccounts,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Import Gagal', data.message || 'Gagal mengimpor data siswa.');
        return;
      }

      setIsImportModalOpen(false);
      setImportRows([]);
      setImportFileName('');
      setImportCreateAccounts(false);
      await showSuccess('Import Data Siswa Berhasil', data.message);
      fetchStudents();
    } catch {
      showError('Kesalahan Server', 'Tidak dapat terhubung ke server saat mengimpor data.');
    } finally {
      setIsSubmittingImport(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-700" />
            <span>Manajemen Data Siswa</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Kelola identitas siswa, impor/ekspor data Excel tanpa wajah, sampel wajah AI, serta akun login siswa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportStudentsExcel}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            <span>Ekspor Excel</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportRows([]);
              setImportFileName('');
              setImportCreateAccounts(false);
              setIsImportModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <FileUp className="w-4 h-4 text-emerald-700" />
            <span>Import Siswa</span>
          </button>
          {onOpenAkunSiswa && (
            <button
              type="button"
              onClick={() => onOpenAkunSiswa()}
              className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <UserCog className="w-4 h-4 text-emerald-700" />
              <span>Kelola Akun Siswa</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setBulkDeleteMode(
                selectedStudentIds.length > 0
                  ? 'selected'
                  : scopedClass || students.length > 0
                  ? 'filtered'
                  : 'all'
              );
              setBulkConfirmText('');
              setIsBulkDeleteModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>
              {selectedStudentIds.length > 0
                ? `Hapus Data (${selectedStudentIds.length} dipilih)`
                : 'Hapus Data'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormData({
                nis: '',
                name: '',
                gender: 'L',
                class_name: scopedClass || '',
                photo_url: '',
                phone: '',
                address: '',
              });
              setCreateAccountWithStudent(false);
              setAccountUsernameEdited(false);
              setShowAddAccountPassword(false);
              setAddAccountData({ username: '', password: DEFAULT_STUDENT_PASSWORD, is_active: true });
              setCapturedDescriptors([]);
              setIsAddModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>Tambah Siswa Baru</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, NIS, atau username siswa..."
            className="w-full pl-10 pr-4 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            value={scopedClass || selectedClass}
            disabled={Boolean(scopedClass)}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="w-full md:w-48 px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:opacity-80 disabled:cursor-not-allowed"
          >
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Student Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua siswa yang tampil"
                    checked={
                      students.length > 0 && students.every((s) => selectedStudentIds.includes(s.id))
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedStudentIds(students.map((s) => s.id));
                      } else {
                        setSelectedStudentIds([]);
                      }
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4 w-12 text-center">No</th>
                <th className="py-3 px-4">Siswa</th>
                <th className="py-3 px-4">NIS</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4 text-center">Data Wajah</th>
                <th className="py-3 px-4">Akun Login</th>
                <th className="py-3 px-4 text-center w-36">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    Memuat data siswa...
                  </td>
                </tr>
              ) : students.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    Tidak ada data siswa yang cocok.
                  </td>
                </tr>
              ) : (
                students.map((student, idx) => {
                  const hasFace = (student.face_samples_count || 0) > 0;
                  const hasAccount = Boolean(student.account_id);
                  const isAccountActive = student.account_is_active === 1;
                  const isChecked = selectedStudentIds.includes(student.id);

                  return (
                    <tr
                      key={student.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-rose-50/40' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-3 px-4 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih siswa ${student.name}`}
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedStudentIds((prev) =>
                                prev.includes(student.id) ? prev : [...prev, student.id]
                              );
                            } else {
                              setSelectedStudentIds((prev) =>
                                prev.filter((id) => id !== student.id)
                              );
                            }
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <StudentAvatar src={student.photo_url} name={student.name} />
                          <div>
                            <p className="font-semibold text-slate-900 text-sm leading-tight">
                              {student.name}
                            </p>
                            <span className="text-[11px] text-slate-500">
                              {student.gender === 'L' ? 'Laki-laki' : 'Perempuan'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
                        {student.nis}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-700 whitespace-nowrap">
                        {student.class_name}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {hasFace ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Terdaftar</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStudent(student);
                              setIsFaceCaptureModalOpen(true);
                              startFaceCamera();
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <ScanFace className="w-3.5 h-3.5 text-amber-700" />
                            <span>Daftarkan Wajah</span>
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {hasAccount ? (
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-mono font-semibold text-slate-800 text-xs">
                                {student.account_username}
                              </p>
                              <p
                                className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                  isAccountActive ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {isAccountActive ? (
                                  <CheckCircle2 className="w-3 h-3" />
                                ) : (
                                  <XCircle className="w-3 h-3" />
                                )}
                                <span>{isAccountActive ? 'Aktif' : 'Nonaktif'}</span>
                              </p>
                            </div>
                            {onOpenAkunSiswa && (
                              <button
                                type="button"
                                onClick={() => onOpenAkunSiswa(student.nis)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                                title="Kelola username, password, dan status akun siswa"
                              >
                                Kelola
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openQuickCreateAccount(student)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>Buat Akun</span>
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(student)}
                            title="Lihat Detail"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStudent(student);
                              setIsFaceCaptureModalOpen(true);
                              startFaceCamera();
                            }}
                            title="Rekam Sampel Wajah"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-teal-700 hover:bg-teal-50 transition-colors cursor-pointer"
                          >
                            <ScanFace className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(student)}
                            title="Edit Siswa"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 transition-colors cursor-pointer"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStudent(student)}
                            title="Hapus Siswa"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL 1: Tambah Siswa */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-slate-100 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Tambah Siswa Baru</h3>
              </div>
              <button
                onClick={() => {
                  stopFaceCamera();
                  setIsAddModalOpen(false);
                }}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-700/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    NIS (Nomor Induk Siswa) *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.nis}
                    onChange={(e) => setFormData({ ...formData, nis: e.target.value })}
                    placeholder="Contoh: 202601007"
                    className="w-full px-3.5 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Kelas *
                  </label>
                  <input
                    type="text"
                    required
                    readOnly={Boolean(scopedClass)}
                    value={scopedClass || formData.class_name}
                    onChange={(e) => setFormData({ ...formData, class_name: e.target.value })}
                    placeholder="Contoh: XII RPL 1"
                    className={`w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none ${
                      scopedClass ? 'bg-slate-100 text-slate-600 cursor-not-allowed' : ''
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Nama Lengkap Siswa *
                </label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setFormData({ ...formData, name: nextName });
                    if (!accountUsernameEdited) {
                      setAddAccountData((prev) => ({ ...prev, username: nextName }));
                    }
                  }}
                  placeholder="Masukkan nama lengkap siswa"
                  className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Jenis Kelamin *
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, gender: 'L' })}
                    className={`py-2 text-xs font-bold rounded-xl border ${
                      formData.gender === 'L'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    Laki-laki
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, gender: 'P' })}
                    className={`py-2 text-xs font-bold rounded-xl border ${
                      formData.gender === 'P'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    Perempuan
                  </button>
                </div>
              </div>

              {/* Integrated Camera Face Sample Capture */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ScanFace className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-bold text-slate-700">
                      Pendaftaran Sampel Wajah AI Langsung
                    </span>
                  </div>
                  {capturedDescriptors.length > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                      ✓ {capturedDescriptors.length} Sampel Tersimpan
                    </span>
                  )}
                </div>

                {isCameraActive ? (
                  <div className="space-y-3">
                    <div
                      className={`relative w-full aspect-video bg-black rounded-xl overflow-hidden border-2 transition-colors ${
                        faceReadyInPreview ? 'border-emerald-500' : 'border-slate-200'
                      }`}
                    >
                      <video
                        ref={faceVideoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover transform -scale-x-100"
                      />
                      <canvas
                        ref={faceCanvasRef}
                        className="absolute inset-0 w-full h-full object-cover pointer-events-none transform -scale-x-100"
                      />
                      {!isCapturingSamples && (
                        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 pointer-events-none w-[92%] text-center">
                          <span
                            className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold backdrop-blur-sm ${
                              faceReadyInPreview
                                ? 'bg-emerald-950/85 text-emerald-300 border border-emerald-500/40'
                                : 'bg-slate-900/80 text-amber-200 border border-amber-400/30'
                            }`}
                          >
                            {blinkHint}
                          </span>
                        </div>
                      )}
                      {isCapturingSamples && (
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center text-white p-4">
                          <Sparkles className="w-8 h-8 text-emerald-400 animate-spin mb-2" />
                          <p className="text-xs font-bold">Menyimpan Sampel Wajah...</p>
                          <div className="w-48 h-2 bg-slate-700 rounded-full mt-2 overflow-hidden">
                            <div
                              className="h-full bg-emerald-400 transition-all duration-300"
                              style={{ width: `${captureProgress}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-200 rounded-full"
                          style={{ width: `${blinkProgress}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500">
                          Validasi kedipan mata 1x — otomatis tersimpan tanpa tombol.
                        </span>
                        <button
                          type="button"
                          onClick={stopFaceCamera}
                          className="py-1.5 px-3 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-semibold shrink-0"
                        >
                          Tutup Kamera
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-1">
                    <p className="text-xs text-slate-500">
                      Buka webcam atau unggah foto untuk mendeteksi 1 sampel wajah siswa.
                    </p>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
                        <Upload className="w-4 h-4 text-slate-500" />
                        <span>Unggah Foto</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleImageFileUpload}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={startFaceCamera}
                        disabled={isStartingCamera}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-100 text-emerald-800 hover:bg-emerald-200 rounded-xl text-xs font-bold transition-colors disabled:opacity-50"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{isStartingCamera ? 'Membuka...' : 'Buka Kamera'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Optional Integrated Login Account Creation */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer select-none">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <span className="text-xs font-bold text-slate-800 block">
                        Sekaligus buatkan akun login siswa
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Siswa bisa langsung login ke portal siswa setelah data disimpan.
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={createAccountWithStudent}
                    onChange={(e) => setCreateAccountWithStudent(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 shrink-0"
                  />
                </label>

                {createAccountWithStudent && (
                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Username Login *
                        </label>
                        <input
                          type="text"
                          required={createAccountWithStudent}
                          value={addAccountData.username}
                          onChange={(e) => {
                            setAccountUsernameEdited(true);
                            setAddAccountData({ ...addAccountData, username: e.target.value });
                          }}
                          placeholder="Otomatis mengikuti Nama Lengkap"
                          className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Password Akun *
                        </label>
                        <div className="relative">
                          <input
                            type={showAddAccountPassword ? 'text' : 'password'}
                            required={createAccountWithStudent}
                            value={addAccountData.password}
                            onChange={(e) =>
                              setAddAccountData({ ...addAccountData, password: e.target.value })
                            }
                            placeholder="Minimal 4 karakter"
                            className="w-full pl-3 pr-9 py-2 text-xs text-slate-900 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAddAccountPassword(!showAddAccountPassword)}
                            className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                          >
                            {showAddAccountPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          Password default: <span className="font-mono font-semibold text-slate-700">{DEFAULT_STUDENT_PASSWORD}</span> (dapat diubah)
                        </p>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={addAccountData.is_active}
                        onChange={(e) =>
                          setAddAccountData({ ...addAccountData, is_active: e.target.checked })
                        }
                        className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                      />
                      <span>Aktifkan akun siswa segera setelah dibuat</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    stopFaceCamera();
                    setIsAddModalOpen(false);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {createAccountWithStudent ? 'Simpan Siswa & Akun' : 'Simpan Data Siswa'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Edit Siswa */}
      {isEditModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Edit Data Siswa</h3>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-700/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    NIS
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.nis}
                    onChange={(e) => setFormData({ ...formData, nis: e.target.value })}
                    className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Kelas
                  </label>
                  <input
                    type="text"
                    required
                    readOnly={Boolean(scopedClass)}
                    value={scopedClass || formData.class_name}
                    onChange={(e) => setFormData({ ...formData, class_name: e.target.value })}
                    className={`w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none ${
                      scopedClass ? 'bg-slate-100 text-slate-600 cursor-not-allowed' : ''
                    }`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Nama Lengkap
                </label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Jenis Kelamin
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, gender: 'L' })}
                      className={`py-2 text-xs font-bold rounded-xl border ${
                        formData.gender === 'L'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      Laki-laki
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, gender: 'P' })}
                      className={`py-2 text-xs font-bold rounded-xl border ${
                        formData.gender === 'P'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      Perempuan
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    No Telepon
                  </label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Perbarui Data</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Dedicated Face Sample Recording */}
      {isFaceCaptureModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ScanFace className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">
                  Rekam Sampel Wajah: {selectedStudent.name}
                </h3>
              </div>
              <button
                onClick={() => {
                  stopFaceCamera();
                  setIsFaceCaptureModalOpen(false);
                }}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-700/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-center">
              <p className="text-xs text-slate-600">
                Tatap kamera dan <b>kedipkan mata 1x</b> untuk verifikasi keaktifan wajah. Sampel wajah akan <b>otomatis tersimpan</b> setelah kedipan terdeteksi.
              </p>

              <div
                className={`relative w-full aspect-video bg-black rounded-xl overflow-hidden mx-auto border-2 transition-colors shadow-inner ${
                  isCameraActive && faceReadyInPreview ? 'border-emerald-500' : 'border-slate-100'
                }`}
              >
                <video
                  ref={faceVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover transform -scale-x-100 ${
                    isCameraActive ? 'block' : 'hidden'
                  }`}
                />
                <canvas
                  ref={faceCanvasRef}
                  className={`absolute inset-0 w-full h-full object-cover pointer-events-none transform -scale-x-100 ${
                    isCameraActive ? 'block' : 'hidden'
                  }`}
                />
                {!isCameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                    <Camera className="w-10 h-10 mb-2 text-slate-500" />
                    <span className="text-xs">Kamera belum dinyalakan</span>
                  </div>
                )}
                {isCameraActive && !isCapturingSamples && (
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 pointer-events-none w-[92%] text-center">
                    <span
                      className={`inline-block px-3.5 py-1 rounded-full text-[11px] font-bold backdrop-blur-sm ${
                        faceReadyInPreview
                          ? 'bg-emerald-950/85 text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-900/80 text-amber-200 border border-amber-400/30'
                      }`}
                    >
                      {blinkHint}
                    </span>
                  </div>
                )}
                {isCapturingSamples && (
                  <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex flex-col items-center justify-center text-white p-4">
                    <Sparkles className="w-8 h-8 text-emerald-400 animate-spin mb-2" />
                    <p className="text-xs font-bold">Menyimpan Sampel Wajah...</p>
                    <div className="w-48 h-2 bg-slate-700 rounded-full mt-2 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-300"
                        style={{ width: `${captureProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {isCameraActive && (
                <div className="space-y-1.5 text-left">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5 text-emerald-600" />
                      Progres Validasi Kedip
                    </span>
                    <span className="font-mono text-emerald-700">{blinkProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-200 rounded-full"
                      style={{ width: `${blinkProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                {!isCameraActive ? (
                  <>
                    <button
                      onClick={startFaceCamera}
                      disabled={isStartingCamera}
                      className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{isStartingCamera ? 'Membuka Kamera...' : 'Nyalakan Kamera'}</span>
                    </button>
                    <span className="text-xs text-slate-400">atau</span>
                    <label className="flex items-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer">
                      <Upload className="w-4 h-4 text-slate-500" />
                      <span>Unggah Foto Siswa</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageFileUpload}
                        className="hidden"
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer transition-colors" title="Unggah foto jika webcam buram">
                      <Upload className="w-4 h-4 text-slate-500" />
                      <span>Ganti via Foto</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleImageFileUpload}
                        className="hidden"
                      />
                    </label>
                    <button
                      onClick={stopFaceCamera}
                      className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                      title="Matikan Kamera"
                    >
                      <CameraOff className="w-4 h-4" />
                      <span>Matikan Kamera</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: Detail Siswa */}
      {isDetailModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <h3 className="font-bold text-base">Profil & Riwayat Presensi Siswa</h3>
              <button
                onClick={() => setIsDetailModalOpen(false)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-700/50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Profile Card */}
              <div className="flex items-center gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <StudentAvatar
                  src={selectedStudent.photo_url}
                  name={selectedStudent.name}
                  sizeClass="w-16 h-16 text-base"
                />
                <div>
                  <h4 className="font-bold text-slate-900 text-base">{selectedStudent.name}</h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    NIS: <span className="font-mono font-bold text-slate-800">{selectedStudent.nis}</span> · Kelas: {selectedStudent.class_name}
                  </p>
                  <p className="text-xs text-slate-500">
                    Gender: {selectedStudent.gender === 'L' ? 'Laki-laki' : 'Perempuan'} · {selectedStudent.phone || 'Tanpa telepon'}
                  </p>
                </div>
              </div>

              {/* Connected Student Account Status Card */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Status Akun Login Siswa
                  </p>
                  {selectedStudent.account_id ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-bold text-slate-900">
                        Username: {selectedStudent.account_username}
                      </span>
                      <span
                        className={`text-xs font-semibold inline-flex items-center gap-1 ${
                          selectedStudent.account_is_active === 1
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {selectedStudent.account_is_active === 1 ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        <span>{selectedStudent.account_is_active === 1 ? 'Aktif' : 'Nonaktif'}</span>
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs font-semibold text-amber-700 flex items-center gap-1.5 mt-1">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>Belum memiliki akun login siswa</span>
                    </p>
                  )}
                </div>

                {selectedStudent.account_id ? (
                  onOpenAkunSiswa && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsDetailModalOpen(false);
                        onOpenAkunSiswa(selectedStudent.nis);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      Kelola Akun
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => openQuickCreateAccount(selectedStudent)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Buat Akun</span>
                  </button>
                )}
              </div>

              {/* Attendance Log Table */}
              <div>
                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                  Riwayat Presensi Terbaru
                </h5>
                <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-xl">
                  {studentDetailAttendances.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      Belum ada catatan presensi untuk siswa ini.
                    </p>
                  ) : (
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold sticky top-0">
                        <tr>
                          <th className="py-2 px-3">Tanggal</th>
                          <th className="py-2 px-3">Jam</th>
                          <th className="py-2 px-3 text-center">Status</th>
                          <th className="py-2 px-3">Metode</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {studentDetailAttendances.map((att, i) => (
                          <tr key={i}>
                            <td className="py-2 px-3 font-mono">{att.date}</td>
                            <td className="py-2 px-3 font-mono">{att.time}</td>
                            <td className="py-2 px-3 text-center">
                              <span
                                className={`font-semibold text-xs ${
                                  att.status === 'Terlambat'
                                    ? 'text-amber-700'
                                    : att.status === 'Izin'
                                    ? 'text-blue-700'
                                    : att.status === 'Sakit'
                                    ? 'text-violet-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {att.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-slate-500">
                              {att.method === 'face' ? 'AI Wajah' : 'Manual'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="pt-2 text-right">
                <button
                  type="button"
                  onClick={() => setIsDetailModalOpen(false)}
                  className="px-5 py-2 bg-slate-800 text-white text-xs font-bold rounded-xl hover:bg-slate-900 transition-colors cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Quick Create Login Account for Existing Student */}
      {quickAccountStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Buat Akun Login Siswa</h3>
              </div>
              <button
                type="button"
                onClick={() => setQuickAccountStudent(null)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleQuickCreateAccountSubmit} className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                <StudentAvatar src={quickAccountStudent.photo_url} name={quickAccountStudent.name} />
                <div>
                  <p className="text-sm font-bold text-slate-900">{quickAccountStudent.name}</p>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{quickAccountStudent.nis}</span> ·{' '}
                    {quickAccountStudent.class_name}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Username Login *
                </label>
                <input
                  type="text"
                  required
                  value={quickAccountForm.username}
                  onChange={(e) =>
                    setQuickAccountForm({ ...quickAccountForm, username: e.target.value })
                  }
                  placeholder="Otomatis mengikuti nama lengkap"
                  className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Akun *
                </label>
                <div className="relative">
                  <input
                    type={showQuickAccountPassword ? 'text' : 'password'}
                    required
                    value={quickAccountForm.password}
                    onChange={(e) =>
                      setQuickAccountForm({ ...quickAccountForm, password: e.target.value })
                    }
                    placeholder="Minimal 4 karakter"
                    className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowQuickAccountPassword(!showQuickAccountPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showQuickAccountPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Terisi otomatis password default <span className="font-mono font-semibold text-slate-700">{DEFAULT_STUDENT_PASSWORD}</span> (dapat diubah Admin).
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={quickAccountForm.is_active}
                  onChange={(e) =>
                    setQuickAccountForm({ ...quickAccountForm, is_active: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span>Akun langsung aktif untuk login siswa</span>
              </label>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setQuickAccountStudent(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingQuickAccount}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{submittingQuickAccount ? 'Membuat...' : 'Buat Akun Login'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: Import Data Siswa Tanpa Wajah */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <FileUp className="w-5 h-5 text-emerald-300" />
                <div>
                  <h3 className="font-bold text-base">Import Data Siswa (Tanpa Wajah)</h3>
                  <p className="text-[11px] text-emerald-200">
                    Impor massal biodata siswa dari Excel (.xlsx/.xls) atau CSV. Sampel wajah dapat direkam menyusul.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              {/* Step 1 & 2: Download Template + Upload File */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-800">1. Siapkan Format Excel</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Gunakan kolom: <span className="font-semibold text-slate-700">NIS, Nama Lengkap, Jenis Kelamin (L/P), Kelas</span>, serta opsional No Telepon &amp; Alamat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={downloadStudentImportTemplate}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Unduh Template Excel (.xlsx)</span>
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-800">2. Pilih File Data Siswa</p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Mendukung format <span className="font-mono font-semibold">.xlsx</span>, <span className="font-mono font-semibold">.xls</span>, atau <span className="font-mono font-semibold">.csv</span>.
                    </p>
                  </div>
                  <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span>{isParsingImport ? 'Membaca file...' : importFileName ? 'Ganti File Excel/CSV' : 'Pilih File Excel / CSV'}</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleSelectImportFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Parsed Preview */}
              {importRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-600">
                      File: <span className="font-semibold text-slate-900">{importFileName}</span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-semibold tabular-nums">
                      <span className="text-slate-700">Total: {importRows.length}</span>
                      <span className="text-emerald-700">
                        Valid: {importRows.filter((r) => r.isValid).length}
                      </span>
                      {importRows.some((r) => !r.isValid) && (
                        <span className="text-rose-700">
                          Bermasalah: {importRows.filter((r) => !r.isValid).length}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2 px-3 w-14">Baris</th>
                          <th className="py-2 px-3">NIS</th>
                          <th className="py-2 px-3">Nama Lengkap</th>
                          <th className="py-2 px-3 w-12 text-center">JK</th>
                          <th className="py-2 px-3">Kelas</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {importRows.map((row) => (
                          <tr key={row.rowNumber} className={row.isValid ? 'bg-white' : 'bg-rose-50/50'}>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-400">#{row.rowNumber}</td>
                            <td className="py-2 px-3 font-mono text-slate-800">{row.nis || '-'}</td>
                            <td className="py-2 px-3 font-medium text-slate-800">{row.name || '-'}</td>
                            <td className="py-2 px-3 text-center font-semibold">{row.gender || '-'}</td>
                            <td className="py-2 px-3 text-slate-700">{row.class_name || '-'}</td>
                            <td className="py-2 px-3">
                              {row.isValid ? (
                                <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Siap Impor
                                </span>
                              ) : (
                                <span className="text-rose-700 font-semibold">{row.error}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={importCreateAccounts}
                      onChange={(e) => setImportCreateAccounts(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>
                      Sekaligus buatkan akun login siswa (Username = Nama Lengkap, Password default:{' '}
                      <span className="font-mono font-semibold text-slate-900">{DEFAULT_STUDENT_PASSWORD}</span>)
                    </span>
                  </label>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingImport || importRows.filter((r) => r.isValid).length === 0}
                onClick={handleSubmitImport}
                className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                <FileUp className="w-4 h-4" />
                <span>
                  {isSubmittingImport
                    ? 'Mengimpor...'
                    : `Import ${importRows.filter((r) => r.isValid).length} Siswa`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL 7: Hapus Data Siswa (Pilihan Tercentang / Filter / Semua) */}
      {isBulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-200" />
                <h3 className="font-bold text-base">Hapus Data Siswa</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkDeleteModalOpen(false)}
                className="p-1 rounded-lg text-rose-200 hover:text-white hover:bg-rose-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleBulkDeleteStudentsSubmit} className="p-6 space-y-4">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">
                  Pilih opsi penghapusan data siswa:
                </p>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors ${
                    selectedStudentIds.length === 0
                      ? 'opacity-60 cursor-not-allowed bg-slate-50 border-slate-200'
                      : bulkDeleteMode === 'selected'
                      ? 'bg-rose-50/70 border-rose-300 cursor-pointer'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70 cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="studentBulkDeleteMode"
                    disabled={selectedStudentIds.length === 0}
                    checked={bulkDeleteMode === 'selected'}
                    onChange={() => setBulkDeleteMode('selected')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Hapus Data Pilihan Tercentang ({selectedStudentIds.length} siswa)
                    </span>
                    <span className="text-slate-500">
                      {selectedStudentIds.length > 0
                        ? 'Menghapus hanya siswa yang Anda centang beserta data wajah, akun login, dan riwayat absensinya.'
                        : 'Centang minimal 1 siswa pada tabel terlebih dahulu untuk menggunakan opsi ini.'}
                    </span>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                    bulkDeleteMode === 'filtered'
                      ? 'bg-rose-50/70 border-rose-300'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
                  }`}
                >
                  <input
                    type="radio"
                    name="studentBulkDeleteMode"
                    checked={bulkDeleteMode === 'filtered'}
                    onChange={() => setBulkDeleteMode('filtered')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Hapus Data Sesuai Filter Saat Ini ({students.length} siswa)
                    </span>
                    <span className="text-slate-500">
                      Menghapus seluruh siswa yang sedang tampil sesuai filter pencarian dan kelas.
                    </span>
                  </div>
                </label>

                {!scopedClass && (
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      bulkDeleteMode === 'all'
                        ? 'bg-rose-50/70 border-rose-300'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
                    }`}
                  >
                    <input
                      type="radio"
                      name="studentBulkDeleteMode"
                      checked={bulkDeleteMode === 'all'}
                      onChange={() => setBulkDeleteMode('all')}
                      className="mt-0.5 text-rose-600 focus:ring-rose-500"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-rose-800 block">
                        Hapus Seluruh Data Siswa di Database
                      </span>
                      <span className="text-slate-500">
                        Menghapus semua data siswa, akun login siswa, sampel wajah, dan seluruh riwayat absensi.
                      </span>
                    </div>
                  </label>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                <p className="text-xs text-rose-900">
                  Tindakan ini tidak dapat dibatalkan. Ketik kata{' '}
                  <span className="font-mono font-bold bg-white px-1.5 py-0.5 rounded border border-rose-200">
                    hapus data
                  </span>{' '}
                  untuk mengonfirmasi:
                </p>
                <input
                  type="text"
                  value={bulkConfirmText}
                  onChange={(e) => setBulkConfirmText(e.target.value)}
                  placeholder="Ketik: hapus data"
                  autoComplete="off"
                  className="w-full px-3.5 py-2 text-xs font-mono text-slate-900 bg-white border border-rose-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsBulkDeleteModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={
                    isDeletingBulk ||
                    bulkConfirmText.trim().toLowerCase() !== 'hapus data' ||
                    (bulkDeleteMode === 'selected' && selectedStudentIds.length === 0) ||
                    (bulkDeleteMode === 'filtered' && students.length === 0)
                  }
                  className="flex items-center gap-2 px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{isDeletingBulk ? 'Menghapus...' : 'Konfirmasi Hapus Data'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
