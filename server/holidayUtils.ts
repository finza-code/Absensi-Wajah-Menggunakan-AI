export interface HolidayEntry {
  date: string; // YYYY-MM-DD
  name: string;
}

export interface ParsedSystemSettings {
  late_cutoff_time: string;
  school_name: string;
  academic_year: string;
  weekly_holidays: number[];
  holidays: HolidayEntry[];
  block_attendance_on_holiday: boolean;
}

export interface HolidayStatusInfo {
  isHoliday: boolean;
  type: 'weekly' | 'custom' | null;
  name: string;
  blockAttendance: boolean;
}

const INDONESIAN_DAYS = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

export function parseWeeklyHolidays(raw: unknown): number[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = raw.split(',').map((s) => s.trim());
    }
  }

  const valid = new Set<number>();
  for (const item of arr) {
    const num = Number(item);
    if (Number.isInteger(num) && num >= 0 && num <= 6) {
      valid.add(num);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

export function parseHolidayEntries(raw: unknown): HolidayEntry[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      return [];
    }
  }

  const byDate = new Map<string, string>();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const date = String(obj.date ?? '').trim();
    const name = String(obj.name ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && name) {
      byDate.set(date, name);
    }
  }

  return Array.from(byDate.entries())
    .map(([date, name]) => ({ date, name }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function parseBlockOnHoliday(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (clean === 'false' || clean === '0' || clean === 'no') return false;
  }
  return true;
}

export function parseSettingsFromRows(
  rows: Array<{ key_name: string; value: string }>
): ParsedSystemSettings {
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key_name] = row.value;
  }

  return {
    late_cutoff_time: map.late_cutoff_time || '07:15',
    school_name: map.school_name || 'SMK Negeri 1 Prestasi',
    academic_year: map.academic_year || '2026/2027',
    weekly_holidays: parseWeeklyHolidays(map.weekly_holidays),
    holidays: parseHolidayEntries(map.holidays),
    block_attendance_on_holiday: parseBlockOnHoliday(map.block_attendance_on_holiday),
  };
}

export function checkDateHoliday(
  dateStr: string,
  settings: ParsedSystemSettings
): HolidayStatusInfo {
  const custom = settings.holidays.find((h) => h.date === dateStr);
  if (custom) {
    return {
      isHoliday: true,
      type: 'custom',
      name: custom.name,
      blockAttendance: settings.block_attendance_on_holiday,
    };
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (settings.weekly_holidays.includes(dayIndex)) {
      return {
        isHoliday: true,
        type: 'weekly',
        name: `Libur Rutin (${INDONESIAN_DAYS[dayIndex]})`,
        blockAttendance: settings.block_attendance_on_holiday,
      };
    }
  }

  return {
    isHoliday: false,
    type: null,
    name: '',
    blockAttendance: false,
  };
}
