import React, { useState, useEffect, useCallback } from 'react';
import {
  UserCog,
  Search,
  Filter,
  KeyRound,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Trash2,
  Eye,
  EyeOff,
  Save,
  X,
  RotateCcw,
  Power,
  Users,
  ScanFace,
} from 'lucide-react';
import { StudentAccountItem, StudentAccountSummary, User } from '../types/index.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showConfirm, showError, showSuccess } from '../utils/sweetalert.ts';

interface AkunSiswaPageProps {
  initialSearch?: string;
  onOpenDataSiswa?: (searchNis?: string) => void;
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

export const AkunSiswaPage: React.FC<AkunSiswaPageProps> = ({
  initialSearch,
  onOpenDataSiswa,
  user,
}) => {
  const scopedClass = user?.role === 'walikelas' ? (user.assigned_class || '') : '';
  const [accounts, setAccounts] = useState<StudentAccountItem[]>([]);
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);
  const [summary, setSummary] = useState<StudentAccountSummary>({
    total_students: 0,
    with_account: 0,
    active_accounts: 0,
    inactive_accounts: 0,
    without_account: 0,
  });
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState(initialSearch || '');
  const [selectedClass, setSelectedClass] = useState(scopedClass || 'Semua Kelas');
  const [statusFilter, setStatusFilter] = useState<'Semua' | 'Aktif' | 'Nonaktif' | 'Belum Ada Akun'>('Semua');

  // Modal: Buat Akun untuk Siswa Terdaftar
  const [createForStudent, setCreateForStudent] = useState<StudentAccountItem | null>(null);
  const [existingAccForm, setExistingAccForm] = useState({
    username: '',
    password: '',
    is_active: true,
  });
  const [showExistingPassword, setShowExistingPassword] = useState(false);
  const [submittingExisting, setSubmittingExisting] = useState(false);

  // Modal: Edit / Reset Akun Siswa
  const [editingAccount, setEditingAccount] = useState<StudentAccountItem | null>(null);
  const [editAccForm, setEditAccForm] = useState({
    username: '',
    password: '',
    is_active: true,
  });
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [submittingEdit, setSubmittingEdit] = useState(false);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.append('q', searchQuery.trim());
      const effectiveClass = scopedClass || selectedClass;
      if (effectiveClass && effectiveClass !== 'Semua Kelas') {
        params.append('class_name', effectiveClass);
      }
      if (statusFilter !== 'Semua') params.append('status', statusFilter);

