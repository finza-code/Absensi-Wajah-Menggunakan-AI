import React from 'react';
import {
  LayoutDashboard,
  ScanFace,
  Users,
  UserCog,
  CalendarCheck,
  LogOut,
  School,
  X
} from 'lucide-react';
import { showConfirm, showSuccess } from '../utils/sweetalert.ts';

export type NavTab = 'dashboard' | 'absensi' | 'siswa' | 'akun-siswa' | 'rekap';

interface SidebarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onLogout: () => void;
  schoolName: string;
  isOpen: boolean;
  onClose: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  onLogout,
  schoolName,
  isOpen,
  onClose,
}) => {
  const navItems = [
    {
      id: 'dashboard' as NavTab,
      label: 'Dashboard',
      icon: LayoutDashboard,
      description: 'Ringkasan & Statistik',
    },
    {
      id: 'absensi' as NavTab,
      label: 'Absensi',
      icon: ScanFace,
      description: 'AI Face Recognition',
      highlight: true,
    },
    {
      id: 'siswa' as NavTab,
      label: 'Data Siswa',
      icon: Users,
      description: 'Manajemen & Sampel Wajah',
    },
    {
      id: 'akun-siswa' as NavTab,
      label: 'Akun Siswa',
      icon: UserCog,
      description: 'Buat & Kelola Akun Login',
    },
    {
      id: 'rekap' as NavTab,
      label: 'Rekap Absensi',
      icon: CalendarCheck,
      description: 'Laporan & Ekspor Data',
    },
  ];

  const handleLogoutClick = async () => {
    const confirmed = await showConfirm(
      'Konfirmasi Logout',
      'Apakah Anda yakin ingin keluar dari sesi Admin?',
      'Ya, Keluar',
      'Batal'
    );
    if (confirmed) {
      await showSuccess('Logout Berhasil', 'Anda telah keluar dari sistem.');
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
        {/* Top Header / Brand */}
        <div>
          <div className="p-6 border-b border-emerald-800/50 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-300 flex items-center justify-center shadow-lg shadow-emerald-500/25">
                <School className="w-5 h-5 text-emerald-950" />
              </div>
              <div>
                <h1 className="font-bold text-base tracking-tight leading-tight text-white">
                  Presensi Pintar
                </h1>
                <p className="text-xs text-emerald-300/80 truncate max-w-[150px]">
                  {schoolName || 'Sistem Absensi AI'}
                </p>
              </div>
            </div>

            {/* Mobile Close Button */}
            <button
              onClick={onClose}
              className="lg:hidden p-1.5 text-emerald-300 hover:text-white rounded-lg hover:bg-emerald-800/50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Admin Profile Chip */}
          <div className="px-6 py-4 mx-4 mt-4 rounded-xl bg-emerald-900/40 border border-emerald-700/40 flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center font-bold text-emerald-300 text-sm">
              AD
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">Admin Sekolah</p>
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-[11px] text-emerald-300">Hak Akses Penuh</span>
              </div>
            </div>
          </div>

          {/* Nav Items List */}
          <nav className="p-4 space-y-1.5 mt-2">
            <p className="px-3 text-[11px] font-semibold tracking-wider uppercase text-emerald-400/70 mb-2">
              Menu Utama
            </p>

            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => {
                    onTabChange(item.id);
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl text-left transition-all duration-200 group relative ${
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

                  {item.highlight && !isActive && (
                    <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                      AI
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Menu / Logout */}
        <div className="p-4 border-t border-emerald-800/50">
          <button
            onClick={handleLogoutClick}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-emerald-200/90 hover:text-red-200 hover:bg-red-500/20 border border-transparent hover:border-red-500/30 transition-all text-sm font-medium cursor-pointer"
          >
            <LogOut className="w-5 h-5 text-emerald-400 group-hover:text-red-300 shrink-0" />
            <span>Keluar (Logout)</span>
          </button>
        </div>
      </aside>
    </>
  );
};
