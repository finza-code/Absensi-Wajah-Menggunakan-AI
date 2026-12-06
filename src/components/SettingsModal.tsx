import React, { useState, useEffect } from 'react';
import {
  X,
  Clock,
  School,
  Calendar,
  Save,
  Database,
  Download,
  Upload,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Check,
  RefreshCw,
  CalendarOff,
  Plus,
  Trash2,
  Lock,
} from 'lucide-react';
import { HolidayEntry, SystemSettings } from '../types/index.ts';
import { showSuccess, showError, showConfirm } from '../utils/sweetalert.ts';
import { getWIBDateString } from '../utils/timezone.ts';
import { INDONESIAN_DAY_OPTIONS, formatIndonesianShortDate } from '../utils/holidays.ts';

interface BackupPayload {
  app?: string;
  version?: number;
  exported_at?: string;
  counts?: {
    students?: number;
    face_data?: number;
    attendances?: number;
    student_accounts?: number;
    settings?: number;
  };
  data: {
    students: unknown[];
    face_data: unknown[];
    attendances: unknown[];
    student_accounts: unknown[];
    settings: unknown[];
  };
}

interface SupabaseStatusInfo {
  configured: boolean;
  connected: boolean;
  tablesReady: boolean;
  projectName: string;
  projectId: string;
  supabaseUrl: string;
  missingTables: string[];
  errorMessage?: string;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: SystemSettings;
  onSave: (newSettings: SystemSettings) => void;
  onDataRestored?: (restoredSettings: SystemSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
  onDataRestored,
}) => {
  const [activeTab, setActiveTab] = useState<'general' | 'holidays' | 'backup' | 'supabase'>('general');
  const [formData, setFormData] = useState<SystemSettings>({ ...settings });
  const [loading, setLoading] = useState(false);

  // Holiday configuration state
  const [weeklyHolidays, setWeeklyHolidays] = useState<number[]>(
    Array.isArray(settings.weekly_holidays) ? [...settings.weekly_holidays] : []
  );
  const [holidayEntries, setHolidayEntries] = useState<HolidayEntry[]>(
    Array.isArray(settings.holidays) ? [...settings.holidays] : []
  );
  const [blockOnHoliday, setBlockOnHoliday] = useState<boolean>(
    settings.block_attendance_on_holiday !== false
  );
  const [newHolidayStart, setNewHolidayStart] = useState<string>(() => getWIBDateString());
  const [newHolidayEnd, setNewHolidayEnd] = useState<string>('');
  const [newHolidayName, setNewHolidayName] = useState<string>('');
  const [savingHolidays, setSavingHolidays] = useState(false);

  // Backup & Restore state
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [parsedBackup, setParsedBackup] = useState<BackupPayload | null>(null);

  // Supabase state
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseStatusInfo | null>(null);
  const [schemaSql, setSchemaSql] = useState('');
  const [checkingSupabase, setCheckingSupabase] = useState(false);
  const [syncingSupabase, setSyncingSupabase] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showSqlPreview, setShowSqlPreview] = useState(false);

  const loadSupabaseStatus = async (refresh = true) => {
    setCheckingSupabase(true);
    try {
      const res = await fetch(`/api/supabase/status${refresh ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (res.ok && data.success && data.status) {
        setSupabaseStatus(data.status);
        setSchemaSql(typeof data.schemaSql === 'string' ? data.schemaSql : '');
        if (data.status.tablesReady && onDataRestored) {
          const settingsRes = await fetch('/api/settings');
          const settingsData = await settingsRes.json();
          if (settingsData?.success && settingsData?.settings) {
            onSave(settingsData.settings);
            onDataRestored(settingsData.settings);
          }
        }
      }
    } catch {
      showError('Gagal Memeriksa Koneksi', 'Tidak dapat menghubungi server untuk mengecek Supabase.');
    } finally {
      setCheckingSupabase(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setFormData({ ...settings });
      setWeeklyHolidays(Array.isArray(settings.weekly_holidays) ? [...settings.weekly_holidays] : []);
      setHolidayEntries(Array.isArray(settings.holidays) ? [...settings.holidays] : []);
      setBlockOnHoliday(settings.block_attendance_on_holiday !== false);
      setNewHolidayStart(getWIBDateString());
      setNewHolidayEnd('');
      setNewHolidayName('');
      setRestoreFileName('');
      setParsedBackup(null);
      setCopiedSql(false);
    }
  }, [isOpen, settings]);

  useEffect(() => {
    if (isOpen && activeTab === 'supabase') {
      loadSupabaseStatus(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeTab]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.late_cutoff_time) {
      showError('Validasi Gagal', 'Jam batas keterlambatan wajib diisi.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (data.success) {
        onSave(data.settings || formData);
        showSuccess(
          'Pengaturan Disimpan',
          'Batas jam keterlambatan dan identitas sekolah telah diperbarui.'
        );
        onClose();
      } else {
        showError('Gagal Menyimpan', data.message);
      }
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  };

  const toggleWeeklyHoliday = (dayIndex: number) => {
    setWeeklyHolidays((prev) =>
      prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex].sort((a, b) => a - b)
    );
  };

  const handleAddHolidayEntry = () => {
    const start = newHolidayStart.trim();
    const end = newHolidayEnd.trim();
    const name = newHolidayName.trim();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
      showError('Tanggal Tidak Valid', 'Pilih tanggal mulai hari libur terlebih dahulu.');
      return;
    }
    if (!name) {
      showError('Nama Hari Libur Kosong', 'Isi keterangan hari libur (mis. Hari Raya / Cuti Bersama).');
      return;
    }
    if (end && (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start)) {
      showError(
        'Rentang Tanggal Tidak Valid',
        'Tanggal selesai harus sama atau lebih besar dari tanggal mulai.'
      );
      return;
    }

    const datesToAdd: string[] = [];
    const [sy, sm, sd] = start.split('-').map(Number);
    const cursor = new Date(Date.UTC(sy, sm - 1, sd));
    const endDateStr = end || start;

    while (datesToAdd.length <= 90) {
      const y = cursor.getUTCFullYear();
      const m = String(cursor.getUTCMonth() + 1).padStart(2, '0');
      const d = String(cursor.getUTCDate()).padStart(2, '0');
      const iso = `${y}-${m}-${d}`;
      datesToAdd.push(iso);
      if (iso >= endDateStr) break;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    if (datesToAdd.length > 90) {
      showError('Rentang Terlalu Panjang', 'Maksimal penambahan rentang libur adalah 90 hari sekaligus.');
      return;
    }

    setHolidayEntries((prev) => {
      const map = new Map<string, string>();
      for (const item of prev) {
        map.set(item.date, item.name);
      }
      for (const d of datesToAdd) {
        map.set(d, name);
      }
      return Array.from(map.entries())
        .map(([date, holidayName]) => ({ date, name: holidayName }))
        .sort((a, b) => a.date.localeCompare(b.date));
    });

    setNewHolidayName('');
    setNewHolidayEnd('');
  };

  const handleRemoveHolidayEntry = (dateStr: string) => {
    setHolidayEntries((prev) => prev.filter((item) => item.date !== dateStr));
  };

  const handleSaveHolidays = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingHolidays(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekly_holidays: weeklyHolidays,
          holidays: holidayEntries,
          block_attendance_on_holiday: blockOnHoliday,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Menyimpan', data.message || 'Gagal menyimpan pengaturan hari libur.');
        return;
      }

      const updatedSettings: SystemSettings = data.settings || {
        ...settings,
        weekly_holidays: weeklyHolidays,
        holidays: holidayEntries,
        block_attendance_on_holiday: blockOnHoliday,
      };
      onSave(updatedSettings);
      if (onDataRestored) {
        onDataRestored(updatedSettings);
      }
      showSuccess(
        'Pengaturan Hari Libur Disimpan',
        'Jadwal libur rutin, tanggal libur khusus, dan kebijakan absensi telah diperbarui.'
      );
      onClose();
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat terhubung ke server saat menyimpan hari libur.');
    } finally {
      setSavingHolidays(false);
    }
  };

  const handleDownloadBackup = async () => {
    setIsBackingUp(true);
    try {
      const res = await fetch('/api/backup');
      const data = await res.json();
      if (!res.ok || !data.success || !data.backup) {
        showError('Backup Gagal', data.message || 'Gagal mengambil data backup dari server.');
        return;
      }

      const jsonStr = JSON.stringify(data.backup, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Backup_Presensi_Pintar_${getWIBDateString()}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      const c = data.backup.counts || {};
      showSuccess(
        'Backup Berhasil Diunduh',
        `Berhasil mencadangkan ${c.students ?? 0} siswa, ${c.face_data ?? 0} sampel wajah, ${c.student_accounts ?? 0} akun, dan ${c.attendances ?? 0} data absensi.`
      );
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat terhubung ke server saat membuat backup.');
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as BackupPayload;
      const d = parsed?.data;
      if (
        !d ||
        !Array.isArray(d.students) ||
        !Array.isArray(d.face_data) ||
        !Array.isArray(d.attendances) ||
        !Array.isArray(d.student_accounts) ||
        !Array.isArray(d.settings)
      ) {
        showError(
          'File Backup Tidak Valid',
          'Struktur file JSON tidak dikenali. Pilih file hasil unduhan Backup Presensi Pintar.'
        );
        setParsedBackup(null);
        setRestoreFileName('');
        return;
      }

      setParsedBackup(parsed);
      setRestoreFileName(file.name);
    } catch {
      showError('Gagal Membaca File', 'File yang dipilih bukan JSON backup yang valid.');
      setParsedBackup(null);
      setRestoreFileName('');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!parsedBackup) return;

    const confirmed = await showConfirm(
      'Pulihkan Data dari Backup?',
      `Seluruh data siswa, sampel wajah, akun login siswa, absensi, dan pengaturan saat ini akan diganti dengan data dari file "${restoreFileName}".`,
      'Ya, Restore Sekarang',
      'Batal'
    );
    if (!confirmed) return;

    setIsRestoring(true);
    try {
      const res = await fetch('/api/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: parsedBackup }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Restore Gagal', data.message || 'Gagal memulihkan database.');
        return;
      }

      const nextSettings: SystemSettings = data.settings || {
        late_cutoff_time: data.settings?.late_cutoff_time || settings.late_cutoff_time,
        school_name: data.settings?.school_name || settings.school_name,
        academic_year: data.settings?.academic_year || settings.academic_year,
        weekly_holidays: data.settings?.weekly_holidays ?? [],
        holidays: data.settings?.holidays ?? [],
        block_attendance_on_holiday: data.settings?.block_attendance_on_holiday ?? true,
      };
      onSave(nextSettings);
      if (onDataRestored) {
        onDataRestored(nextSettings);
      }

      setParsedBackup(null);
      setRestoreFileName('');
      await showSuccess('Restore Data Berhasil', data.message);
      onClose();
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat terhubung ke server saat proses restore.');
    } finally {
      setIsRestoring(false);
    }
  };

  const handleCopySql = async () => {
    if (!schemaSql) return;
    try {
      await navigator.clipboard.writeText(schemaSql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      showError('Gagal Menyalin', 'Silakan salin script SQL secara manual dari kotak pratinjau.');
    }
  };

  const handleSyncToSupabase = async () => {
    const confirmed = await showConfirm(
      'Sinkronkan Data Lokal ke Supabase?',
      'Data siswa, sampel wajah AI, akun siswa, absensi, dan pengaturan yang tersimpan di penyimpanan lokal akan disalin ke database Supabase Anda.',
      'Ya, Sinkronkan',
      'Batal'
    );
    if (!confirmed) return;

    setSyncingSupabase(true);
    try {
      const res = await fetch('/api/supabase/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Sinkronisasi Gagal', data.message || 'Gagal menyinkronkan data ke Supabase.');
        return;
      }

      const nextSettings: SystemSettings = data.settings || {
        late_cutoff_time: data.settings?.late_cutoff_time || settings.late_cutoff_time,
        school_name: data.settings?.school_name || settings.school_name,
        academic_year: data.settings?.academic_year || settings.academic_year,
        weekly_holidays: data.settings?.weekly_holidays ?? [],
        holidays: data.settings?.holidays ?? [],
        block_attendance_on_holiday: data.settings?.block_attendance_on_holiday ?? true,
      };
      onSave(nextSettings);
      if (onDataRestored) {
        onDataRestored(nextSettings);
      }

      await showSuccess('Sinkronisasi Berhasil', data.message);
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat terhubung ke server saat proses sinkronisasi.');
    } finally {
      setSyncingSupabase(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
      <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            {activeTab === 'general' ? (
              <Clock className="w-5 h-5 text-emerald-300" />
            ) : activeTab === 'holidays' ? (
              <CalendarOff className="w-5 h-5 text-emerald-300" />
            ) : activeTab === 'backup' ? (
              <Database className="w-5 h-5 text-emerald-300" />
            ) : (
              <Cloud className="w-5 h-5 text-emerald-300" />
            )}
            <h3 className="font-bold text-base">Pengaturan Sistem &amp; Database</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-6 pt-4 pb-2 bg-slate-50 border-b border-slate-200 shrink-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-200/70">
            <button
              type="button"
              onClick={() => setActiveTab('general')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'general'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Umum</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('holidays')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'holidays'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarOff className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Hari Libur</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backup')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'backup'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Backup</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('supabase')}
              className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeTab === 'supabase'
                  ? 'bg-white text-emerald-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Supabase</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto">
          {activeTab === 'general' ? (
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-emerald-600" />
                  Batas Jam Masuk (Toleransi Terlambat)
                </label>
                <input
                  type="time"
                  value={formData.late_cutoff_time}
                  onChange={(e) => setFormData({ ...formData, late_cutoff_time: e.target.value })}
                  required
                  className="w-full px-4 py-2.5 text-slate-800 font-mono text-base border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Siswa yang melakukan absensi setelah pukul ini akan otomatis berstatus <b>Terlambat</b>.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <School className="w-4 h-4 text-emerald-600" />
                  Nama Sekolah
                </label>
                <input
                  type="text"
                  value={formData.school_name}
                  onChange={(e) => setFormData({ ...formData, school_name: e.target.value })}
                  required
                  placeholder="Contoh: SMK Negeri 1 Prestasi"
                  className="w-full px-4 py-2.5 text-slate-800 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-emerald-600" />
                  Tahun Ajaran Aktif
                </label>
                <input
                  type="text"
                  value={formData.academic_year}
                  onChange={(e) => setFormData({ ...formData, academic_year: e.target.value })}
                  required
                  placeholder="Contoh: 2026/2027"
                  className="w-full px-4 py-2.5 text-slate-800 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{loading ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
                </button>
              </div>
            </form>
          ) : activeTab === 'holidays' ? (
            <form onSubmit={handleSaveHolidays} className="p-6 space-y-5">
              {/* Attendance Lock Policy */}
              <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                    <Lock className="w-3.5 h-3.5 text-amber-700" />
                    <span>Kunci Absensi Saat Hari Libur</span>
                  </div>
                  <p className="text-[11px] text-amber-900 leading-relaxed">
                    Jika aktif, pemindai wajah (Admin &amp; Portal Siswa) serta absensi manual otomatis ditutup pada hari libur yang dijadwalkan.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                  <input
                    type="checkbox"
                    checked={blockOnHoliday}
                    onChange={(e) => setBlockOnHoliday(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-5 bg-slate-300 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-emerald-500 rounded-full peer peer-checked:after:translate-x-5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-700" />
                </label>
              </div>

              {/* Weekly Routine Holidays */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Libur Rutin Mingguan
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Pilih hari dalam seminggu yang selalu dianggap libur sekolah.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setWeeklyHolidays([])}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      Tidak Ada
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeeklyHolidays([0])}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      Minggu
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeeklyHolidays([0, 6])}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      Sabtu &amp; Minggu
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {INDONESIAN_DAY_OPTIONS.map((day) => {
                    const selected = weeklyHolidays.includes(day.index);
                    return (
                      <button
                        key={day.index}
                        type="button"
                        onClick={() => toggleWeeklyHoliday(day.index)}
                        title={day.full}
                        className={`py-2 px-1 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                          selected
                            ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Specific Dates / National & Academic Holidays */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Tanggal Libur Nasional / Khusus ({holidayEntries.length})
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Tambahkan tanggal libur nasional, cuti bersama, atau libur semester (bisa 1 hari atau rentang tanggal).
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tanggal Mulai *
                      </label>
                      <input
                        type="date"
                        value={newHolidayStart}
                        onChange={(e) => setNewHolidayStart(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Tanggal Selesai (Opsional)
                      </label>
                      <input
                        type="date"
                        value={newHolidayEnd}
                        min={newHolidayStart || undefined}
                        onChange={(e) => setNewHolidayEnd(e.target.value)}
                        className="w-full px-3 py-2 text-xs font-mono text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newHolidayName}
                      onChange={(e) => setNewHolidayName(e.target.value)}
                      placeholder="Contoh: Hari Raya Idul Fitri / Libur Semester"
                      className="flex-1 px-3 py-2 text-xs text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={handleAddHolidayEntry}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </div>

                {/* Holiday list */}
                {holidayEntries.length === 0 ? (
                  <div className="py-5 px-4 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-400">
                    Belum ada tanggal libur khusus yang ditambahkan.
                  </div>
                ) : (
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                    {holidayEntries.map((item) => (
                      <div
                        key={item.date}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">{item.name}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {formatIndonesianShortDate(item.date)} ({item.date})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveHolidayEntry(item.date)}
                          title="Hapus tanggal libur"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition-colors shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingHolidays}
                  className="flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingHolidays ? 'Menyimpan...' : 'Simpan Pengaturan Hari Libur'}</span>
                </button>
              </div>
            </form>
          ) : activeTab === 'backup' ? (
            <div className="p-6 space-y-4">
              {/* Backup Section */}
              <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Backup Seluruh Database</h4>
                    <p className="text-xs text-slate-600 mt-1">
                      Unduh file cadangan (<span className="font-mono">.json</span>) berisi data siswa, sampel wajah AI, akun login siswa, riwayat absensi, dan pengaturan sekolah.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  disabled={isBackingUp}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{isBackingUp ? 'Menyiapkan Backup...' : 'Unduh File Backup (.json)'}</span>
                </button>
              </div>

              {/* Restore Section */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Restore Database dari File Backup</h4>
                  <p className="text-xs text-slate-600 mt-1">
                    Unggah file <span className="font-mono">.json</span> hasil backup untuk memulihkan seluruh data aplikasi.
                  </p>
                </div>

                <label className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors cursor-pointer">
                  <Upload className="w-4 h-4 text-emerald-700" />
                  <span>{restoreFileName ? `File dipilih: ${restoreFileName}` : 'Pilih File Backup (.json)'}</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleSelectRestoreFile}
                    className="hidden"
                  />
                </label>

                {parsedBackup && (
                  <div className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-emerald-700 inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        File Backup Siap Dipulihkan
                      </span>
                      {parsedBackup.exported_at && (
                        <span className="text-[11px] text-slate-500 font-mono">
                          {new Date(parsedBackup.exported_at).toLocaleString('id-ID')}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          {parsedBackup.data.students.length}
                        </p>
                        <p className="text-[11px] text-slate-500">Siswa</p>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          {parsedBackup.data.face_data.length}
                        </p>
                        <p className="text-[11px] text-slate-500">Wajah AI</p>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          {parsedBackup.data.student_accounts.length}
                        </p>
                        <p className="text-[11px] text-slate-500">Akun</p>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                        <p className="text-base font-bold text-slate-900 tabular-nums">
                          {parsedBackup.data.attendances.length}
                        </p>
                        <p className="text-[11px] text-slate-500">Absensi</p>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Proses restore akan mengganti data siswa, wajah, akun siswa, dan riwayat absensi yang ada saat ini.
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={handleConfirmRestore}
                      disabled={isRestoring}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>{isRestoring ? 'Memulihkan Database...' : 'Restore Data Sekarang'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="p-6 space-y-4">
              {/* Project Info Card */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-900">Konfigurasi Proyek Supabase</h4>
                  <button
                    type="button"
                    onClick={() => loadSupabaseStatus(true)}
                    disabled={checkingSupabase}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingSupabase ? 'animate-spin' : ''}`} />
                    <span>{checkingSupabase ? 'Memeriksa...' : 'Cek Koneksi'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-1.5 text-xs pt-1">
                  <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-200/70">
                    <span className="text-slate-500">Nama Proyek</span>
                    <span className="font-semibold text-slate-800 text-right">
                      {supabaseStatus?.projectName || "finza-code's Project Presensi Pintar AI"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1 border-b border-slate-200/70">
                    <span className="text-slate-500">Project ID</span>
                    <span className="font-mono text-slate-800">
                      {supabaseStatus?.projectId || 'xahkdfqayqzzmtrabouw'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1">
                    <span className="text-slate-500">Endpoint URL</span>
                    <span className="font-mono text-slate-700 text-[11px] truncate max-w-[260px]">
                      {supabaseStatus?.supabaseUrl || 'https://xahkdfqayqzzmtrabouw.supabase.co'}
                    </span>
                  </div>
                </div>
              </div>

              {checkingSupabase && !supabaseStatus ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Memeriksa ketersediaan tabel di proyek Supabase...
                </div>
              ) : supabaseStatus?.tablesReady ? (
                <div className="space-y-3">
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Database Supabase Aktif</span>
                    </div>
                    <p className="text-xs text-emerald-900/90 leading-relaxed">
                      Seluruh data siswa, sampel wajah AI, akun login siswa, riwayat absensi, dan pengaturan sekolah kini tersimpan langsung di PostgreSQL Supabase Anda.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Migrasi Data Lokal
                    </h4>
                    <p className="text-xs text-slate-600">
                      Jika Anda sebelumnya sempat mengisi data saat tabel Supabase belum dibuat, Anda dapat menyalin data lokal tersebut ke Supabase sekarang.
                    </p>
                    <button
                      type="button"
                      onClick={handleSyncToSupabase}
                      disabled={syncingSupabase}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      <span>
                        {syncingSupabase
                          ? 'Menyinkronkan ke Supabase...'
                          : 'Sinkronkan Data Lokal ke Supabase'}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="text-sm font-bold text-amber-950">
                        Satu Langkah Lagi: Buat Tabel di Supabase
                      </h4>
                      <p className="text-xs text-amber-900 leading-relaxed">
                        {supabaseStatus?.connected
                          ? 'Koneksi ke Supabase berhasil, namun tabel database belum dibuat di proyek Anda.'
                          : supabaseStatus?.errorMessage ||
                            'Tabel database di Supabase belum tersedia.'}
                      </p>
                      {supabaseStatus?.missingTables && supabaseStatus.missingTables.length > 0 && (
                        <p className="text-[11px] text-amber-800">
                          Tabel yang perlu dibuat:{' '}
                          <span className="font-mono font-semibold">
                            {supabaseStatus.missingTables.join(', ')}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>

                  <ol className="text-xs text-amber-950 space-y-1.5 list-decimal list-inside bg-white/80 p-3 rounded-lg border border-amber-200/80">
                    <li>
                      Buka <b>Supabase Dashboard</b> &rarr; menu <b>SQL Editor</b> &rarr;{' '}
                      <b>New Query</b>.
                    </li>
                    <li>
                      Klik tombol <b>Salin Script SQL</b> di bawah, tempelkan ke editor, lalu klik{' '}
                      <b>Run</b>.
                    </li>
                    <li>
                      Klik <b>Cek Koneksi</b> di atas agar aplikasi otomatis beralih ke Supabase.
                    </li>
                  </ol>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySql}
                      disabled={!schemaSql}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {copiedSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedSql ? 'Script SQL Disalin!' : 'Salin Script SQL'}</span>
                    </button>
                    {schemaSql && (
                      <button
                        type="button"
                        onClick={() => setShowSqlPreview((prev) => !prev)}
                        className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-900 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        {showSqlPreview ? 'Sembunyikan SQL' : 'Lihat Script'}
                      </button>
                    )}
                  </div>

                  {showSqlPreview && schemaSql && (
                    <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-48 overflow-y-auto border border-slate-700">
                      {schemaSql}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
