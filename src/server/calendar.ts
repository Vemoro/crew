export function localCalendarDate(value: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(value);
}

export function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
