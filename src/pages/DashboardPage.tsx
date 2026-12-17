import React, { useEffect, useState } from 'react';
import {
  Users,
  UserCheck,
  UserX,
  ClockAlert,
  Percent,
  ScanFace,
  ArrowUpRight,
  TrendingUp,
  RefreshCw,
  CalendarOff,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid
} from 'recharts';
import { DashboardStats, AttendanceRecord, AttendanceTrendDay, User } from '../types/index.ts';
import { formatIndonesianShortDate } from '../utils/holidays.ts';
import { getWIBDateString } from '../utils/timezone.ts';
import { staffFetch } from '../utils/staffApi.ts';

interface DashboardPageProps {
  onGoToAbsensi: () => void;
  onGoToRekap: () => void;
  user?: User | null;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onGoToAbsensi,
  onGoToRekap,
  user,
}) => {
  const isWaliKelas = user?.role === 'walikelas';
  const assignedClass = user?.assigned_class || '';
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [recentLogs, setRecentLogs] = useState<AttendanceRecord[]>([]);
  const [trends, setTrends] = useState<AttendanceTrendDay[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchDashboardData = async () => {
    setLoading(true);
    try {
      const [todayRes, trendsRes] = await Promise.all([
        staffFetch('/api/attendance/stats/today'),
        staffFetch('/api/attendance/stats/trends'),
      ]);

      const todayData = await todayRes.json();
      const trendsData = await trendsRes.json();

      if (todayData.success) {
        setStats(todayData.stats);
        setRecentLogs(todayData.recentAttendances || []);
      }
      if (trendsData.success) {
        setTrends(trendsData.trends || []);
      }
    } catch (err) {
      console.error('Failed to fetch dashboard metrics:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboardData();
  }, []);

  return (
    <div className="space-y-6">
      {/* Top Banner & Quick Action */}
      <div className="p-6 rounded-2xl bg-emerald-900 text-white border border-emerald-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            {isWaliKelas
              ? `Panel Wali Kelas · Kelas ${assignedClass}`
              : 'Panel Administrator'}
          </span>
          <h2 className="text-2xl font-extrabold text-white tracking-tight mt-0.5">
            {isWaliKelas
              ? `Ringkasan Presensi Kelas ${assignedClass} Hari Ini`
              : 'Ringkasan Presensi Siswa Hari Ini'}
          </h2>
          <p className="text-sm text-emerald-200/90 mt-1 max-w-xl">
            {isWaliKelas
              ? `Pantau kehadiran siswa Kelas ${assignedClass} secara real-time melalui kamera pemindai AI Face Recognition.`
              : 'Pantau kehadiran siswa secara real-time melalui kamera pemindai AI Face Recognition.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={fetchDashboardData}
            title="Muat ulang data"
            className="p-2.5 rounded-xl bg-emerald-800/80 hover:bg-emerald-700/80 text-emerald-200 hover:text-white transition-colors"
          >
            <RefreshCw className={`w-5 h-5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={onGoToAbsensi}
            className="flex items-center gap-2.5 px-5 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-emerald-950 font-bold text-sm transition-colors cursor-pointer"
          >
            <ScanFace className="w-5 h-5" />
            <span>Buka Pemindai Wajah</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {stats?.today_holiday?.isHoliday && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
              <CalendarOff className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-amber-950">
                Hari Libur Sekolah: {stats.today_holiday.name}
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                {formatIndonesianShortDate(getWIBDateString())} ·{' '}
                {stats.today_holiday.blockAttendance
                  ? 'Pemindai wajah dan pencatatan absensi otomatis dikunci hari ini.'
                  : 'Mode hari libur informasional aktif (absensi tetap diizinkan).'}
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-lg bg-white border border-amber-200 text-[11px] font-bold text-amber-900 self-start sm:self-center shrink-0">
            {stats.today_holiday.blockAttendance ? 'Absensi Dikunci' : 'Libur Terjadwal'}
          </span>
        </div>
      )}

      {/* Metric Cards (5 core stats from database) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Total Siswa */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider">Total Siswa</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-slate-800 font-mono tabular-nums">
            {stats ? stats.total_students : '-'}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {isWaliKelas && assignedClass ? `Terdaftar di Kelas ${assignedClass}` : 'Terdaftar di sistem'}
          </p>
        </div>

        {/* Hadir Hari Ini */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">Sudah Hadir</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-100/80 text-emerald-700 flex items-center justify-center">
              <UserCheck className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-emerald-700 font-mono tabular-nums">
            {stats ? stats.present_today : '-'}
          </p>
          <p className="text-xs text-emerald-600/80 mt-1">Siswa telah presensi</p>
        </div>

        {/* Belum Hadir */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-700">Belum Hadir</span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <UserX className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-rose-600 font-mono tabular-nums">
            {stats ? stats.absent_today : '-'}
          </p>
          <p className="text-xs text-rose-600/80 mt-1">
            {stats?.today_holiday?.isHoliday
              ? 'Hari Libur Sekolah'
              : stats && (stats.permission_today > 0 || (stats.sick_today ?? 0) > 0)
              ? `Izin: ${stats.permission_today} · Sakit: ${stats.sick_today ?? 0}`
              : 'Belum melakukan absen'}
          </p>
        </div>

        {/* Terlambat */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-700">Terlambat</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <ClockAlert className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-amber-600 font-mono tabular-nums">
            {stats ? stats.late_today : '-'}
          </p>
          <p className="text-xs text-amber-600/80 mt-1">Lewat {stats?.late_cutoff_time || '07:15'}</p>
        </div>

        {/* Persentase Kehadiran */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:shadow-md transition-shadow">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-700">Kehadiran</span>
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
              <Percent className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-extrabold text-teal-700 font-mono tabular-nums">
            {stats ? `${stats.attendance_percentage}%` : '-'}
          </p>
          <p className="text-xs text-teal-600/80 mt-1">Rasio siswa hadir</p>
        </div>
      </div>

      {/* Main Grid: Chart & Recent Attendances */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Attendance Statistics Chart (7 Columns) */}
        <div className="lg:col-span-7 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600" />
                Statistik Kehadiran Siswa (7 Hari Terakhir)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Perbandingan data siswa hadir tepat waktu, terlambat, izin, dan sakit
              </p>
            </div>
          </div>

          <div className="h-72 w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trends} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="day_label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderRadius: '12px',
                    boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
                <Bar dataKey="hadir" name="Hadir Tepat Waktu" fill="#059669" radius={[4, 4, 0, 0]} />
                <Bar dataKey="terlambat" name="Terlambat" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="izin" name="Izin" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="sakit" name="Sakit" fill="#7c3aed" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent Attendance Logs Table (5 Columns) */}
        <div className="lg:col-span-5 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-800">
                  Absensi Terbaru Hari Ini
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  5 siswa terakhir yang terekam masuk
                </p>
              </div>
              <button
                onClick={onGoToRekap}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
              >
                Lihat Semua
              </button>
            </div>

            {recentLogs.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <Users className="w-10 h-10 mx-auto text-slate-300 mb-2 stroke-[1.5]" />
                <p className="text-sm font-medium">Belum ada data absensi hari ini</p>
                <p className="text-xs text-slate-400 mt-1">Buka pemindai wajah untuk memulai presensi</p>
              </div>
            ) : (
              <div className="space-y-3">
                {recentLogs.map((log) => {
                  const isLate = log.status === 'Terlambat';
                  const isIzin = log.status === 'Izin';
                  const isSakit = log.status === 'Sakit';

                  return (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100/70 border border-slate-100 transition-colors flex items-center justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={
                            log.photo_url ||
                            'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80'
                          }
                          alt={log.student_name}
                          className="w-10 h-10 rounded-full object-cover border border-slate-200"
                        />
                        <div>
                          <p className="text-sm font-bold text-slate-800 leading-tight">
                            {log.student_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {log.nis} · <span className="font-medium text-slate-700">{log.class_name}</span>
                          </p>
                        </div>
                      </div>

                      <div className="text-right">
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
                          {log.status}
                        </span>
                        <p className="text-xs font-mono tabular-nums text-slate-500 mt-1">
                          {log.time}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 text-center">
            <button
              onClick={onGoToAbsensi}
              className="w-full py-2.5 px-4 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2"
            >
              <ScanFace className="w-4 h-4 text-emerald-600" />
              <span>Buka Kamera Absensi Sekarang</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
