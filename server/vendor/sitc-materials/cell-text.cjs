// What a number cell of a booking letter says: a date as a date, "18.0 T" with its unit, a code with its leading zeros.
// This file belongs to the website. Booking assistant 0.8.49 takes the stored number, see docs/assistant-parity.md.
'use strict';
const XLSX = require('./vendor/xlsx.full.min.cjs');
const { SSF } = XLSX;

// Formats that a Chinese Excel stores by their number alone. SheetJS knows the ones that every Excel has.
const yearMonth = 'yyyy"年"m"月"', monthDay = 'm"月"d"日"', time = 'h:mm';
const chinese = {
  27: yearMonth, 28: monthDay, 29: monthDay, 30: 'm-d-yy', 31: 'yyyy"年"m"月"d"日"', 32: time, 33: time, 34: time, 35: time, 36: yearMonth,
  50: yearMonth, 51: monthDay, 52: yearMonth, 53: monthDay, 54: monthDay, 55: time, 57: yearMonth, 58: monthDay,
};
const builtIn = id => chinese[id] || SSF.get_table()[id] || 'General';

// The text to read. Digits that Excel only rounds, groups or writes as 1.8E+04 keep the stored number.
function numberText(stored, format = 'General', date1904 = false) {
  const number = Number(Number(stored).toPrecision(15));
  if (!Number.isFinite(number)) return String(stored);
  // [$-107041E] names a language. SheetJS takes some of these for a currency sign.
  format = format.replace(/\[\$-[\dA-F]+\]/gi, '');
  let shown;
  try {
    const code = format.split(';')[0].replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
    if (number >= 1 && SSF.is_date(format) && /[ye]/i.test(code) && /(?<!d)dd?(?!d)/i.test(code)) {
      const { y, m, d, H, M } = SSF.parse_date_code(number, { date1904 }), two = value => String(value).padStart(2, '0');
      return `${y}-${two(m)}-${two(d)}` + (/h/i.test(code) ? ` ${two(H)}:${two(M)}` : '');
    }
    shown = SSF.format(format, number, { date1904 }).replace(/\s+/g, ' ').trim();
  } catch {
    return String(number);
  }
  return /^[-+(]?\d[\d,]*(?:\.\d*)?(?:E[-+]?\d+)?(?: \d+\/\d+)?\)?$/i.test(shown) && !/^[-+(]?0\d/.test(shown) ? String(number) : shown;
}

function readBook(bytes) {
  // The table of formats is shared with every other user of SheetJS, so it is put back.
  const ids = Object.keys(chinese).map(Number);
  for (const id of ids) SSF.load(chinese[id], id);
  try {
    return XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false });
  } finally {
    for (const id of ids) SSF.load(undefined, id);
  }
}

module.exports = { builtIn, numberText, readBook };
