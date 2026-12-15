import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  CheckCircle2,
  ClockAlert,
  AlertTriangle,
  Search,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  KeyRound,
  Save,
  ArrowRight,
  CalendarDays,
  HeartPulse,
  CalendarOff,
  Lock,
  ClipboardPenLine,
  CalendarCheck,
  Send,
} from 'lucide-react';
import {
  showDuplicateAlert,
  showSuccess,
  showError,
} from '../utils/sweetalert.ts';
import { StudentSidebar, StudentNavTab } from '../components/StudentSidebar.tsx';
import { StudentNavbar } from '../components/StudentNavbar.tsx';
import {
  AttendanceRecord,
  HolidayInfo,
  Student,
  StudentSession,
  SystemSettings,
} from '../types/index.ts';
import { getHolidayInfoForDate, formatIndonesianShortDate } from '../utils/holidays.ts';
import { getWIBDateString } from '../utils/timezone.ts';

interface StudentPortalPageProps {
  settings: SystemSettings;
  studentSession: StudentSession;
  onStudentUpdated: (student: Student) => void;
  onLogout: () => void;
}

interface StudentPortalSummary {
  total_hadir: number;
  total_terlambat: number;
  total_izin: number;
  total_sakit?: number;
  total_records: number;
  on_time_rate: number;
}

interface StudentPortalPayload {
  student: Student;
  todayDate: string;
  todayAttendance: AttendanceRecord | null;
  todayHoliday?: HolidayInfo;
  summary: StudentPortalSummary;
  attendances: AttendanceRecord[];
}

