import React, { useState, useEffect, useCallback } from 'react';
import {
  GraduationCap,
  Search,
  KeyRound,
  CheckCircle2,
  XCircle,
  Trash2,
  Eye,
  EyeOff,
  Save,
  X,
  RotateCcw,
  Power,
  Plus,
  Edit3,
  BookOpen,
} from 'lucide-react';
import { WaliKelasAccount } from '../types/index.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showConfirm, showError, showSuccess } from '../utils/sweetalert.ts';

interface WaliKelasSummary {
  total: number;
  active: number;
  inactive: number;
  covered_classes: number;
}

interface ClassOption {
  name: string;
  student_count: number;
}

export const AkunWaliKelasPage: React.FC = () => {
  const [accounts, setAccounts] = useState<WaliKelasAccount[]>([]);
  const [classOptions, setClassOptions] = useState<ClassOption[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [summary, setSummary] = useState<WaliKelasSummary>({
    total: 0,
    active: 0,
    inactive: 0,
    covered_classes: 0,
  });
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'Semua' | 'Aktif' | 'Nonaktif'>('Semua');

  // Create Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    username: '',
    assigned_class: '',
    password: '',
    is_active: true,
  });
  const [showCreatePw, setShowCreatePw] = useState(false);
  const [submittingCreate, setSubmittingCreate] = useState(false);

  // Edit Modal
  const [editingAccount, setEditingAccount] = useState<WaliKelasAccount | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    username: '',
    assigned_class: '',
    password: '',
    is_active: true,
  });
  const [showEditPw, setShowEditPw] = useState(false);
  const [submittingEdit, setSubmittingEdit] = useState(false);

  const fetchWaliKelas = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams();
      if (searchQuery.trim()) params.append('q', searchQuery.trim());
      if (statusFilter !== 'Semua') params.append('status', statusFilter);

      const res = await staffFetch(`/api/wali-kelas?${params.toString()}`);
      const data = await res.json();
      if (res.ok && data.success) {
        setAccounts(data.accounts || []);
        if (data.summary) setSummary(data.summary);
        if (data.schema_warning) {
          setLoadError(data.schema_warning);
        }
        if (Array.isArray(data.class_options)) {
          setClassOptions(data.class_options);
        } else if (Array.isArray(data.classes)) {
          setClassOptions(
            data.classes.map((cls: string) => ({ name: cls, student_count: 0 }))
          );
        }
      } else {
        setLoadError(data.message || 'Gagal memuat daftar wali kelas.');
        // Fallback: load available classes directly from current student data
        try {
          const stRes = await staffFetch('/api/students');
          const stData = await stRes.json();
          if (stRes.ok && stData.success && Array.isArray(stData.students)) {
            const countMap = new Map<string, number>();
            for (const s of stData.students as Array<{ class_name?: string }>) {
              const cls = String(s.class_name || '').trim();
              if (cls) {
                countMap.set(cls, (countMap.get(cls) || 0) + 1);
              }
            }
            const opts = Array.from(countMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([name, student_count]) => ({ name, student_count }));
            setClassOptions(opts);
          }
        } catch {
          // Ignore fallback errors
        }
      }
    } catch (err) {
      console.error('Failed to load wali kelas accounts:', err);
      setLoadError('Tidak dapat terhubung ke server sekolah.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter]);

  useEffect(() => {
    fetchWaliKelas();
  }, [fetchWaliKelas]);

  const refreshClassOptionsFromStudents = useCallback(async () => {
    try {
      const stRes = await staffFetch('/api/students');
      const stData = await stRes.json();
      if (stRes.ok && stData.success && Array.isArray(stData.students)) {
        const countMap = new Map<string, number>();
        for (const s of stData.students as Array<{ class_name?: string }>) {
          const cls = String(s.class_name || '').trim();
          if (cls) {
            countMap.set(cls, (countMap.get(cls) || 0) + 1);
          }
        }
        const opts = Array.from(countMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, student_count]) => ({ name, student_count }));
        setClassOptions(opts);
      }
    } catch {
      // Ignore refresh error
    }
  }, []);

  const openCreateModal = () => {
    setCreateForm({
      name: '',
      username: '',
      assigned_class: '',
      password: '',
      is_active: true,
    });
    setShowCreatePw(false);
    setIsCreateOpen(true);
    refreshClassOptionsFromStudents();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !createForm.name.trim() ||
      !createForm.username.trim() ||
      !createForm.assigned_class.trim() ||
      !createForm.password.trim()
    ) {
      showError('Validasi Gagal', 'Nama, Username, Kelas, dan Password wajib diisi.');
      return;
    }
    if (createForm.password.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password akun minimal 4 karakter.');
      return;
    }

    setSubmittingCreate(true);
    try {
      const res = await staffFetch('/api/wali-kelas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: createForm.name.trim(),
          username: createForm.username.trim(),
          assigned_class: createForm.assigned_class.trim(),
          password: createForm.password.trim(),
          is_active: createForm.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Membuat Akun', data.message || 'Tidak dapat menambahkan akun wali kelas.');
        return;
      }

      setIsCreateOpen(false);
      await showSuccess('Wali Kelas Ditambahkan', data.message);
      fetchWaliKelas();
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setSubmittingCreate(false);
    }
  };

  const openEditModal = (item: WaliKelasAccount) => {
    setEditingAccount(item);
    setEditForm({
      name: item.name,
      username: item.username,
      assigned_class: item.assigned_class,
      password: '',
      is_active: item.is_active === 1,
    });
    setShowEditPw(false);
    refreshClassOptionsFromStudents();
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount) return;

    if (!editForm.name.trim() || !editForm.username.trim() || !editForm.assigned_class.trim()) {
      showError('Validasi Gagal', 'Nama, Username, dan Kelas tidak boleh kosong.');
      return;
    }
    if (editForm.password.trim() && editForm.password.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password baru minimal 4 karakter.');
      return;
    }

    setSubmittingEdit(true);
    try {
      const res = await staffFetch(`/api/wali-kelas/${editingAccount.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editForm.name.trim(),
          username: editForm.username.trim(),
          assigned_class: editForm.assigned_class.trim(),
          password: editForm.password.trim() || undefined,
          is_active: editForm.is_active,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Memperbarui', data.message || 'Tidak dapat memperbarui akun wali kelas.');
        return;
      }

      setEditingAccount(null);
      await showSuccess('Akun Diperbarui', data.message);
      fetchWaliKelas();
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handleToggleActive = async (item: WaliKelasAccount) => {
    const nextActive = item.is_active !== 1;
    try {
      const res = await staffFetch(`/api/wali-kelas/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await showSuccess(
          nextActive ? 'Akun Diaktifkan' : 'Akun Dinonaktifkan',
          `Akun wali kelas ${item.name} kini ${nextActive ? 'aktif' : 'nonaktif'}.`
        );
        fetchWaliKelas();
      } else {
        showError('Gagal Mengubah Status', data.message || 'Terjadi kesalahan.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    }
  };

  const handleDeleteAccount = async (item: WaliKelasAccount) => {
    const confirmed = await showConfirm(
      'Hapus Akun Wali Kelas?',
      `Hapus akun wali kelas "${item.name}" (@${item.username}) untuk kelas ${item.assigned_class}? Data siswa dan riwayat absensi tetap aman.`,
      'Ya, Hapus Akun',
      'Batal'
    );
    if (!confirmed) return;

    try {
      const res = await staffFetch(`/api/wali-kelas/${item.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await showSuccess('Akun Dihapus', data.message);
        fetchWaliKelas();
      } else {
        showError('Gagal Menghapus', data.message || 'Tidak dapat menghapus akun wali kelas.');
      }
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-emerald-700" />
            <span>Manajemen Akun Wali Kelas</span>
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Buat dan kelola akun login wali kelas. Setiap wali kelas otomatis hanya dapat mengelola siswa dan absensi di kelasnya masing-masing.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors shrink-0 cursor-pointer self-start sm:self-center"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah Wali Kelas</span>
        </button>
      </div>

      {loadError && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
          <p className="font-semibold">{loadError}</p>
          {loadError.includes('assigned_class') && (
            <pre className="p-2.5 rounded-xl bg-white/80 border border-amber-200 font-mono text-[11px] text-slate-800 overflow-x-auto select-all">
{`ALTER TABLE public.users ADD COLUMN IF NOT EXISTS assigned_class TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_active INTEGER NOT NULL DEFAULT 1;`}
            </pre>
          )}
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Total Wali Kelas</p>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {summary.total}
          </p>
          <p className="text-xs text-slate-400 mt-1">Akun terdaftar</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Akun Aktif</p>
          <p className="text-2xl font-bold text-emerald-700 font-mono tabular-nums mt-1.5">
            {summary.active}
          </p>
          <p className="text-xs text-slate-400 mt-1">Dapat login ke panel kelas</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Akun Nonaktif</p>
          <p className="text-2xl font-bold text-rose-700 font-mono tabular-nums mt-1.5">
            {summary.inactive}
          </p>
          <p className="text-xs text-slate-400 mt-1">Akses login ditangguhkan</p>
        </div>

        <div className="p-5 rounded-2xl bg-white border border-slate-200">
          <p className="text-xs font-semibold text-slate-500">Kelas Terkelola</p>
          <p className="text-2xl font-bold text-teal-700 font-mono tabular-nums mt-1.5">
            {summary.covered_classes}
          </p>
          <p className="text-xs text-slate-400 mt-1">Kelas dengan wali aktif</p>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama wali kelas, username, atau kelas..."
            className="w-full pl-10 pr-4 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
            {(['Semua', 'Aktif', 'Nonaktif'] as const).map((statusOption) => (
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

          {(searchQuery || statusFilter !== 'Semua') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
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

      {/* Wali Kelas Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 w-12 text-center">No</th>
                <th className="py-3 px-4">Nama Wali Kelas</th>
                <th className="py-3 px-4">Username Login</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4">Jumlah Siswa</th>
                <th className="py-3 px-4">Status Akun</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Memuat daftar akun wali kelas...
                  </td>
                </tr>
              ) : accounts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    Belum ada akun wali kelas yang sesuai filter. Klik tombol &ldquo;Tambah Wali Kelas&rdquo; untuk membuat akun baru.
                  </td>
                </tr>
              ) : (
                accounts.map((item, idx) => {
                  const isActive = item.is_active === 1;
                  const initials =
                    item.name
                      .split(' ')
                      .filter(Boolean)
                      .slice(0, 2)
                      .map((part) => part[0]?.toUpperCase() || '')
                      .join('') || 'WK';

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 text-center font-mono tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0 border border-emerald-200">
                            {initials}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 text-sm leading-tight">
                              {item.name}
                            </p>
                            <span className="text-[11px] text-slate-500">Wali Kelas</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        @{item.username}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-xs">
                          <BookOpen className="w-3.5 h-3.5" />
                          <span>{item.assigned_class}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {item.student_count ?? 0} siswa
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isActive ? (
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
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                            title="Edit profil, kelas, atau reset password"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-emerald-700" />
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
                            title="Hapus akun wali kelas"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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

      {/* Modal: Tambah Wali Kelas */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Tambah Akun Wali Kelas</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap Wali Kelas *
                </label>
                <input
                  type="text"
                  required
                  value={createForm.name}
                  onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
                  placeholder="Contoh: Ibu Siti Aminah, S.Pd"
                  className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Username Login *
                </label>
                <input
                  type="text"
                  required
                  value={createForm.username}
                  onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                  placeholder="Contoh: wali_xipa1"
                  className="w-full px-3.5 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kelas *
                </label>
                <select
                  required
                  value={createForm.assigned_class}
                  disabled={classOptions.length === 0}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, assigned_class: e.target.value })
                  }
                  className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <option value="">
                    {classOptions.length === 0
                      ? 'Belum ada data kelas siswa'
                      : '-- Pilih Kelas --'}
                  </option>
                  {classOptions.map((cls) => (
                    <option key={cls.name} value={cls.name}>
                      {cls.name} ({cls.student_count} siswa)
                    </option>
                  ))}
                </select>
                {classOptions.length === 0 ? (
                  <p className="text-[11px] text-amber-700 mt-1.5">
                    Belum ada data kelas yang ditambahkan. Tambahkan siswa terlebih dahulu di menu Data Siswa.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Pilihan kelas diambil otomatis dari data kelas siswa yang saat ini terdaftar.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Akun *
                </label>
                <div className="relative">
                  <input
                    type={showCreatePw ? 'text' : 'password'}
                    required
                    value={createForm.password}
                    onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                    placeholder="Minimal 4 karakter"
                    className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePw((v) => !v)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showCreatePw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={createForm.is_active}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, is_active: e.target.checked })
                  }
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span>Akun langsung aktif untuk login</span>
              </label>

              <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submittingCreate}
                  className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{submittingCreate ? 'Menyimpan...' : 'Simpan Wali Kelas'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit / Reset Wali Kelas */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Edit / Reset Akun Wali Kelas</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Username Login *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.username}
                  onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Kelas *
                </label>
                <select
                  required
                  value={editForm.assigned_class}
                  onChange={(e) => setEditForm({ ...editForm, assigned_class: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                >
                  <option value="">-- Pilih Kelas --</option>
                  {editingAccount.assigned_class &&
                    !classOptions.some((c) => c.name === editingAccount.assigned_class) && (
                      <option value={editingAccount.assigned_class}>
                        {editingAccount.assigned_class} (0 siswa)
                      </option>
                    )}
                  {classOptions.map((cls) => (
                    <option key={cls.name} value={cls.name}>
                      {cls.name} ({cls.student_count} siswa)
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Pilihan kelas diambil otomatis dari data kelas siswa yang saat ini terdaftar.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Baru (Opsional)
                </label>
                <div className="relative">
                  <input
                    type={showEditPw ? 'text' : 'password'}
                    value={editForm.password}
                    onChange={(e) => setEditForm({ ...editForm, password: e.target.value })}
                    placeholder="Kosongkan jika tidak ingin mengganti password"
                    className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPw((v) => !v)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showEditPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editForm.is_active}
                  onChange={(e) => setEditForm({ ...editForm, is_active: e.target.checked })}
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
