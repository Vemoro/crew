import { validCalendarDate } from './calendar';
import { rows, type Query } from './db';
import { InputError } from './inputs';

export type UnavailableDay = { id: number; day: string };
export const unavailableDayPath = '/nicht-verfuegbar';

export class UnavailableDayError extends InputError {
  constructor(message = 'Wähle ein gültiges Datum ab heute.') { super(message); }
}

export function unavailableDays(db: Query, person: number, beginning = '0001-01-01') {
  return rows<UnavailableDay>(db, `SELECT id,to_char(day,'YYYY-MM-DD') AS day
    FROM unavailable_days WHERE person=$1 AND day >= $2::date ORDER BY day`, [person, beginning]);
}

export async function addUnavailableDay(db: Query, person: number, value: unknown, today: string) {
  if (!validCalendarDate(value) || value < today) throw new UnavailableDayError();
  await db.query('INSERT INTO unavailable_days (person,day) VALUES ($1,$2) ON CONFLICT (person,day) DO NOTHING', [person, value]);
}

export async function removeUnavailableDay(db: Query, person: number, id: number) {
  await db.query(`WITH removed AS (
    DELETE FROM unavailable_days WHERE person=$1 AND id=$2 RETURNING person
  ) UPDATE people SET unavailable_revision=unavailable_revision+1 WHERE id IN (SELECT person FROM removed)`, [person, id]);
}
