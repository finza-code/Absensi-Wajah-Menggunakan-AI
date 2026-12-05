export const SCHOOL_TIMEZONE = 'Asia/Jakarta';

const wibPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SCHOOL_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function getWIBParts(date: Date = new Date()) {
  const parts = wibPartsFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Returns YYYY-MM-DD in Asia/Jakarta (WIB, UTC+7)
 */
export function getWIBDateString(date: Date = new Date()): string {
  const { year, month, day } = getWIBParts(date);
  return `${year}-${month}-${day}`;
}

/**
 * Returns HH:MM:SS (24-hour, colon-separated) in Asia/Jakarta (WIB, UTC+7)
 */
export function getWIBTimeString(date: Date = new Date()): string {
  const { hour, minute, second } = getWIBParts(date);
  return `${hour}:${minute}:${second}`;
}

/**
 * Returns WIB calendar date metadata for `daysAgo` days before `baseDate`
 */
export function getWIBDayInfo(daysAgo: number, baseDate: Date = new Date()) {
  const target = new Date(baseDate.getTime() - daysAgo * 24 * 60 * 60 * 1000);
  const { year, month, day } = getWIBParts(target);
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const dayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();

  return {
    dateStr: `${year}-${month}-${day}`,
    dayIndex,
    dayOfMonth: d,
    month: m,
  };
}
