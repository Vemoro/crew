import { first, type Query } from './db';
import { field, id, multilineField } from './forms';
import { requireInput } from './inputs';
import { shiftQuery } from './planning';

interface AdvertisementDraft {
  title: string;
  work: string;
  requirements: string;
  location: string;
  compensation: string;
  revision: number;
}

export interface AdvertisementShift {
  shift_title: string;
  starts: string;
  ends: string;
  available: number;
  eligible: boolean;
  draft: AdvertisementDraft | null;
}

export const changedAdvertisement = 'Der Anzeigenentwurf wurde inzwischen geändert. Prüfe die aktuelle Fassung.';

export const advertisementDraftQuery = `SELECT planning.title AS shift_title,planning.starts,planning.ends,
    greatest(planning.slots-planning.filled,0) AS available,
    planning.cancelled_at IS NULL AND planning.starts::timestamptz>clock_timestamp() AND planning.filled<planning.slots AS eligible,
    (SELECT row_to_json(draft) FROM (
      SELECT title,work,requirements,location,compensation,revision FROM advertisement_drafts WHERE shift=$1
    ) draft) AS draft FROM (${shiftQuery} WHERE s.id=$1) planning`;

export async function advertisementDraft(db: Query, shift: number) {
  const entry = await first<AdvertisementShift>(db, advertisementDraftQuery, [shift]);
  return entry && { ...entry, draft: entry.draft ?? undefined };
}

export async function saveAdvertisementDraft(db: Query, shift: number, form: FormData) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const current = await advertisementDraft(db, shift);
  requireInput(current?.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
  const revision = form.get('revision') === '0' ? 0 : id(form, 'revision');
  requireInput((current.draft?.revision ?? 0) === revision, changedAdvertisement);
  const values = [shift, field(form, 'title', 120), multilineField(form, 'work', 2000),
    multilineField(form, 'requirements', 1000, false), field(form, 'location', 180), field(form, 'compensation', 200)];
  const saved = revision === 0
    ? await db.query(`INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
        SELECT id,$2,$3,$4,$5,$6 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp()
        ON CONFLICT (shift) DO NOTHING`, values)
    : await db.query(`UPDATE advertisement_drafts SET title=$2,work=$3,requirements=$4,location=$5,
        compensation=$6,revision=revision+1 WHERE shift=$1 AND revision=$7
        AND EXISTS (SELECT 1 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp())`, [...values, revision]);
  if (!saved.rowCount) requireInput((await advertisementDraft(db, shift))?.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
  requireInput(saved.rowCount === 1, changedAdvertisement);
}
