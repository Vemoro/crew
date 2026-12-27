import { planningHistoryPath } from '../planning-links';
import { first, readDatabaseTime, type Query } from './db';
import { id, requireFormSession } from './forms';
import { requireInput } from './inputs';
import { shiftTimes, ShiftTimeInputError } from './shift-time';

export const actualTimePath = '/dispo/ist-zeit';
const changed = 'Die Einteilung oder ihre Ist-Zeit hat sich geändert. Prüfe den aktuellen Stand.';

export type ActualShiftTime = {
  actual_started: string | null;
  actual_ended: string | null;
  actual_revision: number;
};

export const actualTimeAnchor = (shift: number, person: number) => `istzeit-${shift}-${person}`;

export async function saveActualShiftTime(db: Query, form: FormData, timezone: string, context: string) {
  requireFormSession(form, context, 'Das Formular gehört zu einer früheren Sitzung. Öffne die aktuelle Ist-Zeit erneut.');
  const shift = id(form, 'shift');
  const person = id(form, 'person');
  const revision = id(form, 'actualRevision');
  const now = await readDatabaseTime(db);
  const target = await first<{ event: number; revision: number }>(db, `SELECT s.event,coalesce(a.revision,1) AS revision
    FROM responses r JOIN shifts s ON s.id=r.shift
    LEFT JOIN actual_shift_times a ON a.shift=r.shift AND a.person=r.person
    WHERE r.shift=$1 AND r.person=$2
      AND r.status='assigned' AND r.released_by_dispo=0 AND s.visibility IN ('pool','invite')
      AND s.cancelled_at IS NULL AND s.ends::timestamptz<=$3::timestamptz`, [shift, person, now]);
  requireInput(target, 'Für diese Person ist keine beendete bestätigte Einteilung zur Ist-Zeit-Erfassung verfügbar.');
  requireInput(target.revision === revision, changed);
  const { starts, ends } = shiftTimes(form, timezone);
  if (!/^(?!0000)\d{4}-/.test(starts) || !/^(?!0000)\d{4}-/.test(ends)) {
    throw new ShiftTimeInputError({ starts: 'Prüfe, ob beide Ortszeiten ein gültiges Jahr haben.' });
  }
  if (starts >= ends) throw new ShiftTimeInputError({ ends: 'Das tatsächliche Ende muss nach dem Beginn liegen.' });
  const clock = await first<{ valid: boolean }>(db, 'SELECT $1::timestamptz <= $2::timestamptz AS valid', [ends, now]);
  if (!clock?.valid) throw new ShiftTimeInputError({ ends: 'Das tatsächliche Ende darf nicht in der Zukunft liegen.' });
  const result = await db.query(`INSERT INTO actual_shift_times(shift,person,started,ended,revision) VALUES($1,$2,$3,$4,2)
    ON CONFLICT (shift,person) DO UPDATE SET started=EXCLUDED.started,ended=EXCLUDED.ended,revision=actual_shift_times.revision+1
    WHERE actual_shift_times.revision=$5`, [shift, person, starts, ends, revision]);
  requireInput(result.rowCount === 1, changed);
  return `${planningHistoryPath(target.event)}?schicht=${shift}#${actualTimeAnchor(shift, person)}`;
}
