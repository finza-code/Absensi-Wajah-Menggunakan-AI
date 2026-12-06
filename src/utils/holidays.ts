import { HolidayInfo, SystemSettings } from '../types/index.ts';

export const INDONESIAN_DAY_OPTIONS = [
  { index: 1, short: 'Sen', full: 'Senin' },
  { index: 2, short: 'Sel', full: 'Selasa' },
  { index: 3, short: 'Rab', full: 'Rabu' },
  { index: 4, short: 'Kam', full: 'Kamis' },
  { index: 5, short: 'Jum', full: 'Jumat' },
  { index: 6, short: 'Sab', full: 'Sabtu' },
  { index: 0, short: 'Min', full: 'Minggu' },
] as const;

const DAY_NAMES_BY_INDEX = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export function getHolidayInfoForDate(
  dateStr: string,
  settings?: SystemSettings | null
): HolidayInfo {
  if (!settings || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { isHoliday: false, type: null, name: '', blockAttendance: false };
  }

  const blockAttendance = settings.block_attendance_on_holiday !== false;
  const custom = (settings.holidays || []).find((h) => h.date === dateStr);
  if (custom) {
    return {
      isHoliday: true,
      type: 'custom',
      name: custom.name,
      blockAttendance,
    };
  }

  const [y, m, d] = dateStr.split('-').map(Number);
  const dayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if ((settings.weekly_holidays || []).includes(dayIndex)) {
    return {
      isHoliday: true,
      type: 'weekly',
      name: `Libur Rutin (${DAY_NAMES_BY_INDEX[dayIndex]})`,
      blockAttendance,
    };
  }

  return { isHoliday: false, type: null, name: '', blockAttendance: false };
}

export function formatIndonesianShortDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY_NAMES_BY_INDEX[dayIndex]}, ${d} ${MONTH_NAMES[m - 1]} ${y}`;
}
