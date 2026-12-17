import React, { useState, useEffect, useCallback } from 'react';
import { Sidebar, NavTab } from './components/Sidebar.tsx';
import { Navbar } from './components/Navbar.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { AbsensiPage } from './pages/AbsensiPage.tsx';
import { AbsensiManualPage } from './pages/AbsensiManualPage.tsx';
import { DataSiswaPage } from './pages/DataSiswaPage.tsx';
import { AkunSiswaPage } from './pages/AkunSiswaPage.tsx';
import { AkunWaliKelasPage } from './pages/AkunWaliKelasPage.tsx';
import { RekapAbsensiPage } from './pages/RekapAbsensiPage.tsx';
import { StudentPortalPage } from './pages/StudentPortalPage.tsx';
import { User, Student, StudentSession, SystemSettings } from './types/index.ts';
import { initFaceApi, isFaceApiReady } from './utils/faceRecognition.ts';
import { setStaffToken, setStaffUnauthorizedHandler } from './utils/staffApi.ts';

type WebRoute = 'admin' | 'siswa' | 'login';

function getRouteFromPathname(pathname: string): WebRoute {
  if (pathname === '/siswa' || pathname.startsWith('/siswa/')) {
    return 'siswa';
  }
  if (pathname === '/login' || pathname.startsWith('/login/')) {
    return 'login';
  }
  return 'admin';
}

