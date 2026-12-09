import { first, type Query } from './db';
import { id } from './forms';
import { requireInput } from './inputs';
import { shiftTimes, ShiftTimeInputError } from './shift-time';

export const actualTimePath = '/dispo/ist-zeit';
export const changedActualTime = 'Die Einteilung oder ihre Ist-Zeit hat sich geändert. Prüfe den aktuellen Stand.';

export type ActualShiftTime = {
  actual_started: string | null;
  actual_ended: string | null;
  actual_revision: number;
};

export async function saveActualShiftTime(db: Query, form: FormData, timezone: string) {
  const shift = id(form, 'shift');
  const person = id(form, 'person');
  const revision = id(form, 'actualRevision');
  const now = new Date().toISOString();
  const eligible = await first(db, `SELECT 1 FROM responses r JOIN shifts s ON s.id=r.shift
    WHERE s.id=$1 AND r.person=$2 AND r.actual_revision=$3 AND r.status='assigned'
    AND r.released_by_dispo=0 AND s.visibility IN ('pool','invite') AND s.cancelled_at IS NULL AND s.ends<=$4`,
  [shift, person, revision, now]);
  requireInput(eligible, changedActualTime);
  const { starts, ends } = shiftTimes(form, timezone);
  if (!/^\d{4}-/.test(starts)) throw new ShiftTimeInputError({ starts: 'Gib eine gültige Ortszeit mit vierstelliger Jahreszahl ein.' });
  if (Date.parse(ends) > Date.parse(now)) throw new ShiftTimeInputError({ ends: 'Das tatsächliche Ende darf nicht in der Zukunft liegen.' });
  if (starts >= ends) throw new ShiftTimeInputError({ ends: 'Das tatsächliche Ende muss nach dem Beginn liegen.' });
  const result = await db.query(`UPDATE responses r SET actual_started=$1,actual_ended=$2,actual_revision=actual_revision+1
    WHERE r.shift=$3 AND r.person=$4 AND r.actual_revision=$5`, [starts, ends, shift, person, revision]);
  requireInput(result.rowCount === 1, changedActualTime);
  return `/dispo#istzeit-${shift}-${person}`;
}
