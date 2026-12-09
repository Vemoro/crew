import { first, type Query } from './db';
import { field, id } from './forms';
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

interface AdvertisementShift {
  shift_title: string;
  starts: string;
  ends: string;
  available: number;
  cancelled_at: string | null;
}

export const changedAdvertisement = 'Der Anzeigenentwurf wurde inzwischen geändert. Prüfe die aktuelle Fassung.';

export async function advertisementDraft(db: Query, shift: number) {
  const [timing, draft] = await Promise.all([
    first<AdvertisementShift>(db, `SELECT title AS shift_title,starts,ends,greatest(slots - filled, 0) AS available,cancelled_at
      FROM (${shiftQuery} WHERE s.id=$1) AS planning`, [shift]),
    first<AdvertisementDraft>(db, `SELECT title,work,requirements,location,compensation,revision
      FROM advertisement_drafts WHERE shift=$1`, [shift]),
  ]);
  if (!timing) return undefined;
  const eligible = !timing.cancelled_at && timing.starts > new Date().toISOString() && timing.available > 0;
  return { ...timing, draft, eligible };
}

export async function saveAdvertisementDraft(db: Query, shift: number, form: FormData) {
  const current = await advertisementDraft(db, shift);
  requireInput(current?.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
  const revision = form.get('revision') === '0' ? 0 : id(form, 'revision');
  requireInput((current.draft?.revision ?? 0) === revision, changedAdvertisement);
  const values = [shift, field(form, 'title', 120), field(form, 'work', 2000),
    field(form, 'requirements', 1000, false), field(form, 'location', 180), field(form, 'compensation', 200)];
  const saved = revision === 0
    ? await db.query(`INSERT INTO advertisement_drafts (shift,title,work,requirements,location,compensation)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (shift) DO NOTHING`, values)
    : await db.query(`UPDATE advertisement_drafts SET title=$2,work=$3,requirements=$4,location=$5,
        compensation=$6,revision=revision+1 WHERE shift=$1 AND revision=$7`, [...values, revision]);
  requireInput(saved.rowCount === 1, changedAdvertisement);
}
