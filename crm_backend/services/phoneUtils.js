/**
 * Normalize phone numbers to canonical digits / E.164-friendly form.
 * For 10-digit Indian numbers, prepends +91. Preserves existing country code.
 */
function normalizePhone(rawPhone) {
  if (!rawPhone) return '';
  const trimmed = String(rawPhone).trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return trimmed.startsWith('+') ? `+${digits}` : `+${digits}`;
}

function phoneDigits(rawPhone) {
  return String(rawPhone || '').replace(/\D/g, '');
}

function phoneLast10(rawPhone) {
  const d = phoneDigits(rawPhone);
  return d.length > 10 ? d.slice(-10) : d;
}

module.exports = { normalizePhone, phoneDigits, phoneLast10 };