function StudentAvatar({
  src,
  name,
  sizeClass = 'w-10 h-10 text-xs',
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

export const StudentPortalPage: React.FC<StudentPortalPageProps> = ({
  settings,
  studentSession,
  onStudentUpdated,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<StudentNavTab>('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('presensi_sidebar_collapsed') === 'true';
  });

  const toggleSidebarCollapsed = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('presensi_sidebar_collapsed', String(next));
      return next;
    });
  }, []);

  // =========================================================================
  // AUTHENTICATED STUDENT DATA
  // =========================================================================
  const [portalData, setPortalData] = useState<StudentPortalPayload | null>(null);
  const [portalLoading, setPortalLoading] = useState(true);
  const [portalError, setPortalError] = useState<string | null>(null);

  const activeStudentRef = useRef<Student>(studentSession.student);

  const fetchAuthenticatedPortal = useCallback(
    async (silent = false) => {
      if (!silent) setPortalLoading(true);
      setPortalError(null);
      try {
        const res = await fetch('/api/student-portal/me', {
          headers: {
            Authorization: `Bearer ${studentSession.token}`,
          },
        });

        if (res.status === 401) {
          onLogout();
          return;
        }

        const data = await res.json();
        if (!res.ok || !data.success) {
          setPortalError(data.message || 'Gagal memuat data akun siswa.');
          return;
        }

        setPortalData(data);
        activeStudentRef.current = data.student;
        onStudentUpdated(data.student);
      } catch {
        setPortalError('Tidak dapat terhubung ke server sekolah.');
      } finally {
        if (!silent) setPortalLoading(false);
      }
    },
    [studentSession.token, onLogout, onStudentUpdated]
  );

  useEffect(() => {
    fetchAuthenticatedPortal();
  }, [fetchAuthenticatedPortal]);

  const activeTodayDate = portalData?.todayDate || getWIBDateString();
  const activeHoliday: HolidayInfo =
    portalData?.todayHoliday ?? getHolidayInfoForDate(activeTodayDate, settings);
  const isAttendanceLocked = activeHoliday.isHoliday && activeHoliday.blockAttendance;

  // =========================================================================
  // VIEW 2 & 3: REKAP & IZIN + PROFIL / PASSWORD STATE
  // =========================================================================
  const [statusFilter, setStatusFilter] = useState<'Semua' | 'Hadir' | 'Terlambat' | 'Izin' | 'Sakit'>('Semua');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [searchNotes, setSearchNotes] = useState<string>('');

  const [leaveStatus, setLeaveStatus] = useState<'Izin' | 'Sakit'>('Izin');
  const [leaveDate, setLeaveDate] = useState<string>(() => getWIBDateString());
  const [leaveNotes, setLeaveNotes] = useState<string>('');
  const [submittingLeave, setSubmittingLeave] = useState<boolean>(false);

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveDate || !/^\d{4}-\d{2}-\d{2}$/.test(leaveDate)) {
      showError('Tanggal Tidak Valid', 'Pilih tanggal pengajuan izin atau sakit.');
      return;
    }
    if (leaveNotes.trim().length < 3) {
      showError('Keterangan Wajib Diisi', 'Tuliskan alasan izin atau sakit minimal 3 karakter.');
      return;
    }

    setSubmittingLeave(true);
    try {
      const res = await fetch('/api/student-portal/leave', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentSession.token}`,
        },
        body: JSON.stringify({
          status: leaveStatus,
          date: leaveDate,
          notes: leaveNotes.trim(),
        }),
      });
      const data = await res.json();
      if (res.status === 409 || data.isDuplicate) {
        await showDuplicateAlert(
          activeStudentRef.current.name,
          data.existing?.time || leaveDate,
          data.existing?.status || 'Tercatat'
        );
        return;
      }
      if (!res.ok || !data.success) {
        showError('Gagal Mengajukan', data.message || 'Tidak dapat menyimpan pengajuan izin.');
        return;
      }

      setLeaveNotes('');
      await fetchAuthenticatedPortal(true);
      await showSuccess('Pengajuan Berhasil', data.message);
    } catch {
      showError('Kesalahan Server', 'Tidak dapat terhubung ke server.');
    } finally {
      setSubmittingLeave(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPin || !newPin.trim() || !confirmPin.trim()) {
      showError('Validasi Gagal', 'Semua kolom password wajib diisi.');
      return;
    }
    if (newPin.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password baru minimal 4 karakter.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      showError('Konfirmasi Tidak Cocok', 'Password baru dan konfirmasi harus sama.');
      return;
    }

    setSavingPin(true);
    try {
      const res = await fetch('/api/student-auth/password', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentSession.token}`,
        },
        body: JSON.stringify({
          current_password: currentPin,
          new_password: newPin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Mengubah Password', data.message || 'Periksa kembali password lama Anda.');
        return;
      }

      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      await fetchAuthenticatedPortal(true);
      await showSuccess('Berhasil Diperbarui', data.message);
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setSavingPin(false);
    }
  };

  const handleStudentLogout = () => {
    fetch('/api/student-auth/logout', { method: 'POST' }).catch(() => {});
    onLogout();
  };

  const activeStudent = portalData?.student || studentSession.student;
  const todayAttendance = portalData?.todayAttendance || null;
  const recentOwnAttendances = (portalData?.attendances || []).slice(0, 5);

  const filteredAttendances = (portalData?.attendances || []).filter((record) => {
    if (statusFilter !== 'Semua' && record.status !== statusFilter) return false;
    if (monthFilter && !record.date.startsWith(monthFilter)) return false;
    if (searchNotes.trim()) {
      const q = searchNotes.trim().toLowerCase();
      const matchDate = record.date.toLowerCase().includes(q);
      const matchNotes = (record.notes || '').toLowerCase().includes(q);
      if (!matchDate && !matchNotes) return false;
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Left Sidebar (Collapsible on Desktop) */}
      <StudentSidebar
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
      />

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 min-h-screen transition-[padding] duration-300 ease-in-out ${
          isSidebarCollapsed ? 'lg:pl-20' : 'lg:pl-72'
        }`}
      >
        {/* Top Navbar with Top-Right Student Profile */}
        <StudentNavbar
          onOpenSidebar={() => setIsSidebarOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebarCollapse={toggleSidebarCollapsed}
          student={activeStudent}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onLogout={handleStudentLogout}
          settings={settings}
        />

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto space-y-6">
          {portalError && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{portalError}</span>
              </div>
              <button
                type="button"
                onClick={() => fetchAuthenticatedPortal()}
                className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {/* ================================================================ */}
          {/* VIEW 1: DASHBOARD SISWA                                          */}
          {/* ================================================================ */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {/* Page Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                    Dashboard Siswa
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-700">{activeStudent.name}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">NIS {activeStudent.nis}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeStudent.class_name}</span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => fetchAuthenticatedPortal()}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors self-start sm:self-auto cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${portalLoading ? 'animate-spin' : ''}`} />
                  <span>Muat Ulang</span>
                </button>
              </div>

              {/* Reminder banner when student is still using default password */}
              {activeStudent.is_default_password && (
                <section
                  aria-label="Pengingat keamanan password default"
                  className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
                      <KeyRound className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-amber-950">
                        Segera Ganti Password Default Anda
                      </h2>
                      <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                        Akun Anda masih menggunakan password bawaan sekolah (<span className="font-mono font-semibold">absensipintar123</span>). Demi keamanan, ubah ke password pribadi Anda sendiri.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('profil');
                      setTimeout(() => {
                        const input = document.getElementById('student-current-pin');
                        input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        input?.focus();
                      }, 100);
                    }}
                    className="px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Ubah Password Sekarang</span>
                  </button>
                </section>
              )}

              {activeHoliday.isHoliday && (
                <section
                  aria-label="Informasi hari libur sekolah"
                  className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3.5">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
                      <CalendarOff className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-amber-950">
                        Hari Libur Sekolah: {activeHoliday.name}
                      </h2>
                      <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                        {formatIndonesianShortDate(activeTodayDate)} ·{' '}
                        {isAttendanceLocked
                          ? 'Kegiatan presensi sedang ditutup sesuai jadwal hari libur sekolah.'
                          : 'Hari ini terdaftar sebagai hari libur sekolah.'}
                      </p>
                    </div>
                  </div>
                  {isAttendanceLocked && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-bold text-amber-900 shrink-0 self-start sm:self-center">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Absensi Ditutup</span>
                    </span>
                  )}
                </section>
              )}

              {/* Today's Check-In Status Card */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
                <div className="flex items-start gap-4">
                  <div
                    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                      todayAttendance
                        ? todayAttendance.status === 'Terlambat'
                          ? 'bg-amber-50 border-amber-200 text-amber-700'
                          : todayAttendance.status === 'Izin'
                          ? 'bg-blue-50 border-blue-200 text-blue-700'
                          : todayAttendance.status === 'Sakit'
                          ? 'bg-violet-50 border-violet-200 text-violet-700'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : isAttendanceLocked
                        ? 'bg-amber-50 border-amber-200 text-amber-700'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {todayAttendance ? (
                      todayAttendance.status === 'Terlambat' ? (
                        <ClockAlert className="w-6 h-6" />
                      ) : todayAttendance.status === 'Izin' ? (
                        <AlertTriangle className="w-6 h-6" />
                      ) : todayAttendance.status === 'Sakit' ? (
                        <HeartPulse className="w-6 h-6" />
                      ) : (
                        <CheckCircle2 className="w-6 h-6" />
                      )
                    ) : isAttendanceLocked ? (
                      <CalendarOff className="w-6 h-6" />
                    ) : (
                      <CalendarDays className="w-6 h-6" />
                    )}
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-slate-500">
                      Status Kehadiran Hari Ini ·{' '}
                      <span className="font-mono">{portalData?.todayDate || '-'}</span>
                    </p>
                    {todayAttendance ? (
                      <>
                        <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
                          Sudah Tercatat: {todayAttendance.status}
                        </h2>
                        <p className="text-xs text-slate-600 mt-1">
                          Jam masuk tercatat pada{' '}
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            {todayAttendance.time} WIB
                          </span>{' '}
                          melalui {todayAttendance.method === 'face' ? 'AI Wajah' : 'Manual'}.
                        </p>
                      </>
                    ) : isAttendanceLocked ? (
                      <>
                        <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
                          Hari Libur Sekolah
                        </h2>
                        <p className="text-xs text-slate-500 mt-1">
                          {activeHoliday.name} · Tidak ada kewajiban absensi hari ini.
                        </p>
                      </>
                    ) : (
                      <>
                        <h2 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
                          Belum Absen Hari Ini
                        </h2>
                        <p className="text-xs text-slate-500 mt-1">
                          Batas keterlambatan masuk pukul{' '}
                          <span className="font-mono tabular-nums font-semibold text-slate-700">
                            {settings.late_cutoff_time || '07:15'} WIB
                          </span>
                          . Silakan lakukan absensi di sekolah atau ajukan izin/sakit jika berhalangan hadir.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  {todayAttendance ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('rekap')}
                      className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <span>Lihat Rekap &amp; Izin</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : isAttendanceLocked ? (
                    <span className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold inline-flex items-center gap-2">
                      <Lock className="w-4 h-4" />
                      <span>Absensi Ditutup</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab('rekap')}
                      className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <ClipboardPenLine className="w-4 h-4" />
                      <span>Ajukan Izin / Sakit</span>
                    </button>
                  )}
                </div>
              </section>

              {/* 4 KPI Summary Cards */}
              <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-xs font-semibold text-slate-500">Hadir Tepat Waktu</p>
                  <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1.5">
                    {portalData?.summary.total_hadir ?? 0}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">Hari tercatat hadir</p>
                </div>

                <div className="p-5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-xs font-semibold text-slate-500">Terlambat</p>
                  <p className="text-2xl font-bold text-amber-700 font-mono tabular-nums mt-1.5">
                    {portalData?.summary.total_terlambat ?? 0}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Lewat {settings.late_cutoff_time || '07:15'} WIB
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-xs font-semibold text-slate-500">Izin &amp; Sakit</p>
                  <p className="text-2xl font-bold text-blue-700 font-mono tabular-nums mt-1.5">
                    {(portalData?.summary.total_izin ?? 0) + (portalData?.summary.total_sakit ?? 0)}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Izin: {portalData?.summary.total_izin ?? 0} · Sakit: {portalData?.summary.total_sakit ?? 0}
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-xs font-semibold text-slate-500">Ketepatan Waktu</p>
                  <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
                    {portalData?.summary.on_time_rate ?? 0}%
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Dari {portalData?.summary.total_records ?? 0} total catatan
                  </p>
                </div>
              </section>

              {/* Recent 5 Attendance Records */}
              <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Riwayat Kehadiran Terbaru
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      5 catatan presensi terakhir pada akun Anda.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('rekap')}
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <span>Lihat Rekap &amp; Izin</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-3 px-4 w-12 text-center">No</th>
                        <th className="py-3 px-4">Tanggal</th>
                        <th className="py-3 px-4">Jam Masuk</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Metode</th>
                        <th className="py-3 px-4">Keterangan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {portalLoading && !portalData ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-slate-400">
                            Memuat riwayat kehadiran...
                          </td>
                        </tr>
                      ) : recentOwnAttendances.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-slate-500">
                            Belum ada riwayat presensi yang tercatat pada akun Anda.
                          </td>
                        </tr>
                      ) : (
                        recentOwnAttendances.map((rec, idx) => {
                          const isLate = rec.status === 'Terlambat';
                          const isIzin = rec.status === 'Izin';
                          const isSakit = rec.status === 'Sakit';
                          return (
                            <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                              <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-slate-800 whitespace-nowrap">
                                {rec.date}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                {rec.time} WIB
                              </td>
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-semibold ${
                                    isLate
                                      ? 'text-amber-700'
                                      : isIzin
                                      ? 'text-blue-700'
                                      : isSakit
                                      ? 'text-violet-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {isLate ? (
                                    <ClockAlert className="w-3.5 h-3.5" />
                                  ) : isIzin ? (
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  ) : isSakit ? (
                                    <HeartPulse className="w-3.5 h-3.5" />
                                  ) : (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  )}
                                  <span>{rec.status}</span>
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                                {rec.method === 'face' ? 'AI Wajah' : 'Manual'}
                              </td>
                              <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">
                                {rec.notes || '-'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {/* ================================================================ */}
          {/* VIEW 2: REKAP ABSENSI & PENGAJUAN IZIN / SAKIT                   */}
          {/* ================================================================ */}
          {activeTab === 'rekap' && (() => {
            const leaveHoliday = getHolidayInfoForDate(leaveDate, settings);
            const isLeaveDateLocked = leaveHoliday.isHoliday && leaveHoliday.blockAttendance;
            const leavePresets =
              leaveStatus === 'Sakit'
                ? ['Demam / Kurang Sehat', 'Surat Keterangan Dokter', 'Rawat Jalan / Istirahat']
                : ['Izin Keperluan Keluarga', 'Dispensasi Lomba / Sekolah', 'Urusan Pribadi'];

            return (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
                      <CalendarCheck className="w-6 h-6 text-emerald-700" />
                      <span>Rekap Absensi &amp; Pengajuan Izin</span>
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-500 mt-1">
                      Lihat riwayat lengkap kehadiran, filter status izin/sakit, atau ajukan keterangan izin maupun sakit secara mandiri.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => fetchAuthenticatedPortal()}
                    className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors self-start sm:self-auto cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${portalLoading ? 'animate-spin' : ''}`} />
                    <span>Muat Ulang</span>
                  </button>
                </div>

                {/* 4 Summary Cards */}
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Hadir</p>
                      <p className="text-xl font-extrabold text-emerald-700 font-mono tabular-nums">
                        {portalData?.summary.total_hadir ?? 0}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <ClockAlert className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Terlambat</p>
                      <p className="text-xl font-extrabold text-amber-700 font-mono tabular-nums">
                        {portalData?.summary.total_terlambat ?? 0}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Izin</p>
                      <p className="text-xl font-extrabold text-blue-700 font-mono tabular-nums">
                        {portalData?.summary.total_izin ?? 0}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
                      <HeartPulse className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Sakit</p>
                      <p className="text-xl font-extrabold text-violet-700 font-mono tabular-nums">
                        {portalData?.summary.total_sakit ?? 0}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Leave / Sick Submission Card */}
                <section className="bg-white border border-slate-200 rounded-2xl p-6">
                  <div className="flex items-start gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
                      <ClipboardPenLine className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Ajukan Izin atau Sakit
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Jika Anda tidak dapat mengikuti pembelajaran karena izin atau sakit, kirim pengajuan di bawah ini agar langsung tercatat di rekap kehadiran.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleSubmitLeave} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                      {/* Jenis Izin / Sakit */}
                      <div className="md:col-span-3">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                          Jenis Pengajuan *
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setLeaveStatus('Izin')}
                            className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                              leaveStatus === 'Izin'
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            Izin
                          </button>
                          <button
                            type="button"
                            onClick={() => setLeaveStatus('Sakit')}
                            className={`py-2.5 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                              leaveStatus === 'Sakit'
                                ? 'bg-violet-600 text-white border-violet-600'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            Sakit
                          </button>
                        </div>
                      </div>

                      {/* Tanggal */}
                      <div className="md:col-span-3">
                        <label
                          htmlFor="student-leave-date"
                          className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
                        >
                          Tanggal *
                        </label>
                        <input
                          id="student-leave-date"
                          type="date"
                          value={leaveDate}
                          onChange={(e) => setLeaveDate(e.target.value)}
                          required
                          className="w-full px-3.5 py-2 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                        />
                      </div>

                      {/* Alasan + Submit */}
                      <div className="md:col-span-6">
                        <label
                          htmlFor="student-leave-notes"
                          className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
                        >
                          Alasan / Keterangan ({leaveStatus}) *
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            id="student-leave-notes"
                            type="text"
                            value={leaveNotes}
                            onChange={(e) => setLeaveNotes(e.target.value)}
                            placeholder={
                              leaveStatus === 'Sakit'
                                ? 'Contoh: Demam, butuh istirahat di rumah'
                                : 'Contoh: Izin acara keluarga / dispensasi lomba'
                            }
                            required
                            className="flex-1 px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                          />
                          <button
                            type="submit"
                            disabled={submittingLeave || isLeaveDateLocked}
                            className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>
                              {submittingLeave
                                ? 'Mengirim...'
                                : `Kirim ${leaveStatus}`}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-1">Pilihan cepat:</span>
                      {leavePresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setLeaveNotes(preset)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>

                    {leaveHoliday.isHoliday && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
                        <CalendarOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <span>
                          Tanggal <b>{formatIndonesianShortDate(leaveDate)}</b> adalah hari libur (<b>{leaveHoliday.name}</b>).{' '}
                          {isLeaveDateLocked
                            ? 'Pengajuan izin atau sakit tidak diperlukan karena hari tersebut adalah hari libur sekolah.'
                            : 'Hari tersebut ditandai sebagai hari libur sekolah.'}
                        </span>
                      </div>
                    )}
                  </form>
                </section>

                {/* Personal Attendance & Leave History Table */}
                <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Riwayat Kehadiran &amp; Izin Pribadi
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Menampilkan {filteredAttendances.length} dari {portalData?.attendances.length ?? 0} catatan presensi.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="inline-flex p-1 rounded-lg bg-slate-100 border border-slate-200 overflow-x-auto">
                        {(['Semua', 'Hadir', 'Terlambat', 'Izin', 'Sakit'] as const).map((statusOption) => (
                          <button
                            key={statusOption}
                            type="button"
                            onClick={() => setStatusFilter(statusOption)}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              statusFilter === statusOption
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {statusOption}
                          </button>
                        ))}
                      </div>

                      <input
                        type="month"
                        value={monthFilter}
                        onChange={(e) => setMonthFilter(e.target.value)}
                        aria-label="Filter bulan"
                        className="px-3 py-1.5 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchNotes}
                          onChange={(e) => setSearchNotes(e.target.value)}
                          placeholder="Cari tanggal / catatan..."
                          className="pl-8 pr-3 py-1.5 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 w-44"
                        />
                      </div>

                      {(statusFilter !== 'Semua' || monthFilter || searchNotes) && (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusFilter('Semua');
                            setMonthFilter('');
                            setSearchNotes('');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4 w-12 text-center">No</th>
                          <th className="py-3 px-4">Tanggal</th>
                          <th className="py-3 px-4">Jam Tercatat</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-4">Metode</th>
                          <th className="py-3 px-4">Keterangan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {portalLoading && !portalData ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-slate-400">
                              Memuat riwayat kehadiran...
                            </td>
                          </tr>
                        ) : filteredAttendances.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-slate-500">
                              Belum ada catatan presensi atau izin yang sesuai dengan filter saat ini.
                            </td>
                          </tr>
                        ) : (
                          filteredAttendances.map((rec, idx) => {
                            const isLate = rec.status === 'Terlambat';
                            const isIzin = rec.status === 'Izin';
                            const isSakit = rec.status === 'Sakit';
                            return (
                              <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                                <td className="py-2.5 px-4 text-center font-mono tabular-nums text-slate-400">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-4 font-mono tabular-nums font-medium text-slate-800 whitespace-nowrap">
                                  {rec.date}
                                </td>
                                <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                  {rec.time} WIB
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap">
                                  <span
                                    className={`inline-flex items-center gap-1.5 font-semibold ${
                                      isLate
                                        ? 'text-amber-700'
                                        : isIzin
                                        ? 'text-blue-700'
                                        : isSakit
                                        ? 'text-violet-700'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {isLate ? (
                                      <ClockAlert className="w-3.5 h-3.5" />
                                    ) : isIzin ? (
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                    ) : isSakit ? (
                                      <HeartPulse className="w-3.5 h-3.5" />
                                    ) : (
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                    )}
                                    <span>{rec.status}</span>
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                                  {rec.method === 'face' ? 'AI Wajah' : 'Manual'}
                                </td>
                                <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">
                                  {rec.notes || '-'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Ketepatan waktu hadir:{' '}
                      <b className="text-slate-800 font-mono tabular-nums">
                        {portalData?.summary.on_time_rate ?? 0}%
                      </b>
                    </span>
                    <span>
                      Total Izin &amp; Sakit:{' '}
                      <b className="text-slate-800 font-mono tabular-nums">
                        {(portalData?.summary.total_izin ?? 0) + (portalData?.summary.total_sakit ?? 0)}
                      </b>{' '}
                      hari
                    </span>
                  </div>
                </section>
              </div>
            );
          })()}

          {/* ================================================================ */}
          {/* VIEW 4: PROFIL & KEAMANAN AKUN                                   */}
          {/* ================================================================ */}
          {activeTab === 'profil' && (
            <div className="space-y-6">
              <div className="pb-4 border-b border-slate-200">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Profil &amp; Keamanan Akun
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  Informasi identitas akun siswa dan pengaturan password pribadi.
                </p>
              </div>

              {/* Student Identity Header */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                <div className="flex items-center gap-4">
                  <StudentAvatar
                    src={activeStudent.photo_url}
                    name={activeStudent.name}
                    sizeClass="w-16 h-16 text-lg"
                  />
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">
                      {activeStudent.name}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-800">
                        NIS: {activeStudent.nis}
                      </span>
                      {activeStudent.username && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-700">
                            Username: {activeStudent.username}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{activeStudent.class_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeStudent.gender === 'L' ? 'Laki-laki' : 'Perempuan'}</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <span className="text-slate-500 block">
                      Status Hari Ini ({portalData?.todayDate || '-'})
                    </span>
                    {todayAttendance ? (
                      <span
                        className={`font-bold text-sm flex items-center gap-1.5 mt-0.5 ${
                          todayAttendance.status === 'Terlambat'
                            ? 'text-amber-700'
                            : todayAttendance.status === 'Izin'
                            ? 'text-blue-700'
                            : todayAttendance.status === 'Sakit'
                            ? 'text-violet-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {todayAttendance.status === 'Terlambat' ? (
                          <ClockAlert className="w-4 h-4" />
                        ) : todayAttendance.status === 'Izin' ? (
                          <AlertTriangle className="w-4 h-4" />
                        ) : todayAttendance.status === 'Sakit' ? (
                          <HeartPulse className="w-4 h-4" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        <span>
                          {todayAttendance.status} ·{' '}
                          <span className="font-mono tabular-nums">
                            {todayAttendance.time} WIB
                          </span>
                        </span>
                      </span>
                    ) : isAttendanceLocked ? (
                      <span className="font-bold text-sm text-amber-800 block mt-0.5">
                        Hari Libur ({activeHoliday.name})
                      </span>
                    ) : (
                      <span className="font-bold text-sm text-rose-700 block mt-0.5">
                        Belum Absen Hari Ini
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('rekap')}
                    className="px-4 py-2.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CalendarCheck className="w-4 h-4 text-emerald-700" />
                    <span>Rekap &amp; Izin</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fetchAuthenticatedPortal()}
                    className="p-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
                    title="Muat ulang data siswa"
                  >
                    <RefreshCw className={`w-4 h-4 ${portalLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </section>

              {/* Student Account Security: Change Password */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6">
                <div className="flex items-start gap-3 mb-5">
                  <KeyRound className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Keamanan Akun (Ubah Password)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Perbarui password akun siswa Anda agar akses portal dan riwayat kehadiran pribadi tetap aman.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
                  <div>
                    <label
                      htmlFor="student-current-pin"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Password Lama
                    </label>
                    <input
                      id="student-current-pin"
                      type="password"
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                      placeholder="Password saat ini"
                      className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="student-new-pin"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Password Baru
                    </label>
                    <input
                      id="student-new-pin"
                      type="password"
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value)}
                      placeholder="Minimal 4 karakter"
                      className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="student-confirm-pin"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Konfirmasi Password Baru
                    </label>
                    <input
                      id="student-confirm-pin"
                      type="password"
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value)}
                      placeholder="Ulangi password baru"
                      className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                      required
                    />
                  </div>

                  <div>
                    <button
                      type="submit"
                      disabled={savingPin}
                      className="w-full px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingPin ? 'Menyimpan...' : 'Simpan Password'}</span>
                    </button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
