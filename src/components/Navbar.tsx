import React, { useState, useEffect } from 'react';
import {
  Menu,
  Clock,
  Calendar,
  Sparkles,
  SlidersHorizontal,
  CheckCircle2
} from 'lucide-react';
import { SystemSettings } from '../types/index.ts';
import { getWIBTimeString, getWIBDisplayDate } from '../utils/timezone.ts';

interface NavbarProps {
  onOpenSidebar: () => void;
  settings: SystemSettings;
  onOpenSettings: () => void;
  aiReady: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  onOpenSidebar,
  settings,
  onOpenSettings,
  aiReady,
}) => {
  const [currentTime, setCurrentTime] = useState<string>('');
  const [currentDate, setCurrentDate] = useState<string>('');

  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      // Time formatted as HH:mm:ss WIB (Asia/Jakarta)
      const timeStr = getWIBTimeString(now);
      setCurrentTime(`${timeStr} WIB`);

      // Date formatted as: Rabu, 12 November 2026 (Asia/Jakarta)
      const dateStr = getWIBDisplayDate(now, true);
      setCurrentDate(dateStr);
    };

    updateDateTime();
    const interval = setInterval(updateDateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 py-3.5 flex items-center justify-between transition-all">
      {/* Left: Mobile Toggle & Page Title */}
      <div className="flex items-center gap-3">
        <button
          onClick={onOpenSidebar}
          className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors"
          aria-label="Buka Menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden sm:block">
          <h2 className="text-sm font-bold text-slate-800 leading-tight">
            {settings.school_name || 'SMK Negeri 1 Prestasi'}
          </h2>
          <p className="text-xs text-slate-500">
            Tahun Ajaran {settings.academic_year || '2026/2027'} · Batas Masuk: <span className="font-semibold text-emerald-700">{settings.late_cutoff_time || '07:15'} WIB</span>
          </p>
        </div>
      </div>

      {/* Right: Live Clock & AI Engine Status & Quick Settings */}
      <div className="flex items-center gap-2 sm:gap-4">
        {/* Date & Time pill */}
        <div className="hidden md:flex items-center gap-3 px-3.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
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

        {/* AI Ready Badge */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/60 text-xs font-semibold text-emerald-800">
          {aiReady ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">AI Face Recognition Aktif</span>
              <span className="sm:hidden">AI Aktif</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5 text-emerald-500 animate-spin" />
              <span>Memuat AI...</span>
            </>
          )}
        </div>

        {/* Quick Settings & Backup Button */}
        <button
          onClick={onOpenSettings}
          title="Pengaturan Sistem, Jam Masuk, serta Backup & Restore Data"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:text-emerald-700 bg-slate-100 hover:bg-emerald-50 border border-slate-200 transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
          <span className="hidden sm:inline">Pengaturan &amp; Backup</span>
        </button>
      </div>
    </header>
  );
};