export default function App() {
  const [route, setRoute] = useState<WebRoute>(() => {
    const pathname = window.location.pathname;
    if (pathname === '/siswa' || pathname.startsWith('/siswa/')) {
      return 'siswa';
    }
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      return 'admin';
    }
    if (pathname === '/login' || pathname.startsWith('/login/')) {
      return 'login';
    }

    // Root path '/': route to active student session if any, otherwise prompt login first
    const hasStudent = Boolean(localStorage.getItem('presensi_student_session'));
    if (hasStudent) {
      window.history.replaceState(null, '', '/siswa');
      return 'siswa';
    }
    window.history.replaceState(null, '', '/login');
    return 'login';
  });

  // In-memory Staff (Admin / Wali Kelas) Session (no localStorage token persistence)
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Separate Student Session
  const [studentSession, setStudentSession] = useState<StudentSession | null>(() => {
    const saved = localStorage.getItem('presensi_student_session');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as StudentSession;
        if (parsed && parsed.token && parsed.student) {
          return parsed;
        }
      } catch {
        return null;
      }
    }
    return null;
  });

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [siswaSearchFilter, setSiswaSearchFilter] = useState<string>('');
  const [akunSiswaSearchFilter, setAkunSiswaSearchFilter] = useState<string>('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('presensi_sidebar_collapsed') === 'true';
  });
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);
  const [aiReady, setAiReady] = useState(false);

  const toggleSidebarCollapsed = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('presensi_sidebar_collapsed', String(next));
      return next;
    });
  }, []);

  const handleOpenAkunSiswa = useCallback((searchNis?: string) => {
    setAkunSiswaSearchFilter(searchNis ?? '');
    setActiveTab('akun-siswa');
  }, []);

  const handleOpenDataSiswa = useCallback((searchNis?: string) => {
    setSiswaSearchFilter(searchNis ?? '');
    setActiveTab('siswa');
  }, []);

  const [settings, setSettings] = useState<SystemSettings>({
    late_cutoff_time: '07:15',
    academic_year: '2026/2027',
    weekly_holidays: [],
    holidays: [],
    block_attendance_on_holiday: true,
  });

  // Sync URL popstate navigation (Back/Forward buttons)
  useEffect(() => {
    const handlePopState = () => {
      setRoute(getRouteFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateTo = useCallback((targetPath: '/admin' | '/siswa' | '/login') => {
    if (window.location.pathname !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    setRoute(getRouteFromPathname(targetPath));
  }, []);

  // Fetch settings from API
  const fetchSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      const data = await res.json();
      if (data.success && data.settings) {
        setSettings(data.settings);
      }
    } catch (err) {
      console.warn('Could not load settings from server:', err);
    }
  };

  useEffect(() => {
    // Clean up any legacy localStorage staff profile key
    try {
      localStorage.removeItem('presensi_admin_user');
    } catch {
      // ignore storage errors
    }

    fetchSettings();
    initFaceApi('/models')
      .then(() => setAiReady(true))
      .catch((err) => console.warn('Preloading face-api models failed:', err));
  }, []);

  // Staff (Admin / Wali Kelas) auth handlers
  const handleAdminLoginSuccess = useCallback(
    (user: User, token: string) => {
      setStaffToken(token);
      setCurrentUser(user);
      setActiveTab('dashboard');
      navigateTo('/admin');
    },
    [navigateTo]
  );

  const handleAdminLogout = useCallback(() => {
    setStaffToken(null);
    setCurrentUser(null);
    setIsSettingsModalOpen(false);
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    navigateTo('/login');
  }, [navigateTo]);

  useEffect(() => {
    setStaffUnauthorizedHandler(() => {
      setStaffToken(null);
      setCurrentUser(null);
      setIsSettingsModalOpen(false);
      navigateTo('/login');
    });
    return () => setStaffUnauthorizedHandler(null);
  }, [navigateTo]);

  // Student auth handlers
  const handleStudentLoginSuccess = useCallback(
    (session: StudentSession) => {
      setStudentSession(session);
      localStorage.setItem('presensi_student_session', JSON.stringify(session));
      navigateTo('/siswa');
    },
    [navigateTo]
  );

  const handleStudentUpdated = useCallback((updatedStudent: Student) => {
    setStudentSession((prev) => {
      if (!prev) return prev;
      const next: StudentSession = {
        ...prev,
        student: updatedStudent,
      };
      localStorage.setItem('presensi_student_session', JSON.stringify(next));
      return next;
    });
  }, []);

  const handleStudentLogout = useCallback(() => {
    setStudentSession(null);
    localStorage.removeItem('presensi_student_session');
    navigateTo('/login');
  }, [navigateTo]);

  // =========================================================================
  // UNIFIED LOGIN PAGE (/login, or unauthenticated /admin or /siswa)
  // =========================================================================
  if (
    route === 'login' ||
    (route === 'siswa' && !studentSession) ||
    (route === 'admin' && !currentUser)
  ) {
    return (
      <LoginPage
        settings={settings}
        onAdminLoginSuccess={handleAdminLoginSuccess}
        onStudentLoginSuccess={handleStudentLoginSuccess}
      />
    );
  }

  // =========================================================================
  // ROUTE: /siswa (DEDICATED STUDENT WEB ACCESS - NO ADMIN BUTTONS)
  // =========================================================================
  if (route === 'siswa' && studentSession) {
    return (
      <StudentPortalPage
        settings={settings}
        studentSession={studentSession}
        onStudentUpdated={handleStudentUpdated}
        onLogout={handleStudentLogout}
      />
    );
  }

  // =========================================================================
  // ROUTE: /admin (ADMIN CONSOLE)
  // =========================================================================
  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Fixed Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab === 'wali-kelas' && currentUser?.role !== 'admin') return;
          if (tab === 'siswa') setSiswaSearchFilter('');
          if (tab === 'akun-siswa') setAkunSiswaSearchFilter('');
          setActiveTab(tab);
        }}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        user={currentUser}
      />

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 min-h-screen transition-[padding] duration-300 ease-in-out ${
          isSidebarCollapsed ? 'lg:pl-20' : 'lg:pl-72'
        }`}
      >
        {/* Top Navbar */}
        <Navbar
          onOpenSidebar={() => setIsSidebarOpen(true)}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebarCollapse={toggleSidebarCollapsed}
          user={currentUser}
          onLogout={handleAdminLogout}
          settings={settings}
          onOpenSettings={() => {
            if (currentUser?.role === 'admin') setIsSettingsModalOpen(true);
          }}
          onOpenRekap={() => setActiveTab('rekap')}
          aiReady={aiReady || isFaceApiReady()}
        />

        {/* Dynamic Page Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardPage
              key={`dashboard-${dataRefreshKey}`}
              user={currentUser}
              onGoToAbsensi={() => setActiveTab('absensi')}
              onGoToRekap={() => setActiveTab('rekap')}
            />
          )}

          {activeTab === 'absensi' && (
            <AbsensiPage
              key={`absensi-${dataRefreshKey}`}
              settings={settings}
              user={currentUser}
            />
          )}

          {activeTab === 'absensi-manual' && (
            <AbsensiManualPage
              key={`absensi-manual-${dataRefreshKey}`}
              settings={settings}
              user={currentUser}
            />
          )}

          {activeTab === 'siswa' && (
            <DataSiswaPage
              key={`siswa-${dataRefreshKey}`}
              initialSearch={siswaSearchFilter}
              onOpenAkunSiswa={handleOpenAkunSiswa}
              settings={settings}
              user={currentUser}
            />
          )}

          {activeTab === 'akun-siswa' && (
            <AkunSiswaPage
              key={`akun-siswa-${dataRefreshKey}`}
              initialSearch={akunSiswaSearchFilter}
              onOpenDataSiswa={handleOpenDataSiswa}
              user={currentUser}
            />
          )}

          {activeTab === 'wali-kelas' && currentUser?.role === 'admin' && (
            <AkunWaliKelasPage key={`wali-kelas-${dataRefreshKey}`} />
          )}

          {activeTab === 'rekap' && (
            <RekapAbsensiPage
              key={`rekap-${dataRefreshKey}`}
              settings={settings}
              user={currentUser}
            />
          )}
        </main>
      </div>

      {/* Settings Modal (Admin Only) */}
      {currentUser?.role === 'admin' && (
        <SettingsModal
          isOpen={isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          settings={settings}
          onSave={(newSettings) => setSettings(newSettings)}
          onDataRestored={(restoredSettings) => {
            setSettings(restoredSettings);
            setDataRefreshKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
