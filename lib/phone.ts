/**
 * Normalizes a Pakistani mobile/phone number to E.164 (+92XXXXXXXXXX).
 * Accepts: +923001234567, 923001234567, 03001234567, 3001234567 (with spaces/dashes).
 * Returns null if invalid.
 */
export function normalizePakistanPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("92") && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 11) {
    return `+92${digits.slice(1)}`;
  }
  if (digits.length === 10 && digits.startsWith("3")) {
    return `+92${digits}`;
  }
  return null;
}

export function isValidPakistanPhone(phone: string): boolean {
  return /^\+92\d{10}$/.test(phone);
}
