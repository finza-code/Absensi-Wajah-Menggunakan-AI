import React, { useState, useEffect, useRef } from 'react';
import {
  Menu,
  Clock,
  Calendar,
  Sparkles,
  CheckCircle2,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  LogOut,
  ShieldCheck,
  Maximize2,
  Minimize2,
  KeyRound,
  Eye,
  EyeOff,
  Save,
  X,
  User as UserIcon,
  Bell,
  CheckCheck,
  HeartPulse,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { LeaveNotificationItem, SystemSettings, User } from '../types/index.ts';
import { getWIBTimeString, getWIBDisplayDate } from '../utils/timezone.ts';
import { staffFetch } from '../utils/staffApi.ts';
import { showConfirm, showError, showQuickSuccess, showSuccess } from '../utils/sweetalert.ts';

const READ_LEAVE_NOTIFS_STORAGE_KEY = 'presensi_admin_read_leave_ids';

function loadReadNotificationIds(): number[] {
  try {
    const raw = localStorage.getItem(READ_LEAVE_NOTIFS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0)
      : [];
  } catch {
    return [];
  }
}

interface NavbarProps {
  onOpenSidebar: () => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebarCollapse?: () => void;
  user: User | null;
  onLogout: () => void;
  settings: SystemSettings;
  onOpenSettings: () => void;
  onOpenRekap?: () => void;
  aiReady: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenSidebar,
  isSidebarCollapsed = false,
  onToggleSidebarCollapse,
  user,
  onLogout,
  settings,
  onOpenSettings,
  onOpenRekap,
  aiReady,
}) => {
  const [currentTime, setCurrentTime] = useState<string>('');
  const [currentDate, setCurrentDate] = useState<string>('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState<LeaveNotificationItem[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [readNotifIds, setReadNotifIds] = useState<number[]>(loadReadNotificationIds);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const notifMenuRef = useRef<HTMLDivElement>(null);

  // Admin profile & change password modal
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      const timeStr = getWIBTimeString(now);
      setCurrentTime(`${timeStr} WIB`);
      const dateStr = getWIBDisplayDate(now, true);
      setCurrentDate(dateStr);
    };

    updateDateTime();
    const interval = setInterval(updateDateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!user) return;
    const fetchLeaveNotifications = async (showSpinner = false) => {
      if (showSpinner) setNotifLoading(true);
      try {
        const res = await staffFetch('/api/notifications/leave?limit=20');
        const data = await res.json();
        if (res.ok && data.success && Array.isArray(data.notifications)) {
          setNotifications(data.notifications);
        }
      } catch {
        // Ignore transient network errors during background polling
      } finally {
        if (showSpinner) setNotifLoading(false);
      }
    };

    fetchLeaveNotifications(true);
    const pollTimer = setInterval(() => fetchLeaveNotifications(false), 15000);
    const handleFocus = () => fetchLeaveNotifications(false);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(pollTimer);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
      if (notifMenuRef.current && !notifMenuRef.current.contains(event.target as Node)) {
        setNotifMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false);
        setNotifMenuOpen(false);
      }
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

  const readNotifIdSet = new Set(readNotifIds);
  const unreadCount = notifications.filter((item) => !readNotifIdSet.has(item.id)).length;

  const persistReadNotifIds = (nextIds: number[]) => {
    const deduped = Array.from(new Set(nextIds)).slice(-200);
    setReadNotifIds(deduped);
    try {
      localStorage.setItem(READ_LEAVE_NOTIFS_STORAGE_KEY, JSON.stringify(deduped));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleToggleNotifMenu = () => {
    setProfileMenuOpen(false);
    setNotifMenuOpen((prev) => {
      const next = !prev;
      if (next) {
        staffFetch('/api/notifications/leave?limit=20')
          .then((res) => res.json())
          .then((data) => {
            if (data.success && Array.isArray(data.notifications)) {
              setNotifications(data.notifications);
            }
          })
          .catch(() => {});
      }
      return next;
    });
  };

  const handleMarkAllRead = () => {
    if (notifications.length === 0) return;
    persistReadNotifIds([...readNotifIds, ...notifications.map((n) => n.id)]);
  };

  const handleNotificationClick = (item: LeaveNotificationItem) => {
    if (!readNotifIdSet.has(item.id)) {
      persistReadNotifIds([...readNotifIds, item.id]);
    }
    setNotifMenuOpen(false);
    onOpenRekap?.();
  };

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

  const isWaliKelas = user?.role === 'walikelas';
  const roleLabel = isWaliKelas
    ? `Wali Kelas${user?.assigned_class ? ` · ${user.assigned_class}` : ''}`
    : 'Administrator';
  const displayName = user?.name || 'Administrator Sekolah';
  const initials =
    displayName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || '')
      .join('') || (isWaliKelas ? 'WK' : 'AD');

  const handleLogoutClick = async () => {
    setProfileMenuOpen(false);
    const confirmed = await showConfirm(
      'Konfirmasi Logout',
      isWaliKelas
        ? 'Apakah Anda yakin ingin keluar dari sesi Wali Kelas?'
        : 'Apakah Anda yakin ingin keluar dari sesi Admin?',
      'Ya, Keluar',
      'Batal'
    );
    if (confirmed) {
      await showQuickSuccess('Logout Berhasil', 'Anda telah keluar dari sistem.');
      onLogout();
    }
  };

  const openProfilePasswordModal = () => {
    setProfileMenuOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrentPw(false);
    setShowNewPw(false);
    setShowConfirmPw(false);
    setIsProfileModalOpen(true);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newPassword || !confirmPassword) {
      showError('Validasi Gagal', 'Semua kolom password wajib diisi.');
      return;
    }
    if (newPassword.trim().length < 4) {
      showError('Password Terlalu Pendek', 'Password baru minimal 4 karakter.');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      showError('Konfirmasi Tidak Cocok', 'Password baru dan konfirmasi password harus sama.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await staffFetch('/api/auth/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: user?.username || 'admin',
          current_password: currentPassword,
          new_password: newPassword.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError('Gagal Mengubah Password', data.message || 'Password saat ini tidak sesuai.');
        return;
      }

      setIsProfileModalOpen(false);
      await showSuccess('Password Diperbarui', data.message);
    } catch {
      showError('Kesalahan Server', 'Tidak dapat menghubungi server sekolah.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 py-3 flex items-center justify-between gap-4 transition-all">
        {/* Left: Sidebar Toggles & Page Title */}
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
              Presensi Pintar
            </h2>
            <p className="text-xs text-slate-500 truncate">
              Tahun Ajaran {settings.academic_year || '2026/2027'} · Batas Masuk:{' '}
              <span className="font-semibold text-emerald-700 font-mono tabular-nums">
                {settings.late_cutoff_time || '07:15'} WIB
              </span>
            </p>
          </div>
        </div>

        {/* Right: Live Clock, AI Status, Fullscreen & Top-Right Admin Profile */}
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
                <Sparkles className="w-3.5 h-3.5 text-emerald-500 animate-spin" />
                <span>Memuat AI...</span>
              </>
            )}
          </div>

          {/* Fullscreen Button */}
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

          {/* Leave/Sick Notification Bell immediately right of Fullscreen */}
          <div className="relative" ref={notifMenuRef}>
            <button
              type="button"
              onClick={handleToggleNotifMenu}
              title="Notifikasi Izin & Sakit Siswa"
              aria-label="Notifikasi Izin & Sakit Siswa"
              aria-expanded={notifMenuOpen}
              aria-haspopup="menu"
              className="relative p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-emerald-700 transition-colors cursor-pointer shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold font-mono tabular-nums flex items-center justify-center border-2 border-white">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            {notifMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden z-50"
              >
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Notifikasi Izin &amp; Sakit Siswa
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      {unreadCount > 0
                        ? `${unreadCount} pengajuan belum dibaca`
                        : 'Semua pengajuan telah dibaca'}
                    </p>
                  </div>

                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-[11px] font-semibold text-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Tandai dibaca</span>
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {notifLoading && notifications.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      Memuat notifikasi...
                    </div>
                  ) : notifications.length === 0 ? (
                    <div className="py-10 px-4 text-center">
                      <Bell className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                      <p className="text-xs font-semibold text-slate-600">
                        Belum ada pengajuan izin atau sakit
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Pengajuan izin/sakit dari portal siswa akan muncul di sini.
                      </p>
                    </div>
                  ) : (
                    notifications.map((item) => {
                      const isUnread = !readNotifIdSet.has(item.id);
                      const isSakit = item.status === 'Sakit';
                      const studentInitials =
                        item.student_name
                          .split(' ')
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((p) => p[0]?.toUpperCase() || '')
                          .join('') || 'S';

                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onClick={() => handleNotificationClick(item)}
                          className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                            isUnread
                              ? 'bg-emerald-50/45 hover:bg-emerald-50'
                              : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          {item.photo_url ? (
                            <img
                              src={item.photo_url}
                              alt={item.student_name}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0 mt-0.5"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs flex items-center justify-center shrink-0 border border-emerald-200 mt-0.5">
                              {studentInitials}
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {item.student_name}
                              </p>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                                  isSakit
                                    ? 'bg-violet-100 text-violet-800'
                                    : 'bg-blue-100 text-blue-800'
                                }`}
                              >
                                {isSakit ? (
                                  <HeartPulse className="w-3 h-3" />
                                ) : (
                                  <AlertTriangle className="w-3 h-3" />
                                )}
                                <span>{item.status}</span>
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                              NIS {item.nis} · {item.class_name}
                            </p>

                            {item.notes && (
                              <p className="text-[11px] text-slate-700 mt-1 line-clamp-2 leading-snug">
                                &ldquo;{item.notes}&rdquo;
                              </p>
                            )}

                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                {item.date} · {item.time} WIB
                              </span>
                              {isUnread && (
                                <span
                                  className="w-2 h-2 rounded-full bg-emerald-600 shrink-0"
                                  aria-label="Belum dibaca"
                                />
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                {notifications.length > 0 && onOpenRekap && (
                  <div className="p-2 border-t border-slate-100 bg-slate-50">
                    <button
                      type="button"
                      onClick={() => {
                        setNotifMenuOpen(false);
                        onOpenRekap();
                      }}
                      className="w-full py-2 px-3 rounded-xl text-xs font-semibold text-emerald-700 hover:bg-emerald-100/70 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>Lihat Semua di Rekap Absensi</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Top-Right Admin Profile Dropdown */}
          <div className="relative" ref={profileMenuRef}>
            <button
              type="button"
              onClick={() => {
                setNotifMenuOpen(false);
                setProfileMenuOpen((o) => !o);
              }}
              aria-expanded={profileMenuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <div className="w-8 h-8 rounded-lg bg-emerald-900 text-emerald-100 font-bold text-xs flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="hidden sm:block text-left min-w-0">
                <p className="text-xs font-semibold text-slate-800 leading-tight max-w-[130px] truncate">
                  {displayName}
                </p>
                <p className="text-[11px] text-slate-500 leading-tight max-w-[130px] truncate">
                  {roleLabel}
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
                  <p className="text-xs font-bold text-slate-900 truncate">{displayName}</p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5 font-mono">
                    @{user?.username || 'admin'} · {roleLabel}
                  </p>
                </div>

                <div className="p-1.5 space-y-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={openProfilePasswordModal}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-emerald-700 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4 text-slate-400" />
                    <span>Info Profil &amp; Ganti Password</span>
                  </button>

                  {user?.role === 'admin' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenSettings();
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-emerald-700 transition-colors cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-slate-400" />
                      <span>Pengaturan &amp; Backup</span>
                    </button>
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

      {/* Admin Profile Info & Change Password Modal */}
      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-emerald-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserIcon className="w-5 h-5 text-emerald-300" />
                <h3 className="font-bold text-base">Info Profil &amp; Ganti Password</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsProfileModalOpen(false)}
                className="p-1 rounded-lg text-emerald-200 hover:text-white hover:bg-emerald-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Profile Info Summary */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-xl bg-emerald-900 text-emerald-100 font-bold text-sm flex items-center justify-center shrink-0">
                  {initials}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{displayName}</p>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono truncate">
                    Username: @{user?.username || 'admin'}
                  </p>
                  <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                    Peran: {isWaliKelas ? `Wali Kelas (${user?.assigned_class || '-'})` : 'Administrator Sekolah'}
                  </p>
                </div>
              </div>

              <form onSubmit={handlePasswordSubmit} className="space-y-3.5">
                <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Ubah Password Akun
                </p>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Saat Ini *
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrentPw ? 'text' : 'password'}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Masukkan password saat ini"
                      className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw((v) => !v)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Baru *
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPw ? 'text' : 'password'}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimal 4 karakter"
                      className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw((v) => !v)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Konfirmasi Password Baru *
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPw ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Ulangi password baru"
                      className="w-full pl-3.5 pr-9 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-emerald-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPw((v) => !v)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-end gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsProfileModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingPassword ? 'Menyimpan...' : 'Simpan Password'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
