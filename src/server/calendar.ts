export function localCalendarDate(value: Date, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(value);
}
