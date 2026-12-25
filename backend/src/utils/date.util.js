const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Returns calendar date parts (year, month, day, isoDate, formatted) in IST (Asia/Kolkata).
 * Ensures Render/UTC servers roll over to the new day at exactly 12:00 AM IST.
 */
function getDatePartsInIST(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(dateObj);

  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });

  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);

  return {
    year,
    month,
    day,
    isoDate: `${map.year}-${map.month}-${map.day}`,
    formatted: `${map.day}-${map.month}-${map.year}`
  };
}

/**
 * Validates year, month (1-12), and day (1-31) calendar-wise and ensures no future date.
 * Returns { isValid: boolean, error: string | null, isoDate: string }
 */
function validateCalendarDate(year, month, day) {
  const y = parseInt(year, 10);
  const m = parseInt(month, 10);
  const d = parseInt(day, 10);

  if (isNaN(y) || isNaN(m) || isNaN(d)) {
    return { isValid: false, error: 'Invalid date values' };
  }

  if (y < 1900 || y > 2100) {
    return { isValid: false, error: `Year ${y} is out of valid range (1900-2100)` };
  }

  if (m < 1 || m > 12) {
    return { isValid: false, error: `Invalid month (${m}). Month must be between 1 and 12.` };
  }

  // Days in month: new Date(y, m, 0).getDate() gives exact days in month m
  const daysInMonth = new Date(y, m, 0).getDate();
  const mName = monthNames[m - 1];

  if (d < 1 || d > daysInMonth) {
    return {
      isValid: false,
      error: `Invalid date: ${mName} ${y} only has ${daysInMonth} days (got ${d}).`
    };
  }

  const isoDate = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  // Always compare against today's date in IST (Asia/Kolkata), never server UTC
  const today = getDatePartsInIST(new Date());

  if (isoDate > today.isoDate) {
    return {
      isValid: false,
      error: 'Future dates are not allowed.',
      isoDate
    };
  }

  return { isValid: true, error: null, isoDate };
}

exports.getDatePartsInIST = getDatePartsInIST;
exports.validateCalendarDate = validateCalendarDate;

exports.extractMonthYear = (date) => {
  if (typeof date === 'string') {
    const match = date.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) {
      const v = validateCalendarDate(match[1], match[2], match[3]);
      if (!v.isValid) {
        throw new Error(v.error);
      }
      return {
        month: parseInt(match[2], 10),
        year: parseInt(match[1], 10)
      };
    }
  }

  const d = new Date(date);

  // Invalid date protection
  if (isNaN(d.getTime())) {
    throw new Error('Invalid date format');
  }

  const inputParts = getDatePartsInIST(d);
  const today = getDatePartsInIST(new Date());

  if (inputParts.isoDate > today.isoDate) {
    throw new Error('Future dates are not allowed.');
  }

  return {
    month: inputParts.month,
    year: inputParts.year
  };
};

