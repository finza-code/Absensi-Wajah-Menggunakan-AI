import React from 'react';
import {
  LayoutDashboard,
  ScanFace,
  ClipboardPenLine,
  Users,
  UserCog,
  GraduationCap,
  CalendarCheck,
  School,
  X,
} from 'lucide-react';
import { User } from '../types/index.ts';

export type NavTab =
  | 'dashboard'
  | 'absensi'
  | 'absensi-manual'
  | 'siswa'
  | 'akun-siswa'
  | 'wali-kelas'
  | 'rekap';

interface SidebarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  isOpen: boolean;
  onClose: () => void;
  isCollapsed?: boolean;
  user?: User | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  isOpen,
  onClose,
  isCollapsed = false,
  user,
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
      id: 'absensi-manual' as NavTab,
      label: 'Absensi Manual',
      icon: ClipboardPenLine,
      description: 'Izin, Sakit & Input Manual',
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
    ...(user?.role === 'admin'
      ? [
          {
            id: 'wali-kelas' as NavTab,
            label: 'Akun Wali Kelas',
            icon: GraduationCap,
            description: 'Kelola Wali Kelas Per Kelas',
          },
        ]
      : []),
    {
      id: 'rekap' as NavTab,
      label: 'Rekap Absensi',
      icon: CalendarCheck,
      description: 'Laporan & Ekspor Data',
    },
  ];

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
        className={`fixed top-0 bottom-0 left-0 z-50 w-72 ${
          isCollapsed ? 'lg:w-20' : 'lg:w-72'
        } bg-emerald-950 text-white flex flex-col shadow-xl border-r border-emerald-900 transition-all duration-300 ease-in-out lg:translate-x-0 ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top Header / Brand */}
        <div
          className={`border-b border-emerald-900 flex items-center ${
            isCollapsed ? 'p-5 lg:px-3 lg:justify-center justify-between' : 'p-5 justify-between'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 flex items-center justify-center shrink-0">
              <School className="w-5 h-5 text-emerald-950" />
            </div>
            <div className={`min-w-0 ${isCollapsed ? 'lg:hidden' : ''}`}>
              <h1 className="font-bold text-base tracking-tight leading-tight text-white truncate">
                Presensi Pintar
              </h1>
              <p className="text-xs text-emerald-300/80 truncate max-w-[140px]">
                Sistem Absensi AI
              </p>
            </div>
          </div>

          {/* Mobile Close Button */}
          <button
            type="button"
            onClick={onClose}
            className="lg:hidden p-1.5 text-emerald-300 hover:text-white rounded-lg hover:bg-emerald-900 cursor-pointer"
            aria-label="Tutup Menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Nav Items List */}
        <nav className={`p-3 sm:p-4 space-y-1.5 mt-1 flex-1 overflow-y-auto ${isCollapsed ? 'lg:px-2.5' : ''}`}>
          {user?.role === 'walikelas' && user.assigned_class && (
            <div
              className={`mx-1 mb-3 px-3 py-2 rounded-xl bg-emerald-900/90 border border-emerald-800 ${
                isCollapsed ? 'lg:hidden' : ''
              }`}
            >
              <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/80">
                Wali Kelas Binaan
              </p>
              <p className="text-xs font-bold text-white truncate mt-0.5">
                Kelas {user.assigned_class}
              </p>
            </div>
          )}

          <p
            className={`px-3 text-[11px] font-semibold tracking-wider uppercase text-emerald-400/70 mb-2 ${
              isCollapsed ? 'lg:hidden' : ''
            }`}
          >
            Menu Utama
          </p>

          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                type="button"
                title={isCollapsed ? item.label : undefined}
                onClick={() => {
                  onTabChange(item.id);
                  onClose();
                }}
                className={`w-full flex items-center gap-3.5 px-3.5 py-3 rounded-xl text-left transition-colors duration-150 group relative cursor-pointer ${
                  isCollapsed ? 'lg:justify-center lg:px-0' : ''
                } ${
                  isActive
                    ? 'bg-emerald-500 text-emerald-950 font-bold'
                    : 'text-emerald-100/90 hover:bg-emerald-900 hover:text-white'
                }`}
              >
                <Icon
                  className={`w-5 h-5 shrink-0 ${
                    isActive ? 'text-emerald-950' : 'text-emerald-300'
                  }`}
                />
                <div className={`min-w-0 flex-1 ${isCollapsed ? 'lg:hidden' : ''}`}>
                  <span className="text-sm block leading-none">{item.label}</span>
                  <span
                    className={`text-[11px] block mt-1 leading-none truncate ${
                      isActive ? 'text-emerald-950/80' : 'text-emerald-300/60'
                    }`}
                  >
                    {item.description}
                  </span>
                </div>

                {item.highlight && !isActive && (
                  <span
                    className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-md bg-emerald-900 text-emerald-300 border border-emerald-700 ${
                      isCollapsed ? 'lg:hidden' : ''
                    }`}
                  >
                    AI
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>
    </>
  );
};
