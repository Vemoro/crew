import { sessionOwner } from './accounts';
import { isCalendarDate } from './calendar';
import { first, type Query } from './db';
import { id } from './forms';
import { InputError, requireInput } from './inputs';

export const unavailableDayPath = '/nicht-verfuegbar';
export type UnavailableProfile = { revision: number; entries: { id: number; day: string }[] };

export class UnavailableDayError extends InputError {
  constructor(message: string, readonly day?: string) { super(message); }
}

export function unavailableProfile(db: Query, person: number, beginning = '0001-01-01') {
  return first<UnavailableProfile>(db, `SELECT p.unavailable_revision AS revision,
    coalesce((SELECT json_agg(json_build_object('id',u.id,'day',to_char(u.day,'YYYY-MM-DD')) ORDER BY u.day)
      FROM unavailable_days u WHERE u.person=p.id AND u.day >= $2::date),'[]'::json) AS entries
    FROM people p WHERE p.id=$1`, [person, beginning]);
}

export async function submitUnavailableDay(db: Query, person: number, session: string, form: FormData, timezone: string) {
  const profile = await first<{ revision: number }>(db, 'SELECT unavailable_revision AS revision FROM people WHERE id=$1 FOR UPDATE', [person]);
  const current = await sessionOwner(db, session);
  requireInput(profile && current?.id === person && current.role === 'staff', 'Bitte melde dich erneut an.');
  if (form.has('unavailableId')) {
    await db.query(`WITH removed AS (DELETE FROM unavailable_days WHERE person=$1 AND id=$2 RETURNING person)
      UPDATE people SET unavailable_revision=unavailable_revision+1 WHERE id IN (SELECT person FROM removed)`, [person, id(form, 'unavailableId')]);
  } else {
    const raw = form.get('day');
    const day = typeof raw === 'string' && isCalendarDate(raw) ? raw : undefined;
    if (form.get('unavailableRevision') !== String(profile.revision))
      throw new UnavailableDayError('Deine Liste hat sich geändert. Prüfe die aktuellen Tage und bestätige deine Eingabe erneut.', day);
    const calendar = await first<{ today: string }>(db, "SELECT to_char(clock_timestamp() AT TIME ZONE $1, 'YYYY-MM-DD') AS today", [timezone]);
    if (!calendar || !day || day < calendar.today)
      throw new UnavailableDayError('Gib ein gültiges Datum ab heute ein.', day);
    await db.query('INSERT INTO unavailable_days (person,day) VALUES ($1,$2) ON CONFLICT (person,day) DO NOTHING', [person, day]);
  }
  return '/#nicht-verfuegbar';
}
