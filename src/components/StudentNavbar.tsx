import React, { useState, useEffect, useRef } from 'react';
import {
  Menu,
  Clock,
  Calendar,
  CheckCircle2,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  User as UserIcon,
  CalendarCheck,
  LogOut,
  Maximize2,
  Minimize2,
  KeyRound,
} from 'lucide-react';
import { Student, SystemSettings } from '../types/index.ts';
import { StudentNavTab } from './StudentSidebar.tsx';
import { getWIBTimeString, getWIBDisplayDate } from '../utils/timezone.ts';
import { showConfirm } from '../utils/sweetalert.ts';

interface StudentNavbarProps {
  onOpenSidebar: () => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebarCollapse?: () => void;
  student: Student;
  onNavigateTab?: (tab: StudentNavTab) => void;
  onLogout: () => void;
  settings: SystemSettings;
  aiReady: boolean;
}

export const StudentNavbar: React.FC<StudentNavbarProps> = ({
  onOpenSidebar,
  isSidebarCollapsed = false,
  onToggleSidebarCollapse,
  student,
  onNavigateTab,
  onLogout,
  settings,
  aiReady,
}) => {
  const [currentTime, setCurrentTime] = useState<string>(() => `${getWIBTimeString()} WIB`);
  const [currentDate, setCurrentDate] = useState<string>(() => getWIBDisplayDate(new Date(), true));
  const [imgFailed, setImgFailed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImgFailed(false);
  }, [student.photo_url]);

  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      setCurrentTime(`${getWIBTimeString(now)} WIB`);
      setCurrentDate(getWIBDisplayDate(now, true));
    };

    updateDateTime();
    const interval = setInterval(updateDateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if fullscreen is blocked by embedded iframe permissions
    }
  };

  const initials =
    student.name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || 'S';

  const handleLogoutClick = async () => {
    setProfileMenuOpen(false);
    const confirmed = await showConfirm(
      'Konfirmasi Keluar',
      'Apakah Anda yakin ingin keluar dari sesi Siswa?',
      'Ya, Keluar',
      'Batal'
    );
    if (confirmed) {
      onLogout();
    }
  };

  const handleGoToChangePassword = () => {
    setProfileMenuOpen(false);
    if (onNavigateTab) {
      onNavigateTab('profil');
      setTimeout(() => {
        const input = document.getElementById('student-current-pin');
        input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input?.focus();
      }, 120);
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 py-3 flex items-center justify-between gap-4 transition-all">
      {/* Left: Sidebar Toggles & School Info */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer shrink-0"
          aria-label="Buka Menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        {onToggleSidebarCollapse && (
          <button
            type="button"
            onClick={onToggleSidebarCollapse}
            title={isSidebarCollapsed ? 'Perluas Sidebar' : 'Kecilkan Sidebar'}
            aria-label={isSidebarCollapsed ? 'Perluas Sidebar' : 'Kecilkan Sidebar'}
            className="hidden lg:inline-flex p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
          >
            {isSidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}

        <div className="hidden sm:block min-w-0">
          <h2 className="text-sm font-bold text-slate-800 leading-tight truncate">
            Portal Siswa · Presensi Pintar
          </h2>
          <p className="text-xs text-slate-500 truncate">
            Tahun Ajaran {settings.academic_year || '2026/2027'} · Batas Masuk:{' '}
            <span className="font-semibold text-emerald-700 font-mono tabular-nums">
              {settings.late_cutoff_time || '07:15'} WIB
            </span>
          </p>
        </div>
      </div>

      {/* Right: Live WIB Date/Clock, AI Status, Fullscreen & Top-Right Student Profile */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <div className="hidden xl:flex items-center gap-3 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 whitespace-nowrap shrink-0">
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-emerald-600" />
            <span className="font-medium">{currentDate}</span>
          </div>
          <span className="text-slate-300">|</span>
          <div className="flex items-center gap-1.5 font-mono tabular-nums font-semibold text-slate-800">
            <Clock className="w-3.5 h-3.5 text-emerald-600" />
            <span>{currentTime}</span>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/60 text-xs font-semibold text-emerald-800 whitespace-nowrap shrink-0">
          {aiReady ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>AI Aktif</span>
            </>
          ) : (
            <>
              <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin" />
              <span>Memuat AI...</span>
            </>
          )}
        </div>

        {/* Fullscreen Button immediately left of Profile */}
        <button
          type="button"
          onClick={handleToggleFullscreen}
          title={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
          aria-label={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
          className="p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-emerald-700 transition-colors cursor-pointer shrink-0"
        >
          {isFullscreen ? (
            <Minimize2 className="w-4 h-4" />
          ) : (
            <Maximize2 className="w-4 h-4" />
          )}
        </button>

        {/* Top-Right Student Profile Dropdown */}
        <div className="relative" ref={profileMenuRef}>
          <button
            type="button"
            onClick={() => setProfileMenuOpen((o) => !o)}
            aria-expanded={profileMenuOpen}
            aria-haspopup="menu"
            className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {student.photo_url && !imgFailed ? (
              <img
                src={student.photo_url}
                alt={student.name}
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-emerald-900 text-emerald-100 font-bold text-xs flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="hidden sm:block text-left min-w-0">
              <p className="text-xs font-semibold text-slate-800 leading-tight max-w-[140px] truncate">
                {student.name}
              </p>
              <p className="text-[11px] text-slate-500 leading-tight font-mono tabular-nums truncate max-w-[140px]">
                {student.nis} · {student.class_name}
              </p>
            </div>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                profileMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {profileMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 mt-2 w-64 rounded-2xl bg-white border border-slate-200 shadow-xl py-2 z-50"
            >
              <div className="px-4 py-2.5 border-b border-slate-100">
                <p className="text-xs font-bold text-slate-900 truncate">{student.name}</p>
                <p className="text-[11px] text-slate-500 font-mono tabular-nums truncate mt-0.5">
                  NIS {student.nis} · {student.class_name}
                </p>
                {student.username && (
                  <p className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                    @{student.username}
                  </p>
                )}
              </div>

              <div className="p-1.5 space-y-0.5">
                {onNavigateTab && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onNavigateTab('profil');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-emerald-700 transition-colors cursor-pointer"
                    >
                      <UserIcon className="w-4 h-4 text-slate-400" />
                      <span>Profil Saya</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleGoToChangePassword}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-emerald-700 transition-colors cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4 text-slate-400" />
                      <span>Ganti Password</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onNavigateTab('rekap');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-emerald-700 transition-colors cursor-pointer"
                    >
                      <CalendarCheck className="w-4 h-4 text-slate-400" />
                      <span>Rekap &amp; Izin</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleLogoutClick}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Keluar (Logout)</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
