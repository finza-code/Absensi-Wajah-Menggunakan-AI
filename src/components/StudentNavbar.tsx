import React, { useState, useEffect } from 'react';
import { Menu, Clock, Calendar, CheckCircle2, Loader2 } from 'lucide-react';
import { SystemSettings } from '../types/index.ts';
import { getWIBTimeString, getWIBDisplayDate } from '../utils/timezone.ts';

interface StudentNavbarProps {
  onOpenSidebar: () => void;
  settings: SystemSettings;
  aiReady: boolean;
}

export const StudentNavbar: React.FC<StudentNavbarProps> = ({
  onOpenSidebar,
  settings,
  aiReady,
}) => {
  const [currentTime, setCurrentTime] = useState<string>(() => `${getWIBTimeString()} WIB`);
  const [currentDate, setCurrentDate] = useState<string>(() => getWIBDisplayDate(new Date(), true));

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

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-4 sm:px-8 py-3.5 flex items-center justify-between transition-all">
      {/* Left: Mobile Sidebar Toggle & School Info */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="lg:hidden p-2 rounded-xl text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
          aria-label="Buka Menu"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="hidden sm:block">
          <h2 className="text-sm font-bold text-slate-800 leading-tight">
            {settings.school_name || 'SMK Negeri 1 Prestasi'}
          </h2>
          <p className="text-xs text-slate-500">
            Tahun Ajaran {settings.academic_year || '2026/2027'} · Batas Masuk:{' '}
            <span className="font-semibold text-emerald-700 font-mono tabular-nums">
              {settings.late_cutoff_time || '07:15'} WIB
            </span>
          </p>
        </div>
      </div>

      {/* Right: Live WIB Date/Clock & AI Engine Status (No Admin Controls) */}
      <div className="flex items-center gap-2 sm:gap-4">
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

        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/60 text-xs font-semibold text-emerald-800">
          {aiReady ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">AI Face Recognition Aktif</span>
              <span className="sm:hidden">AI Aktif</span>
            </>
          ) : (
            <>
              <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin" />
              <span>Memuat AI...</span>
            </>
          )}
        </div>
      </div>
    </header>
  );
};
