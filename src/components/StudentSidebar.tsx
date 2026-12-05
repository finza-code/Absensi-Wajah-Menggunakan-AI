import React, { useState } from 'react';
import {
  LayoutDashboard,
  ScanFace,
  User as UserIcon,
  LogOut,
  School,
  X,
} from 'lucide-react';
import { Student } from '../types/index.ts';
import { showConfirm, showSuccess } from '../utils/sweetalert.ts';

export type StudentNavTab = 'dashboard' | 'absensi' | 'profil';

interface StudentSidebarProps {
  activeTab: StudentNavTab;
  onTabChange: (tab: StudentNavTab) => void;
  onLogout: () => void;
  schoolName: string;
  student: Student;
  isOpen: boolean;
  onClose: () => void;
}

export const StudentSidebar: React.FC<StudentSidebarProps> = ({
  activeTab,
  onTabChange,
  onLogout,
  schoolName,
  student,
  isOpen,
  onClose,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const initials = student.name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const navItems = [
    {
      id: 'dashboard' as StudentNavTab,
      label: 'Dashboard',
      icon: LayoutDashboard,
      description: 'Status & Ringkasan',
    },
    {
      id: 'absensi' as StudentNavTab,
      label: 'Absensi',
      icon: ScanFace,
      description: 'Pemindai Wajah AI',
    },
    {
      id: 'profil' as StudentNavTab,
      label: 'Profil',
      icon: UserIcon,
      description: 'Riwayat & Keamanan',
    },
  ];

  const handleLogoutClick = async () => {
    const confirmed = await showConfirm(
      'Konfirmasi Keluar',
      'Apakah Anda yakin ingin keluar dari sesi Siswa?',
      'Ya, Keluar',
      'Batal'
    );
    if (confirmed) {
      await showSuccess('Berhasil Keluar', 'Anda telah keluar dari portal siswa.');
      onLogout();
    }
  };

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/60 backdrop-blur-sm lg:hidden transition-opacity"
          onClick={onClose}
        />
      )}

      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-72 bg-gradient-to-b from-emerald-950 via-emerald-900 to-teal-950 text-white flex flex-col justify-between shadow-2xl transition-transform duration-300 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          {/* Brand Header */}
          <div className="p-6 border-b border-emerald-800/50 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-300 flex items-center justify-center shadow-lg shadow-emerald-500/25 shrink-0">
                <School className="w-5 h-5 text-emerald-950" />
              </div>
              <div className="min-w-0">
                <h1 className="font-bold text-base tracking-tight leading-tight text-white">
                  Presensi Pintar
                </h1>
                <p className="text-xs text-emerald-300/80 truncate max-w-[150px]">
                  {schoolName || 'Portal Siswa'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="lg:hidden p-1.5 text-emerald-300 hover:text-white rounded-lg hover:bg-emerald-800/50 cursor-pointer"
              aria-label="Tutup Menu"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Student Identity Chip */}
          <div className="px-4 py-3.5 mx-4 mt-4 rounded-xl bg-emerald-900/40 border border-emerald-700/40 flex items-center gap-3">
            {student.photo_url && !imgFailed ? (
              <img
                src={student.photo_url}
                alt={student.name}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-9 h-9 rounded-full object-cover border border-emerald-400/40 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center font-bold text-emerald-200 text-xs shrink-0">
                {initials || 'S'}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{student.name}</p>
              <p className="text-[11px] text-emerald-300/85 truncate font-mono">
                {student.nis} · {student.class_name}
              </p>
            </div>
          </div>

          {/* Strictly 3 Navigation Items: Dashboard, Absensi, Profil */}
          <nav className="p-4 space-y-1.5 mt-2" aria-label="Menu Siswa">
            <p className="px-3 text-[11px] font-semibold tracking-wider uppercase text-emerald-400/70 mb-2">
              Menu Siswa
            </p>

            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onTabChange(item.id);
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl text-left transition-all duration-200 group cursor-pointer ${
                    isActive
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-emerald-950 font-bold shadow-lg shadow-emerald-500/20 scale-[1.01]'
                      : 'text-emerald-100/90 hover:bg-emerald-800/40 hover:text-white'
                  }`}
                >
                  <Icon
                    className={`w-5 h-5 transition-transform group-hover:scale-110 shrink-0 ${
                      isActive ? 'text-emerald-950' : 'text-emerald-300'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <span className="text-sm block leading-none">{item.label}</span>
                    <span
                      className={`text-[11px] block mt-1 leading-none truncate ${
                        isActive ? 'text-emerald-900/80' : 'text-emerald-300/60'
                      }`}
                    >
                      {item.description}
                    </span>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Menu: Student Logout Only (No Admin links) */}
        <div className="p-4 border-t border-emerald-800/50">
          <button
            type="button"
            onClick={handleLogoutClick}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-emerald-200/90 hover:text-red-200 hover:bg-red-500/20 border border-transparent hover:border-red-500/30 transition-all text-sm font-medium cursor-pointer"
          >
            <LogOut className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Keluar (Logout)</span>
          </button>
        </div>
      </aside>
    </>
  );
};
