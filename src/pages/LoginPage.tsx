import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  User as UserIcon,
  School,
  ArrowRight,
} from 'lucide-react';
import { StudentSession, SystemSettings, User } from '../types/index.ts';
import { showError, showQuickSuccess } from '../utils/sweetalert.ts';

interface LoginPageProps {
  settings: SystemSettings;
  onAdminLoginSuccess: (user: User, token: string) => void;
  onStudentLoginSuccess: (session: StudentSession) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onAdminLoginSuccess,
  onStudentLoginSuccess,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanIdentifier = identifier.trim();
    if (!cleanIdentifier || !password) {
      showError('Validasi Gagal', 'Username dan Password wajib diisi.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/unified-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: cleanIdentifier, password }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        if (data.accountType === 'admin' && data.user && data.token) {
          await showQuickSuccess('Login Berhasil!', `Selamat datang, ${data.user.name}.`);
          onAdminLoginSuccess(data.user, data.token);
          return;
        }
        if (data.accountType === 'siswa' && data.token && data.student) {
          await showQuickSuccess('Login Siswa Berhasil!', `Selamat datang, ${data.student.name}.`);
          onStudentLoginSuccess({
            token: data.token,
            student: data.student,
          });
          return;
        }
      }

      showError('Login Gagal', data.message || 'Username atau password tidak sesuai.');
    } catch {
      showError('Kesalahan Sistem', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4 relative overflow-hidden">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-slate-200/60 border border-slate-200 overflow-hidden relative z-10">
        {/* Brand Header */}
        <div className="bg-emerald-900 p-8 text-center text-white">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-emerald-400 flex items-center justify-center">
            <School className="w-8 h-8 text-emerald-950" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            Presensi Pintar
          </h1>
          <p className="text-xs text-emerald-200/85 mt-1">
            Sistem Absensi Siswa AI Face Recognition
          </p>
        </div>

        {/* Unified Single Login Form */}
        <form onSubmit={handleSubmit} className="p-7 sm:p-8 space-y-5">
          <div>
            <label
              htmlFor="unified-login-identifier"
              className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
            >
              Username
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                <UserIcon className="w-5 h-5" />
              </div>
              <input
                id="unified-login-identifier"
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Masukkan username Anda"
                className="w-full pl-11 pr-4 py-3 text-sm text-slate-800 bg-slate-50/50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all"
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
              Password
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
                placeholder="Masukkan password akun Anda"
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

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-bold transition-colors flex items-center justify-center gap-2 group disabled:opacity-50 cursor-pointer"
          >
            <span>{loading ? 'Memverifikasi...' : 'Masuk'}</span>
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
          </button>
        </form>

        <div className="py-4 px-8 bg-slate-50 border-t border-slate-100 text-center text-xs text-slate-400">
          Hak Cipta © 2026 Presensi Pintar · Portal Presensi
        </div>
      </div>
    </div>
  );
};
