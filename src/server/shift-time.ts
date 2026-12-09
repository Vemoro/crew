import { InputError } from './inputs';

interface PlainDateTime {
  equals(other: PlainDateTime): boolean;
  toString(options: { smallestUnit: 'minute' }): string;
  toZonedDateTime(timezone: string, options: { disambiguation: 'earlier' | 'later' }): ZonedDateTime;
}

interface ZonedDateTime {
  epochMilliseconds: number;
  offset: string;
  toPlainDateTime(): PlainDateTime;
}

// Bun provides Temporal; the TypeScript version used here does not yet declare it.
const { Temporal } = globalThis as typeof globalThis & {
  Temporal: {
    PlainDateTime: { from(value: string): PlainDateTime };
    Instant: { from(value: string): { toZonedDateTimeISO(timezone: string): ZonedDateTime } };
  };
};

function possibleTimes(plain: PlainDateTime, timezone: string) {
  const first = plain.toZonedDateTime(timezone, { disambiguation: 'earlier' });
  if (!first.toPlainDateTime().equals(plain)) return [];
  const last = plain.toZonedDateTime(timezone, { disambiguation: 'later' });
  return first.epochMilliseconds === last.epochMilliseconds ? [first] : [first, last];
}

export function localTimeOptions(value: string, timezone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return [];
  let plain: PlainDateTime;
  try { plain = Temporal.PlainDateTime.from(value); } catch (error) {
    if (error instanceof RangeError) return [];
    throw error;
  }
  return possibleTimes(plain, timezone).map(time => ({ instant: new Date(time.epochMilliseconds).toISOString(), offset: time.offset }));
}

export function repeatedTimeOffset(value: string, timezone: string) {
  const time = Temporal.Instant.from(new Date(value).toISOString()).toZonedDateTimeISO(timezone);
  return possibleTimes(time.toPlainDateTime(), timezone).length === 2 ? time.offset : undefined;
}

export function localTimeInput(value: string, timezone: string) {
  return Temporal.Instant.from(value).toZonedDateTimeISO(timezone).toPlainDateTime().toString({ smallestUnit: 'minute' });
}

export type ShiftTimeErrors = Partial<Record<'starts' | 'ends', string>>;

export class ShiftTimeInputError extends InputError {
  constructor(readonly fields: ShiftTimeErrors) { super('Prüfe Beginn und Ende der Schicht.'); }
}

export function shiftTimes(form: FormData, timezone: string) {
  const errors: ShiftTimeErrors = {};
  function resolve(field: 'starts' | 'ends') {
    const raw = form.get(field);
    const options = typeof raw === 'string' ? localTimeOptions(raw.trim(), timezone) : [];
    if (options.length === 1) return options[0].instant;
    if (!options.length) {
      errors[field] = 'Gib eine gültige Ortszeit in der angezeigten Zeitzone ein.';
      return '';
    }
    const choice = options.find(option => option.instant === form.get(field + 'Choice'));
    if (choice) return choice.instant;
    errors[field] = 'Diese Ortszeit kommt zweimal vor. Wähle das gewünschte Vorkommen.';
    return '';
  }
  const starts = resolve('starts');
  const ends = resolve('ends');
  if (!starts || !ends) throw new ShiftTimeInputError(errors);
  return { starts, ends };
}
