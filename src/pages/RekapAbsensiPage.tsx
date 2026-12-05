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
  Users
} from 'lucide-react';
import { AttendanceRecord, SystemSettings } from '../types/index.ts';
import { exportToExcel, exportToPDF } from '../utils/exportReports.ts';
import { showSuccess, showError } from '../utils/sweetalert.ts';
import { getWIBDateString } from '../utils/timezone.ts';

interface RekapAbsensiPageProps {
  settings: SystemSettings;
}

export const RekapAbsensiPage: React.FC<RekapAbsensiPageProps> = ({ settings }) => {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [filterMode, setFilterMode] = useState<'single' | 'range'>('single');
  const [singleDate, setSingleDate] = useState<string>(getWIBDateString());
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedClass, setSelectedClass] = useState<string>('Semua Kelas');
  const [selectedStatus, setSelectedStatus] = useState<string>('Semua Status');

  // Total student count for computing "Total Tidak Hadir"
  const [totalStudentsCount, setTotalStudentsCount] = useState<number>(0);
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);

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

      if (selectedClass && selectedClass !== 'Semua Kelas') {
        params.append('class_name', selectedClass);
      }

      if (selectedStatus && selectedStatus !== 'Semua Status') {
        params.append('status', selectedStatus);
      }

      if (searchQuery) {
        params.append('q', searchQuery);
      }

      const res = await fetch(`/api/attendance?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setRecords(data.attendances || []);
      }

      // Also get total student count
      const studRes = await fetch('/api/students');
      const studData = await studRes.json();
      if (studData.success && Array.isArray(studData.students)) {
        if (Array.isArray(studData.classes)) {
          setAvailableClasses(studData.classes);
        }
        if (selectedClass && selectedClass !== 'Semua Kelas') {
          setTotalStudentsCount(studData.students.filter((s: { class_name: string }) => s.class_name === selectedClass).length);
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
    fetchRecords();
  }, [filterMode, singleDate, startDate, endDate, selectedClass, selectedStatus, searchQuery]);

  // Reset filters
  const handleResetFilters = () => {
    setFilterMode('single');
    setSingleDate(getWIBDateString());
    setStartDate('');
    setEndDate('');
    setSearchQuery('');
    setSelectedClass('Semua Kelas');
    setSelectedStatus('Semua Status');
  };

  // Summary counts
  const totalHadir = records.filter((r) => r.status === 'Hadir').length;
  const totalTerlambat = records.filter((r) => r.status === 'Terlambat').length;
  const totalIzin = records.filter((r) => r.status === 'Izin').length;
  const totalRecorded = totalHadir + totalTerlambat + totalIzin;
  const totalTidakHadir = Math.max(0, totalStudentsCount - totalRecorded);

  // Export Excel
  const handleExportExcel = () => {
    if (records.length === 0) {
      showError('Data Kosong', 'Tidak ada riwayat absensi pada filter saat ini untuk diekspor.');
      return;
    }
    const dateDesc = filterMode === 'single' ? singleDate : `${startDate} s/d ${endDate}`;
    exportToExcel(records, {
      schoolName: settings.school_name,
      academicYear: settings.academic_year,
      filterDate: dateDesc,
      filterClass: selectedClass,
      totalHadir,
      totalTerlambat,
      totalIzin,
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
      schoolName: settings.school_name,
      academicYear: settings.academic_year,
      filterDate: dateDesc,
      filterClass: selectedClass,
      totalHadir,
      totalTerlambat,
      totalIzin,
    });
    showSuccess('Ekspor PDF Berhasil', 'Berkas laporan resmi (.pdf) siap dicetak.');
  };

  const classOptions = ['Semua Kelas', ...availableClasses];
  const statusOptions = ['Semua Status', 'Hadir', 'Terlambat', 'Izin'];

  return (
    <div className="space-y-6">
      {/* Top Header & Export Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm">
        <div>
          <h2 className="text-xl font-extrabold text-slate-800 tracking-tight flex items-center gap-2">
            <CalendarCheck className="w-5 h-5 text-emerald-600" />
            Rekapitulasi Riwayat Absensi
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Laporan lengkap presensi kehadiran siswa dengan filter fleksibel dan ekspor resmi.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-md shadow-emerald-700/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Ekspor Excel (.xlsx)</span>
          </button>

          <button
            onClick={handleExportPDF}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
          >
            <FileText className="w-4 h-4" />
            <span>Ekspor PDF (.pdf)</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards (4 Required Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Total Hadir */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm flex items-center gap-3.5">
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
        <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <ClockAlert className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Total Terlambat</span>
            <p className="text-2xl font-extrabold text-amber-700 font-mono tabular-nums leading-tight mt-0.5">
              {totalTerlambat}
            </p>
            <span className="text-[11px] text-slate-400">Lewat batas jam</span>
          </div>
        </div>

        {/* Total Izin */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm flex items-center gap-3.5">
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

        {/* Total Tidak Hadir */}
        <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
            <UserX className="w-6 h-6" />
          </div>
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Tidak Hadir</span>
            <p className="text-2xl font-extrabold text-rose-700 font-mono tabular-nums leading-tight mt-0.5">
              {filterMode === 'single' ? totalTidakHadir : '-'}
            </p>
            <span className="text-[11px] text-slate-400">
              {filterMode === 'single' ? 'Belum presensi hari ini' : 'Berdasarkan tanggal tunggal'}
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
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none"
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
                <th className="py-3 px-4 w-12 text-center">No</th>
                <th className="py-3 px-4">Tanggal</th>
                <th className="py-3 px-4">Jam</th>
                <th className="py-3 px-4">NIS</th>
                <th className="py-3 px-4">Nama Siswa</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4 text-center">Status Kehadiran</th>
                <th className="py-3 px-4 text-center">Metode</th>
                <th className="py-3 px-4">Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    Memuat data rekapitulasi...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    Tidak ada catatan presensi pada kriteria filter ini.
                  </td>
                </tr>
              ) : (
                records.map((r, idx) => {
                  const isLate = r.status === 'Terlambat';
                  const isIzin = r.status === 'Izin';

                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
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
    </div>
  );
};
