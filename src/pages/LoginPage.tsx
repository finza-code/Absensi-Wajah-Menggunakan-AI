import React, { useState, useEffect } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  User as UserIcon,
  IdCard,
  School,
  ArrowRight,
  ShieldCheck,
  GraduationCap,
} from 'lucide-react';
import { StudentSession, SystemSettings, User } from '../types/index.ts';
import { showSuccess, showError } from '../utils/sweetalert.ts';

export type LoginRole = 'admin' | 'siswa';

interface LoginPageProps {
  settings: SystemSettings;
  initialRole?: LoginRole;
  onAdminLoginSuccess: (user: User) => void;
  onStudentLoginSuccess: (session: StudentSession) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  settings,
  initialRole = 'admin',
  onAdminLoginSuccess,
  onStudentLoginSuccess,
}) => {
  const [role, setRole] = useState<LoginRole>(initialRole);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setRole(initialRole);
  }, [initialRole]);

  const handleRoleSwitch = (nextRole: LoginRole) => {
    if (nextRole === role) return;
    setRole(nextRole);
    setIdentifier('');
    setPassword('');
    setShowPassword(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanIdentifier = identifier.trim();
    if (!cleanIdentifier || !password) {
      showError(
        'Validasi Gagal',
        role === 'admin'
          ? 'Username dan Password admin wajib diisi.'
          : 'NIS dan PIN / Password siswa wajib diisi.'
      );
      return;
    }

    setLoading(true);
    try {
      if (role === 'admin') {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: cleanIdentifier, password }),
        });
        const data = await res.json();

        if (res.ok && data.success && data.user) {
          await showSuccess('Login Berhasil!', `Selamat datang, ${data.user.name}.`);
          onAdminLoginSuccess(data.user);
        } else {
          showError('Login Gagal', data.message || 'Username atau password admin tidak sesuai.');
        }
      } else {
        const res = await fetch('/api/student-auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier: cleanIdentifier, password }),
        });
        const data = await res.json();

        if (res.ok && data.success && data.token && data.student) {
          await showSuccess('Login Siswa Berhasil!', `Selamat datang, ${data.student.name}.`);
          onStudentLoginSuccess({
            token: data.token,
            student: data.student,
          });
        } else {
          showError('Login Gagal', data.message || 'Username / NIS atau Password siswa tidak sesuai.');
        }
      }
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4 relative overflow-hidden">
      {/* Subtle emerald ambient shapes */}
      <div className="absolute top-0 right-0 -mt-20 -mr-20 w-96 h-96 rounded-full bg-gradient-to-br from-emerald-200/40 to-teal-100/40 blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 left-0 -mb-20 -ml-20 w-96 h-96 rounded-full bg-gradient-to-tr from-emerald-300/30 to-green-100/40 blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-slate-200/60 border border-slate-200 overflow-hidden relative z-10">
        {/* Brand Header */}
        <div className="bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-900 p-8 text-center text-white">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-tr from-emerald-400 to-teal-300 flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <School className="w-8 h-8 text-emerald-950" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            Presensi Pintar
          </h1>
          <p className="text-xs text-emerald-200/85 mt-1">
            {settings.school_name || 'Sistem Absensi Siswa AI Face Recognition'}
          </p>
        </div>

        {/* Unified Login Form */}
        <form onSubmit={handleSubmit} className="p-7 sm:p-8 space-y-5">
          {/* Segmented Role Switcher: Administrator vs Siswa */}
          <div>
            <p className="text-xs font-semibold text-slate-600 mb-2">Pilih Jenis Akun</p>
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => handleRoleSwitch('admin')}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  role === 'admin'
                    ? 'bg-white text-emerald-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Administrator</span>
              </button>
              <button
                type="button"
                onClick={() => handleRoleSwitch('siswa')}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  role === 'siswa'
                    ? 'bg-white text-emerald-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GraduationCap className="w-4 h-4" />
                <span>Siswa</span>
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="unified-login-identifier"
              className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
            >
              {role === 'admin' ? 'Username Admin' : 'Username / NIS Siswa'}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                {role === 'admin' ? (
                  <UserIcon className="w-5 h-5" />
                ) : (
                  <IdCard className="w-5 h-5" />
                )}
              </div>
              <input
                id="unified-login-identifier"
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={
                  role === 'admin' ? 'Masukkan username admin' : 'Masukkan username atau NIS siswa'
                }
                className={`w-full pl-11 pr-4 py-3 text-sm text-slate-800 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all ${
                  role === 'siswa' ? 'font-mono' : ''
                }`}
                autoComplete="username"
                required
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="unified-login-password"
              className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
            >
              {role === 'admin' ? 'Password Admin' : 'Password Akun Siswa'}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-5 h-5" />
              </div>
              <input
                id="unified-login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  role === 'admin'
                    ? 'Masukkan password admin'
                    : 'Masukkan password akun siswa'
                }
                className="w-full pl-11 pr-11 py-3 text-sm text-slate-800 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
                title={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              >
                {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* Default Credentials Hint Card */}
          {role === 'admin' ? (
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/60 text-xs text-emerald-900 leading-relaxed">
              <span className="font-bold">Akun Admin Default:</span> Username:{' '}
              <code className="font-mono bg-emerald-100/80 px-1 py-0.5 rounded text-emerald-800">
                admin
              </code>{' '}
              · Password:{' '}
              <code className="font-mono bg-emerald-100/80 px-1 py-0.5 rounded text-emerald-800">
                admin123
              </code>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
              Gunakan <span className="font-semibold">Username / NIS</span> dan <span className="font-semibold">Password</span> yang dibuat oleh Admin Sekolah pada menu Akun Siswa.
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 px-4 bg-gradient-to-r from-emerald-600 via-emerald-700 to-teal-700 text-white rounded-xl text-sm font-bold shadow-lg shadow-emerald-700/25 hover:from-emerald-700 hover:to-teal-800 transition-all flex items-center justify-center gap-2 group disabled:opacity-50 cursor-pointer"
          >
            <span>
              {loading
                ? 'Memverifikasi...'
                : role === 'admin'
                ? 'Masuk sebagai Administrator'
                : 'Masuk sebagai Siswa'}
            </span>
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
          </button>
        </form>

        <div className="py-4 px-8 bg-slate-50 border-t border-slate-100 text-center text-xs text-slate-400">
          Hak Cipta © 2026 {settings.school_name || 'SMK Negeri 1 Prestasi'} · Portal Presensi
        </div>
      </div>
    </div>
  );
};
