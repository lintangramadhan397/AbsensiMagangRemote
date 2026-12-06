const DAY_NAMES_ID = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  "Jum'at",
  'Sabtu',
];

/**
 * Parse a YYYY-MM-DD string into a UTC-neutral local Date (noon to avoid DST drift).
 */
function parseIsoDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    return null;
  }
  return dt;
}

/**
 * Format a Date object as YYYY-MM-DD in local time.
 */
function formatIsoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Return Indonesian day name and whether dateStr falls on Senin - Jum'at.
 */
function inspectWeekday(dateStr) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return null;
  const dayIndex = dt.getDay(); // 0=Sun .. 6=Sat
  return {
    date: dateStr,
    dayIndex,
    dayName: DAY_NAMES_ID[dayIndex],
    isWorkday: dayIndex >= 1 && dayIndex <= 5,
  };
}

/**
 * Normalize HH:MM or HH:MM:SS into HH:MM:SS. Returns null if invalid.
 */
function normalizeTime(timeStr) {
  if (typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(trimmed);
  if (!match) return null;
  const [, hh, mm, ss = '00'] = match;
  return `${hh}:${mm}:${ss}`;
}

function timeToMinutes(timeStr) {
  const norm = normalizeTime(timeStr);
  if (!norm) return null;
  const [hh, mm] = norm.split(':').map(Number);
  return hh * 60 + mm;
}

/**
 * Count Monday-Friday workdays between startDate and endDate (inclusive).
 */
function countWorkdaysBetween(startDate, endDate) {
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);
  if (!start || !end || end < start) return 0;
  let count = 0;
  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    const day = cursor.getDay();
    if (day >= 1 && day <= 5) count += 1;
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

/**
 * Add months to a YYYY-MM-DD string safely.
 */
function addMonthsIso(dateStr, months) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return dateStr;
  const target = new Date(dt.getFullYear(), dt.getMonth() + months, dt.getDate(), 12, 0, 0);
  return formatIsoDate(target);
}

/**
 * Return previous weekday (Mon-Fri) relative to dateStr.
 */
function shiftWorkdays(dateStr, deltaDays) {
  const dt = parseIsoDate(dateStr);
  if (!dt) return dateStr;
  const step = deltaDays >= 0 ? 1 : -1;
  let remaining = Math.abs(deltaDays);
  const cursor = new Date(dt.getTime());
  while (remaining > 0) {
    cursor.setDate(cursor.getDate() + step);
    const d = cursor.getDay();
    if (d >= 1 && d <= 5) remaining -= 1;
  }
  return formatIsoDate(cursor);
}

module.exports = {
  DAY_NAMES_ID,
  parseIsoDate,
  formatIsoDate,
  inspectWeekday,
  normalizeTime,
  timeToMinutes,
  countWorkdaysBetween,
  addMonthsIso,
  shiftWorkdays,
};
