import React, { useState, useEffect } from 'react';
import {
  CalendarCheck,
  Search,
  Filter,
  FileSpreadsheet,
  FileText,
  Calendar,
  RotateCcw,
  CheckCircle2,
  ClockAlert,
  AlertTriangle,
  UserX,
  Trash2,
  X,
  HeartPulse,
  CalendarOff,
} from 'lucide-react';
import { AttendanceRecord, SystemSettings, User } from '../types/index.ts';
import { exportToExcel, exportToPDF } from '../utils/exportReports.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showSuccess, showError, showTypedDeleteConfirm } from '../utils/sweetalert.ts';
import { getWIBDateString } from '../utils/timezone.ts';
import { getHolidayInfoForDate, formatIndonesianShortDate } from '../utils/holidays.ts';

interface RekapAbsensiPageProps {
  settings: SystemSettings;
  user?: User | null;
}

export const RekapAbsensiPage: React.FC<RekapAbsensiPageProps> = ({ settings, user }) => {
  const scopedClass = user?.role === 'walikelas' ? (user.assigned_class || '') : '';
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [filterMode, setFilterMode] = useState<'single' | 'range'>('single');
  const [singleDate, setSingleDate] = useState<string>(getWIBDateString());
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedClass, setSelectedClass] = useState<string>(scopedClass || 'Semua Kelas');
  const [selectedStatus, setSelectedStatus] = useState<string>('Semua Status');

  // Total student count for computing "Total Tidak Hadir"
  const [totalStudentsCount, setTotalStudentsCount] = useState<number>(0);
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);

  // Selection & Bulk delete modal state
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
  const [bulkDeleteMode, setBulkDeleteMode] = useState<'selected' | 'filtered' | 'all'>('filtered');
  const [bulkConfirmText, setBulkConfirmText] = useState('');
  const [isDeletingBulk, setIsDeletingBulk] = useState(false);

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();

      if (filterMode === 'single' && singleDate) {
        params.append('date', singleDate);
      } else if (filterMode === 'range') {
        if (startDate) params.append('startDate', startDate);
        if (endDate) params.append('endDate', endDate);
      }

      const effectiveClass = scopedClass || selectedClass;
      if (effectiveClass && effectiveClass !== 'Semua Kelas') {
        params.append('class_name', effectiveClass);
      }

      if (selectedStatus && selectedStatus !== 'Semua Status') {
        params.append('status', selectedStatus);
      }

      if (searchQuery) {
        params.append('q', searchQuery);
      }

      const res = await staffFetch(`/api/attendance?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setRecords(data.attendances || []);
        setSelectedIds([]);
      }

      // Also get total student count
      const studRes = await staffFetch('/api/students');
      const studData = await studRes.json();
      if (studData.success && Array.isArray(studData.students)) {
        if (Array.isArray(studData.classes)) {
          setAvailableClasses(studData.classes);
        }
        if (effectiveClass && effectiveClass !== 'Semua Kelas') {
          setTotalStudentsCount(
            studData.students.filter((s: { class_name: string }) => s.class_name === effectiveClass).length
          );
        } else {
          setTotalStudentsCount(studData.students.length);
        }
      }
    } catch (err) {
      console.error('Failed to load attendance records:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (scopedClass) {
      setSelectedClass(scopedClass);
    }
  }, [scopedClass]);

  useEffect(() => {
    fetchRecords();
  }, [filterMode, singleDate, startDate, endDate, selectedClass, selectedStatus, searchQuery, scopedClass]);

  // Reset filters
  const handleResetFilters = () => {
    setFilterMode('single');
    setSingleDate(getWIBDateString());
    setStartDate('');
    setEndDate('');
    setSearchQuery('');
    setSelectedClass(scopedClass || 'Semua Kelas');
    setSelectedStatus('Semua Status');
  };

  // Summary counts
  const totalHadir = records.filter((r) => r.status === 'Hadir').length;
  const totalTerlambat = records.filter((r) => r.status === 'Terlambat').length;
  const totalIzin = records.filter((r) => r.status === 'Izin').length;
  const totalSakit = records.filter((r) => r.status === 'Sakit').length;
  const totalRecorded = totalHadir + totalTerlambat + totalIzin + totalSakit;
  const totalTidakHadir = Math.max(0, totalStudentsCount - totalRecorded);

  // Export Excel
  const handleExportExcel = () => {
    if (records.length === 0) {
      showError('Data Kosong', 'Tidak ada riwayat absensi pada filter saat ini untuk diekspor.');
      return;
    }
    const dateDesc = filterMode === 'single' ? singleDate : `${startDate} s/d ${endDate}`;
    exportToExcel(records, {
      academicYear: settings.academic_year,
      filterDate: dateDesc,
      filterClass: selectedClass,
      totalHadir,
      totalTerlambat,
      totalIzin,
      totalSakit,
    });
    showSuccess('Ekspor Excel Berhasil', 'Berkas rekap presensi (.xlsx) berhasil diunduh.');
  };

  // Export PDF
  const handleExportPDF = () => {
    if (records.length === 0) {
      showError('Data Kosong', 'Tidak ada riwayat absensi pada filter saat ini untuk diekspor.');
      return;
    }
    const dateDesc = filterMode === 'single' ? singleDate : `${startDate} s/d ${endDate}`;
    exportToPDF(records, {
      academicYear: settings.academic_year,
      filterDate: dateDesc,
      filterClass: selectedClass,
      totalHadir,
      totalTerlambat,
      totalIzin,
      totalSakit,
    });
    showSuccess('Ekspor PDF Berhasil', 'Berkas laporan resmi (.pdf) siap dicetak.');
  };

  // Delete single attendance record with typed validation "hapus data"
  const handleDeleteSingleRecord = async (record: AttendanceRecord) => {
    const confirmedPhrase = await showTypedDeleteConfirm({
      title: 'Hapus Data Absensi?',
      text: `Anda akan menghapus catatan absensi <b>${record.student_name}</b> (${record.date} pukul ${record.time}, status: ${record.status}).`,
      expectedText: 'hapus data',
      confirmButtonText: 'Hapus Catatan',
    });

    if (!confirmedPhrase) return;

    try {
      const res = await staffFetch(`/api/attendance/${record.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: confirmedPhrase }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await showSuccess('Berhasil Dihapus', data.message);
        fetchRecords();
      } else {
        showError('Gagal Menghapus', data.message || 'Tidak dapat menghapus data absensi.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat terhubung ke server.');
    }
  };

  // Delete selected, filtered, or all attendance records with typed validation "hapus data"
  const handleBulkDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bulkDeleteMode === 'selected' && selectedIds.length === 0) {
      showError('Belum Ada Data Dipilih', 'Centang minimal 1 baris data absensi terlebih dahulu.');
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
        payload.ids = selectedIds;
      } else if (bulkDeleteMode === 'filtered') {
        if (filterMode === 'single' && singleDate) {
          payload.date = singleDate;
        } else if (filterMode === 'range') {
          if (startDate) payload.startDate = startDate;
          if (endDate) payload.endDate = endDate;
        }
        const effectiveClass = scopedClass || selectedClass;
        if (effectiveClass && effectiveClass !== 'Semua Kelas') {
          payload.class_name = effectiveClass;
        }
        if (selectedStatus && selectedStatus !== 'Semua Status') {
          payload.status = selectedStatus;
        }
        if (searchQuery) {
          payload.q = searchQuery;
        }
      }

      const res = await staffFetch('/api/attendance', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setIsBulkDeleteModalOpen(false);
        setBulkConfirmText('');
        setSelectedIds([]);
        await showSuccess('Data Absensi Dihapus', data.message);
        fetchRecords();
      } else {
        showError('Gagal Menghapus', data.message || 'Tidak dapat menghapus data absensi.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat terhubung ke server.');
    } finally {
      setIsDeletingBulk(false);
    }
  };

  const classOptions = scopedClass ? [scopedClass] : ['Semua Kelas', ...availableClasses];
  const statusOptions = ['Semua Status', 'Hadir', 'Terlambat', 'Izin', 'Sakit'];
  const selectedHolidayInfo =
    filterMode === 'single' && singleDate
      ? getHolidayInfoForDate(singleDate, settings)
      : null;

  return (
    <div className="space-y-6">
      {/* Top Header & Export Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-emerald-700" />
            Rekapitulasi Riwayat Absensi
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Laporan lengkap presensi kehadiran siswa dengan filter fleksibel, ekspor resmi, dan pengelolaan data absensi.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Ekspor Excel (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <FileText className="w-4 h-4 text-rose-600" />
            <span>Ekspor PDF (.pdf)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBulkDeleteMode(
                selectedIds.length > 0
                  ? 'selected'
                  : scopedClass || records.length > 0
                  ? 'filtered'
                  : 'all'
              );
              setBulkConfirmText('');
              setIsBulkDeleteModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>
              {selectedIds.length > 0 ? `Hapus Data (${selectedIds.length} dipilih)` : 'Hapus Data'}
            </span>
          </button>
        </div>
      </div>

      {selectedHolidayInfo?.isHoliday && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
            <CalendarOff className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-amber-950">
              Tanggal Terpilih Merupakan Hari Libur: {selectedHolidayInfo.name}
            </h3>
            <p className="text-xs text-amber-900 mt-0.5">
              {formatIndonesianShortDate(singleDate)} ({singleDate}) ·{' '}
              {selectedHolidayInfo.blockAttendance
                ? 'Absensi dikunci pada tanggal ini sesuai pengaturan hari libur.'
                : 'Ditandai sebagai hari libur di pengaturan sistem.'}
            </p>
          </div>
        </div>
      )}

      {/* Summary KPI Cards (5 Cards: Hadir, Terlambat, Izin, Sakit, Tidak Hadir) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Total Hadir */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Hadir</span>
            <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums leading-tight mt-0.5">
              {totalHadir}
            </p>
            <span className="text-[11px] text-slate-400">Tepat Waktu</span>
          </div>
        </div>

        {/* Total Terlambat */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <ClockAlert className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Terlambat</span>
            <p className="text-2xl font-extrabold text-amber-700 font-mono tabular-nums leading-tight mt-0.5">
              {totalTerlambat}
            </p>
            <span className="text-[11px] text-slate-400">Lewat batas jam</span>
          </div>
        </div>

        {/* Total Izin */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Izin</span>
            <p className="text-2xl font-extrabold text-blue-700 font-mono tabular-nums leading-tight mt-0.5">
              {totalIzin}
            </p>
            <span className="text-[11px] text-slate-400">Surat / Dispensasi</span>
          </div>
        </div>

        {/* Total Sakit */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
            <HeartPulse className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Sakit</span>
            <p className="text-2xl font-extrabold text-violet-700 font-mono tabular-nums leading-tight mt-0.5">
              {totalSakit}
            </p>
            <span className="text-[11px] text-slate-400">Keterangan sakit</span>
          </div>
        </div>

        {/* Total Tidak Hadir */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center gap-3.5 col-span-2 lg:col-span-1">
          <div className="w-11 h-11 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
            <UserX className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Tidak Hadir</span>
            <p className="text-2xl font-extrabold text-rose-700 font-mono tabular-nums leading-tight mt-0.5">
              {filterMode === 'single' ? (selectedHolidayInfo?.isHoliday ? 0 : totalTidakHadir) : '-'}
            </p>
            <span className="text-[11px] text-slate-400">
              {filterMode === 'single'
                ? selectedHolidayInfo?.isHoliday
                  ? 'Hari Libur Sekolah'
                  : 'Belum presensi hari ini'
                : 'Berdasarkan tanggal tunggal'}
            </span>
          </div>
        </div>
      </div>

      {/* Comprehensive Filter Toolbar */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm space-y-4">
        {/* Row 1: Mode date & inputs */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider mr-1">
              Mode Tanggal:
            </span>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
              <button
                onClick={() => setFilterMode('single')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  filterMode === 'single'
                    ? 'bg-white text-emerald-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tanggal Tunggal
              </button>
              <button
                onClick={() => setFilterMode('range')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  filterMode === 'range'
                    ? 'bg-white text-emerald-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Rentang Tanggal
              </button>
            </div>
          </div>

          {filterMode === 'single' ? (
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-600" />
              <input
                type="date"
                value={singleDate}
                onChange={(e) => setSingleDate(e.target.value)}
                className="px-3.5 py-1.5 text-xs text-slate-800 font-mono bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-slate-500">Mulai:</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-3 py-1.5 text-xs text-slate-800 font-mono bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
              <span className="text-xs text-slate-500">s/d:</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-3 py-1.5 text-xs text-slate-800 font-mono bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Row 2: Search, Class, Status & Reset */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama atau NIS..."
              className="w-full pl-10 pr-3.5 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              value={scopedClass || selectedClass}
              disabled={Boolean(scopedClass)}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:opacity-80 disabled:cursor-not-allowed"
            >
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            >
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handleResetFilters}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-semibold transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filter</span>
          </button>
        </div>
      </div>

      {/* Main Records Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 text-slate-600 font-bold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua data absensi yang tampil"
                    checked={records.length > 0 && records.every((r) => selectedIds.includes(r.id))}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds(records.map((r) => r.id));
                      } else {
                        setSelectedIds([]);
                      }
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 cursor-pointer"
                  />
                </th>
                <th className="py-3 px-4 w-12 text-center">No</th>
                <th className="py-3 px-4">Tanggal</th>
                <th className="py-3 px-4">Jam</th>
                <th className="py-3 px-4">NIS</th>
                <th className="py-3 px-4">Nama Siswa</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4 text-center">Status Kehadiran</th>
                <th className="py-3 px-4 text-center">Metode</th>
                <th className="py-3 px-4">Keterangan</th>
                <th className="py-3 px-4 text-center w-20">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    Memuat data rekapitulasi...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    Tidak ada catatan presensi pada kriteria filter ini.
                  </td>
                </tr>
              ) : (
                records.map((r, idx) => {
                  const isLate = r.status === 'Terlambat';
                  const isIzin = r.status === 'Izin';
                  const isSakit = r.status === 'Sakit';
                  const isChecked = selectedIds.includes(r.id);

                  return (
                    <tr
                      key={r.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-rose-50/40' : 'hover:bg-slate-50/70'
                      }`}
                    >
                      <td className="py-3 px-4 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Pilih catatan ${r.student_name}`}
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds((prev) => (prev.includes(r.id) ? prev : [...prev, r.id]));
                            } else {
                              setSelectedIds((prev) => prev.filter((id) => id !== r.id));
                            }
                          }}
                          className="w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-4 text-center font-mono text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4 font-mono font-medium text-slate-700 whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {r.time}
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-700">
                        {r.nis}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-800">
                        {r.student_name}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-600">
                        {r.class_name}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            isLate
                              ? 'bg-amber-100 text-amber-800'
                              : isIzin
                              ? 'bg-blue-100 text-blue-800'
                              : isSakit
                              ? 'bg-violet-100 text-violet-800'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="text-[11px] font-medium text-slate-500">
                          {r.method === 'face' ? 'AI Wajah' : 'Manual'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-500 max-w-xs truncate">
                        {r.notes || '-'}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteSingleRecord(r)}
                          title="Hapus catatan absensi ini"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Table summary footer */}
        <div className="py-3 px-6 bg-slate-50/80 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
          <span>Menampilkan <b>{records.length}</b> data riwayat presensi</span>
          <span className="hidden sm:inline">Data tersimpan di basis data relasional sekolah</span>
        </div>
      </div>

      {/* Modal Hapus Data Absensi + Validasi Kata "hapus data" */}
      {isBulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-5 h-5 text-rose-200" />
                <h3 className="font-bold text-base">Hapus Data Absensi</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkDeleteModalOpen(false)}
                className="p-1 rounded-lg text-rose-200 hover:text-white hover:bg-rose-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleBulkDeleteSubmit} className="p-6 space-y-4">
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">
                  Pilih opsi penghapusan data absensi:
                </p>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors ${
                    selectedIds.length === 0
                      ? 'opacity-60 cursor-not-allowed bg-slate-50 border-slate-200'
                      : bulkDeleteMode === 'selected'
                      ? 'bg-rose-50/70 border-rose-300 cursor-pointer'
                      : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70 cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="bulkDeleteMode"
                    disabled={selectedIds.length === 0}
                    checked={bulkDeleteMode === 'selected'}
                    onChange={() => setBulkDeleteMode('selected')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Hapus Data Pilihan Tercentang ({selectedIds.length} catatan)
                    </span>
                    <span className="text-slate-500">
                      {selectedIds.length > 0
                        ? 'Menghapus hanya baris absensi yang Anda centang pada tabel.'
                        : 'Centang minimal 1 baris pada tabel terlebih dahulu untuk menggunakan opsi ini.'}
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
                    name="bulkDeleteMode"
                    checked={bulkDeleteMode === 'filtered'}
                    onChange={() => setBulkDeleteMode('filtered')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Hapus Data Sesuai Filter Saat Ini ({records.length} catatan)
                    </span>
                    <span className="text-slate-500">
                      Hanya menghapus catatan absensi yang sedang tampil sesuai filter tanggal, kelas, dan status.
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
                      name="bulkDeleteMode"
                      checked={bulkDeleteMode === 'all'}
                      onChange={() => setBulkDeleteMode('all')}
                      className="mt-0.5 text-rose-600 focus:ring-rose-500"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-rose-800 block">
                        Hapus Seluruh Data Absensi di Database
                      </span>
                      <span className="text-slate-500">
                        Mengosongkan seluruh riwayat presensi dari semua tanggal &amp; kelas (biodata siswa tetap aman).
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
                    (bulkDeleteMode === 'selected' && selectedIds.length === 0) ||
                    (bulkDeleteMode === 'filtered' && records.length === 0)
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
