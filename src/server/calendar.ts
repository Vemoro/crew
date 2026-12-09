export function localCalendarDate(value: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(value);
}

export function validCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function shiftCalendarDays(starts: string, ends: string, timezone: string) {
  return [localCalendarDate(new Date(starts), timezone), localCalendarDate(new Date(Date.parse(ends) - 1), timezone)] as const;
}
