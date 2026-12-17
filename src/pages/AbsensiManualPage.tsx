import React, { useState, useEffect, useCallback } from 'react';
import {
  ClipboardPenLine,
  Search,
  CalendarOff,
  CheckCircle,
  UserCheck,
  Clock,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { Student, AttendanceRecord, SystemSettings, User } from '../types/index.ts';
import { getWIBDateString } from '../utils/timezone.ts';
import { getHolidayInfoForDate, formatIndonesianShortDate } from '../utils/holidays.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showDuplicateAlert, showError, showSuccess } from '../utils/sweetalert.ts';

interface AbsensiManualPageProps {
  settings: SystemSettings;
  user?: User | null;
}

export const AbsensiManualPage: React.FC<AbsensiManualPageProps> = ({ settings, user }) => {
  const scopedClass = user?.role === 'walikelas' ? (user.assigned_class || '') : '';
  const lateCutoffTime = settings.late_cutoff_time || '07:15';
  const todayWibDate = getWIBDateString();
  const todayHoliday = getHolidayInfoForDate(todayWibDate, settings);
  const isTodayLocked = todayHoliday.isHoliday && todayHoliday.blockAttendance;

  const [allStudents, setAllStudents] = useState<Student[]>([]);
  const [loadingStudents, setLoadingStudents] = useState<boolean>(true);
  const [recentAttendances, setRecentAttendances] = useState<AttendanceRecord[]>([]);
  const [loadingRecent, setLoadingRecent] = useState<boolean>(true);

  const [manualSearch, setManualSearch] = useState('');
  const [manualClassFilter, setManualClassFilter] = useState(scopedClass || 'Semua Kelas');
  const [manualDate, setManualDate] = useState<string>(() => getWIBDateString());
  const [manualStudentId, setManualStudentId] = useState<number | ''>('');
  const [manualStatus, setManualStatus] = useState<'Izin' | 'Sakit' | 'Hadir' | 'Terlambat'>('Izin');
  const [manualNotes, setManualNotes] = useState('');
  const [manualSubmitting, setManualSubmitting] = useState(false);

  const loadAllStudents = useCallback(async () => {
    setLoadingStudents(true);
    try {
      const res = await staffFetch('/api/students');
      const data = await res.json();
      if (data.success && Array.isArray(data.students)) {
        setAllStudents(data.students);
      }
    } catch (err) {
      console.error('Failed to load students list:', err);
    } finally {
      setLoadingStudents(false);
    }
  }, []);

  const loadRecentAttendances = useCallback(async () => {
    setLoadingRecent(true);
    try {
      const res = await staffFetch('/api/attendance/stats/today');
      const data = await res.json();
      if (data.success && Array.isArray(data.recentAttendances)) {
        setRecentAttendances(data.recentAttendances);
      }
    } catch (err) {
      console.error('Failed to load recent attendances:', err);
    } finally {
      setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    if (scopedClass) {
      setManualClassFilter(scopedClass);
    }
  }, [scopedClass]);

  useEffect(() => {
    loadAllStudents();
    loadRecentAttendances();
  }, [loadAllStudents, loadRecentAttendances]);

  const classOptions = scopedClass
    ? [scopedClass]
    : [
        'Semua Kelas',
        ...Array.from(new Set(allStudents.map((s) => s.class_name).filter(Boolean))).sort(),
      ];

  const filteredStudents = allStudents.filter((s) => {
    const activeClassFilter = scopedClass || manualClassFilter;
    if (activeClassFilter !== 'Semua Kelas' && s.class_name !== activeClassFilter) {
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

  const selectedStudent =
    manualStudentId !== ''
      ? allStudents.find((s) => s.id === Number(manualStudentId)) || null
      : null;

  const reasonPresets =
    manualStatus === 'Sakit'
      ? ['Demam / Kurang Sehat', 'Surat Keterangan Dokter', 'Rawat Jalan / Istirahat']
      : manualStatus === 'Izin'
      ? ['Izin Keperluan Keluarga', 'Dispensasi Lomba / Sekolah', 'Urusan Pribadi']
      : [];

  const manualHoliday = getHolidayInfoForDate(manualDate, settings);
  const isManualDateLocked = manualHoliday.isHoliday && manualHoliday.blockAttendance;

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualStudentId) {
      showError('Validasi Gagal', 'Silakan pilih siswa yang akan diabsen.');
      return;
    }
    if (isManualDateLocked) {
      showError(
        'Absensi Ditutup (Hari Libur)',
        `Tanggal ${formatIndonesianShortDate(manualDate)} ditetapkan sebagai ${manualHoliday.name}.`
      );
      return;
    }

    const recorderLabel = scopedClass ? `Wali Kelas ${scopedClass}` : 'Admin';
    const defaultNote =
      manualStatus === 'Izin'
        ? `Izin (dicatat manual oleh ${recorderLabel})`
        : manualStatus === 'Sakit'
        ? `Sakit (dicatat manual oleh ${recorderLabel})`
        : `Presensi manual oleh ${recorderLabel}`;

    setManualSubmitting(true);
    try {
      const res = await staffFetch('/api/attendance', {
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
      } else if (res.ok && data.success) {
        await loadRecentAttendances();
        await showSuccess('Absensi Manual Berhasil', data.message);
        setManualStudentId('');
        setManualNotes('');
      } else {
        showError('Gagal Absensi', data.message || 'Tidak dapat mencatat absensi manual.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat mencatat absensi manual.');
    } finally {
      setManualSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
            <ClipboardPenLine className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              Absensi Manual Siswa
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Catat kehadiran siswa secara manual untuk status Izin, Sakit, Hadir, atau Terlambat tanpa pemindaian kamera.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            loadAllStudents();
            loadRecentAttendances();
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer self-start sm:self-center"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Muat Ulang Data</span>
        </button>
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
                {isTodayLocked
                  ? 'Pencatatan absensi untuk hari ini dikunci sesuai pengaturan hari libur.'
                  : 'Tanggal ini terdaftar sebagai hari libur, namun penguncian absensi dinonaktifkan.'}
              </p>
            </div>
          </div>
          {isTodayLocked && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-200 text-xs font-bold text-amber-900 shrink-0 self-start sm:self-center">
              <Lock className="w-3.5 h-3.5" />
              <span>Absensi Ditutup</span>
            </span>
          )}
        </div>
      )}

      {/* Main Two-Column Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Form Absensi Manual */}
        <div className="lg:col-span-7 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between gap-2 pb-4 mb-5 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Form Input Kehadiran Manual
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Pilih siswa, tanggal, dan status kehadiran yang ingin dicatat.
              </p>
            </div>
          </div>

          <form onSubmit={handleManualSubmit} className="space-y-5">
            {/* Search & Filter Class */}
            <div className="space-y-2.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                1. Cari &amp; Pilih Siswa *
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={manualSearch}
                    onChange={(e) => setManualSearch(e.target.value)}
                    placeholder="Cari nama atau NIS..."
                    className="w-full pl-9 pr-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                  />
                </div>

                <select
                  value={scopedClass || manualClassFilter}
                  disabled={Boolean(scopedClass)}
                  onChange={(e) => setManualClassFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:opacity-80 disabled:cursor-not-allowed"
                >
                  {classOptions.map((cls) => (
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
                disabled={loadingStudents}
                className="w-full px-3.5 py-2.5 text-xs text-slate-800 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="">
                  {loadingStudents
                    ? '-- Memuat daftar siswa... --'
                    : filteredStudents.length === 0
                    ? '-- Tidak ada siswa yang cocok --'
                    : `-- Pilih Siswa (${filteredStudents.length} tersedia) --`}
                </option>
                {filteredStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.nis} - {s.class_name})
                  </option>
                ))}
              </select>

              {selectedStudent && (
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold text-emerald-950">{selectedStudent.name}</p>
                    <p className="text-emerald-800">
                      NIS: <span className="font-mono font-semibold">{selectedStudent.nis}</span> · Kelas:{' '}
                      <span className="font-semibold">{selectedStudent.class_name}</span>
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                    Siswa Terpilih
                  </span>
                </div>
              )}
            </div>

            {/* Date & Status */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  2. Tanggal *
                </label>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  3. Status Kehadiran *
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
                      className={`py-2.5 px-2.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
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

            {/* Notes + Presets */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                4. Keterangan / Alasan {manualStatus === 'Izin' || manualStatus === 'Sakit' ? `(${manualStatus})` : ''}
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
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
                <CalendarOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Tanggal <b>{formatIndonesianShortDate(manualDate)}</b> adalah hari libur (
                  <b>{manualHoliday.name}</b>).{' '}
                  {isManualDateLocked
                    ? 'Penguncian absensi hari libur sedang aktif sehingga penyimpanan absensi pada tanggal ini diblokir.'
                    : 'Anda tetap dapat mencatat manual karena penguncian hari libur tidak diaktifkan.'}
                </span>
              </div>
            )}

            <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setManualStudentId('');
                  setManualNotes('');
                  setManualDate(getWIBDateString());
                }}
                className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Reset Form
              </button>
              <button
                type="submit"
                disabled={manualSubmitting || isManualDateLocked}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle className="w-4 h-4" />
                <span>{manualSubmitting ? 'Menyimpan...' : `Simpan Status ${manualStatus}`}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Right: Recent Today Feed + Rules */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-600" />
                <span>Presensi Terbaru Hari Ini</span>
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {recentAttendances.length} terbaru
              </span>
            </div>

            {loadingRecent ? (
              <p className="text-xs text-slate-400 text-center py-6">Memuat data presensi...</p>
            ) : recentAttendances.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-6">
                Belum ada siswa yang tercatat presensi hari ini.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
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
                          {rec.nis} · {rec.class_name} ·{' '}
                          <span className="text-slate-400">
                            {rec.method === 'face' ? 'AI Wajah' : 'Manual'}
                          </span>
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

          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200/60 text-xs text-emerald-950 space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-emerald-900">
              <Clock className="w-4 h-4 text-emerald-700" />
              <span>Ketentuan Absensi Manual:</span>
            </div>
            <p>• Setiap siswa hanya dapat memiliki 1 catatan presensi per tanggal.</p>
            <p>• Gunakan status <b>Izin</b> atau <b>Sakit</b> untuk siswa yang berhalangan hadir.</p>
            <p>
              • Batas jam masuk otomatis sistem saat ini adalah{' '}
              <b className="font-mono tabular-nums">{lateCutoffTime} WIB</b>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