      const res = await staffFetch(`/api/student-accounts?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        setAccounts(data.accounts || []);
        if (data.summary) setSummary(data.summary);
        if (Array.isArray(data.classes)) setAvailableClasses(data.classes);
      }
    } catch (err) {
      console.error('Failed to load student accounts:', err);
    } finally {
      setLoading(false);
    }
  }, [searchQuery, selectedClass, statusFilter, scopedClass]);

  useEffect(() => {
    if (initialSearch !== undefined) {
      setSearchQuery(initialSearch);
      setSelectedClass(scopedClass || 'Semua Kelas');
      setStatusFilter('Semua');
    }
  }, [initialSearch, scopedClass]);

  useEffect(() => {
    if (scopedClass) {
      setSelectedClass(scopedClass);
    }
  }, [scopedClass]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  const classOptions = scopedClass ? [scopedClass] : ['Semua Kelas', ...availableClasses];

  const openCreateForExisting = (item: StudentAccountItem) => {
    setCreateForStudent(item);
    setExistingAccForm({
      username: item.nis,
      password: DEFAULT_STUDENT_PASSWORD,
      is_active: true,
    });
    setShowExistingPassword(false);
  };

  const handleCreateForExistingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForStudent) return;

    if (!existingAccForm.username.trim() || !existingAccForm.password.trim()) {
      showError('Validasi Gagal', 'Username login dan Password wajib diisi.');
      return;
    }
    if (existingAccForm.password.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password minimal 4 karakter.');
      return;
    }

    setSubmittingExisting(true);
    try {
      const res = await staffFetch('/api/student-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'existing_student',
          student_id: createForStudent.student_id,
          username: existingAccForm.username.trim(),
          password: existingAccForm.password.trim(),
          is_active: existingAccForm.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Membuat Akun', data.message || 'Tidak dapat membuat akun siswa.');
        return;
      }

      setCreateForStudent(null);
      await showSuccess('Akun Login Dibuat', data.message);
      fetchAccounts();
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server.');
    } finally {
      setSubmittingExisting(false);
    }
  };

  const openEditAccountModal = (item: StudentAccountItem) => {
    setEditingAccount(item);
    setEditAccForm({
      username: item.username || item.nis,
      password: '',
      is_active: item.is_active === 1,
    });
    setShowEditPassword(false);
  };

  const handleEditAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || !editingAccount.account_id) return;

    if (!editAccForm.username.trim()) {
      showError('Validasi Gagal', 'Username tidak boleh kosong.');
      return;
    }
    if (editAccForm.password.trim() && editAccForm.password.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password baru minimal 4 karakter.');
      return;
    }

    setSubmittingEdit(true);
    try {
      const res = await staffFetch(`/api/student-accounts/${editingAccount.account_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: editAccForm.username.trim(),
          password: editAccForm.password.trim() || undefined,
          is_active: editAccForm.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Memperbarui', data.message || 'Tidak dapat memperbarui akun.');
        return;
      }

      setEditingAccount(null);
      await showSuccess('Akun Diperbarui', data.message);
      fetchAccounts();
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server.');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleToggleActive = async (item: StudentAccountItem) => {
    if (!item.account_id) return;
    const nextActive = item.is_active !== 1;
    try {
      const res = await staffFetch(`/api/student-accounts/${item.account_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await showSuccess(
          nextActive ? 'Akun Diaktifkan' : 'Akun Dinonaktifkan',
          `Akun login ${item.name} kini ${nextActive ? 'aktif' : 'nonaktif'}.`
        );
        fetchAccounts();
      } else {
        showError('Gagal Mengubah Status', data.message || 'Terjadi kesalahan.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server.');
    }
  };

  const handleDeleteAccount = async (item: StudentAccountItem) => {
    if (!item.account_id) return;
    const confirmed = await showConfirm(
      'Cabut Akun Login Siswa?',
      `Hapus akun login "${item.username}" milik ${item.name}? Siswa tidak akan bisa login lagi, namun biodata dan riwayat absensinya tetap tersimpan.`,
      'Ya, Hapus Akun',
      'Batal'
    );
    if (!confirmed) return;

    try {
      const res = await staffFetch(`/api/student-accounts/${item.account_id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await showSuccess('Akun Dihapus', data.message);
        fetchAccounts();
      } else {
        showError('Gagal Menghapus', data.message || 'Tidak dapat menghapus akun.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <UserCog className="w-5 h-5 text-emerald-700" />
            <span>Manajemen Akun Login Siswa</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {scopedClass
              ? `Kelola akun login, reset password, dan status aktivasi akun siswa khusus Kelas ${scopedClass}.`
              : 'Kelola akun login, reset password, dan status aktivasi akun siswa yang terdaftar. Siswa belum dapat login sebelum akunnya dibuat.'}
          </p>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Total Siswa</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {summary.total_students}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {scopedClass ? `Terdaftar di Kelas ${scopedClass}` : 'Terdaftar di sekolah'}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Akun Aktif</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1.5">
            {summary.active_accounts}
          </p>
          <p className="text-xs text-slate-400 mt-1">Dapat login ke portal siswa</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Akun Nonaktif</p>
          <p className="text-2xl font-bold text-rose-700 font-mono tabular-nums mt-1.5">
            {summary.inactive_accounts}
          </p>
          <p className="text-xs text-slate-400 mt-1">Akses login ditangguhkan</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Belum Punya Akun</p>
          <p className="text-2xl font-bold text-amber-700 font-mono tabular-nums mt-1.5">
            {summary.without_account}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            {scopedClass ? 'Menunggu dibuatkan akun' : 'Menunggu dibuatkan Admin'}
          </p>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, NIS, atau username..."
              className="w-full pl-10 pr-4 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              value={scopedClass || selectedClass}
              disabled={Boolean(scopedClass)}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="px-3 py-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 disabled:opacity-80 disabled:cursor-not-allowed"
            >
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
            {(['Semua', 'Aktif', 'Nonaktif', 'Belum Ada Akun'] as const).map((statusOption) => (
              <button
                key={statusOption}
                type="button"
                onClick={() => setStatusFilter(statusOption)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === statusOption
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {statusOption}
              </button>
            ))}
          </div>

          {(searchQuery || (!scopedClass && selectedClass !== 'Semua Kelas') || statusFilter !== 'Semua') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedClass(scopedClass || 'Semua Kelas');
                setStatusFilter('Semua');
              }}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Student Accounts Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 w-12 text-center">No</th>
                <th className="py-3 px-4">Siswa</th>
                <th className="py-3 px-4">NIS</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4">Username Login</th>
                <th className="py-3 px-4">Status Akun</th>
                <th className="py-3 px-4">Data Wajah</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    Memuat daftar akun siswa...
                  </td>
                </tr>
              ) : accounts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    Tidak ada data siswa atau akun yang sesuai filter. Tambahkan data siswa terlebih dahulu melalui menu Data Siswa.
                  </td>
                </tr>
              ) : (
                accounts.map((item, idx) => {
                  const hasAccount = item.account_id !== null;
                  const isActive = item.is_active === 1;

                  return (
                    <tr key={item.student_id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <StudentAvatar src={item.photo_url} name={item.name} />
                          <div>
                            <p className="font-semibold text-slate-900 text-sm leading-tight">
                              {item.name}
                            </p>
                            <span className="text-[11px] text-slate-500">
                              {item.gender === 'L' ? 'Laki-laki' : 'Perempuan'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {item.nis}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {item.class_name}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-800 whitespace-nowrap">
                        {hasAccount ? item.username : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {!hasAccount ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Belum Ada Akun</span>
                          </span>
                        ) : isActive ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Aktif</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700">
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Nonaktif</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {item.face_samples_count > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Terdaftar</span>
                          </span>
                        ) : onOpenDataSiswa ? (
                          <button
                            type="button"
                            onClick={() => onOpenDataSiswa(item.nis)}
                            className="inline-flex items-center gap-1.5 font-semibold text-amber-700 hover:text-amber-900 cursor-pointer"
                            title="Buka Data Siswa untuk merekam sampel wajah"
                          >
                            <ScanFace className="w-3.5 h-3.5" />
                            <span>Rekam Wajah</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Belum Ada</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {onOpenDataSiswa && (
                            <button
                              type="button"
                              onClick={() => onOpenDataSiswa(item.nis)}
                              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-emerald-700 transition-colors cursor-pointer"
                              title="Buka di Data Siswa (Biodata & Rekam Wajah)"
                            >
                              <Users className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {!hasAccount ? (
                            <button
                              type="button"
                              onClick={() => openCreateForExisting(item)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Buat Akun</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditAccountModal(item)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                title="Edit username atau reset password"
                              >
                                <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Edit / Reset</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleActive(item)}
                                className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  isActive
                                    ? 'border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800'
                                    : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                                }`}
                                title={isActive ? 'Nonaktifkan akun' : 'Aktifkan akun'}
                              >
                                <Power className="w-3.5 h-3.5" />
                                <span>{isActive ? 'Nonaktifkan' : 'Aktifkan'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteAccount(item)}
                                className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-slate-500 hover:text-rose-700 transition-colors cursor-pointer"
                                title="Hapus akun login siswa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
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

      {/* MODAL 1: Buat Akun untuk Siswa Terdaftar */}
      {createForStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Buat Akun Login Siswa</h3>
              </div>
              <button
                type="button"
                onClick={() => setCreateForStudent(null)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateForExistingSubmit} className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                <StudentAvatar src={createForStudent.photo_url} name={createForStudent.name} />
                <div>
                  <p className="text-sm font-bold text-slate-900">{createForStudent.name}</p>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{createForStudent.nis}</span> · {createForStudent.class_name}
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
                  value={existingAccForm.username}
                  onChange={(e) => setExistingAccForm({ ...existingAccForm, username: e.target.value })}
                  placeholder="Contoh: 202601001"
                  className="w-full px-3.5 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Akun *
                </label>
                <div className="relative">
                  <input
                    type={showExistingPassword ? 'text' : 'password'}
                    required
                    value={existingAccForm.password}
                    onChange={(e) => setExistingAccForm({ ...existingAccForm, password: e.target.value })}
                    placeholder="Minimal 4 karakter"
                    className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowExistingPassword(!showExistingPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showExistingPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Terisi otomatis password default <span className="font-mono font-semibold text-slate-700">{DEFAULT_STUDENT_PASSWORD}</span> (dapat diubah Admin).
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={existingAccForm.is_active}
                  onChange={(e) => setExistingAccForm({ ...existingAccForm, is_active: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span>Akun langsung aktif untuk login siswa</span>
              </label>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateForStudent(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingExisting}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{submittingExisting ? 'Membuat...' : 'Buat Akun Login'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Edit / Reset Password Akun Siswa */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Edit / Reset Akun Siswa</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditAccountSubmit} className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3">
                <StudentAvatar src={editingAccount.photo_url} name={editingAccount.name} />
                <div>
                  <p className="text-sm font-bold text-slate-900">{editingAccount.name}</p>
                  <p className="text-xs text-slate-500">
                    <span className="font-mono">{editingAccount.nis}</span> · {editingAccount.class_name}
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
                  value={editAccForm.username}
                  onChange={(e) => setEditAccForm({ ...editAccForm, username: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Baru (Opsional)
                </label>
                <div className="relative">
                  <input
                    type={showEditPassword ? 'text' : 'password'}
                    value={editAccForm.password}
                    onChange={(e) => setEditAccForm({ ...editAccForm, password: e.target.value })}
                    placeholder="Kosongkan jika tidak ingin mengganti password"
                    className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword(!showEditPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showEditPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editAccForm.is_active}
                  onChange={(e) => setEditAccForm({ ...editAccForm, is_active: e.target.checked })}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span>Akun login dalam status aktif</span>
              </label>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingAccount(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingEdit}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{submittingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
