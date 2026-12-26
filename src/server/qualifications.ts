import { createHash } from 'node:crypto';
import { first, type Query } from './db';
import { EvidenceInputError, QualificationEditError, qualificationName, requireInput } from './inputs';
import { reviewStaffFilter } from './staff-filters';

export interface Qualification {
  id: number; person: number; name: string; valid_until: string; verified: number; revision: number; has_evidence: boolean;
}

export interface QualificationRequest { name: string; note: string; state: 'open' | 'submitted' | 'replacement_required' | 'done' | 'withdrawn'; revision: number }

export const qualificationRequestUnavailable = 'Diese Nachforderung ist nicht mehr verfügbar.';
const replacementRequestPrefix = 'ersatz-';

export function isReplacementRequestKey(key?: string) {
  return Boolean(key?.startsWith(replacementRequestPrefix));
}

export function qualificationReviewLocation({ id, person }: Pick<Qualification, 'id' | 'person'>, filter?: FormDataEntryValue | null) {
  const params = new URLSearchParams({ profil:String(person), nachweis:String(id) });
  const staffFilter = reviewStaffFilter(filter);
  if (staffFilter) params.set('personalfilter',staffFilter);
  return `/dispo?${params}#nachweis-${id}`;
}

export function qualificationRequestKey(context: string, request: Pick<QualificationRequest, 'name' | 'revision'>, replacementId?: number) {
  const binding: Array<string | number> = [context, request.name, request.revision];
  if (replacementId !== undefined) binding.push(replacementId);
  const digest = createHash('sha256').update('crew-request-name\0').update(JSON.stringify(binding)).digest('hex');
  return replacementId === undefined ? digest : replacementRequestPrefix + digest;
}

export async function requireQualificationRequest(db: Query, person: number, target: string | number,
  context: FormDataEntryValue | null, key: FormDataEntryValue | null) {
  requireInput(typeof context === 'string' && typeof key === 'string', qualificationRequestUnavailable);
  const existingProof = typeof target === 'number';
  const name = existingProof ? '(SELECT name FROM qualifications WHERE id=$2 AND person=$1)' : 'ANY($2::text[])';
  const candidates = existingProof ? target : [target, qualificationName(target)];
  const requests = await db.query<Pick<QualificationRequest, 'name' | 'revision' | 'state'>>(`SELECT name,revision,state
    FROM qualification_requests WHERE person=$1 AND name=${name}
    AND (state='open' OR ($3::boolean AND state='replacement_required'))`, [person, candidates, existingProof]);
  const request = requests.rows.find(value => qualificationRequestKey(context, value,
    value.state === 'replacement_required' && existingProof ? target : undefined) === key);
  requireInput(request, qualificationRequestUnavailable);
  return request.name;
}

const nextId = `(SELECT greatest(coalesce((SELECT max(id) FROM qualifications),0),greatest)+1
  FROM erased_ids WHERE kind='qualifications')`;

async function requirePlace(db: Query, person: number, name: string, message: string) {
  const count = await first<{ total: number; existing: number }>(db, `SELECT count(*)::int AS total,
    (count(*) FILTER (WHERE name=$1))::int AS existing FROM (
      SELECT name FROM qualifications WHERE person=$2
      UNION SELECT name FROM qualification_requests WHERE person=$2 AND state='open'
    ) AS reserved`, [name, person]);
  requireInput(count && (count.existing || count.total < 30), message);
}

async function submitRequest(db: Query, person: number, name: string) {
  await db.query(`UPDATE qualification_requests SET state='submitted' WHERE person=$1 AND name=$2 AND state IN ('open','replacement_required')`, [person, name]);
}

export async function submitQualification(db: Query, person: number, name: string, validUntil: string, evidence: Buffer | null) {
  const requiresReplacement = await first(db, `SELECT 1 FROM qualification_requests
    WHERE person=$1 AND name=$2 AND state='replacement_required'`, [person, name]);
  requireInput(!requiresReplacement, qualificationRequestUnavailable);
  await requirePlace(db, person, name, 'Alle 30 Plätze für Qualifikationen sind belegt oder durch Nachforderungen reserviert.');
  const created = await db.query(`INSERT INTO qualifications (id,person,name,valid_until,evidence)
    VALUES (${nextId},$1,$2,$3,$4) ON CONFLICT (person,name) DO NOTHING`, [person, name, validUntil, evidence]);
  if (created.rowCount !== 1) throw new QualificationEditError('Diese Qualifikation ist vorhanden. Wähle am Eintrag „Nachweis bearbeiten“.');
  await submitRequest(db, person, name);
}

export async function replaceQualification(db: Query, person: number, id: number, revision: number,
  validUntil: string, evidence: Buffer | null, keep: boolean) {
  const changed = await first<{ name: string }>(db, `UPDATE qualifications
    SET valid_until=$1,evidence=CASE WHEN $6 THEN evidence ELSE $2 END,verified=0,revision=revision+1
    WHERE id=$3 AND revision=$4 AND person=$5
    AND CASE WHEN $6 THEN evidence IS NOT NULL ELSE ($2::bytea IS NOT NULL OR evidence IS NULL) END RETURNING name`,
  [validUntil, evidence, id, revision, person, keep]);
  if (!changed) {
    if (!keep && !evidence && await first(db, 'SELECT 1 FROM qualifications WHERE id=$1 AND revision=$2 AND person=$3 AND evidence IS NOT NULL',
      [id, revision, person])) throw new EvidenceInputError('Wähle eine neue PDF oder bestätige, dass du die vorhandene PDF behältst.');
    throw new QualificationEditError('Der Nachweis hat sich geändert. Öffne den aktuellen Nachweis erneut.');
  }
  await submitRequest(db, person, changed.name);
}

export async function reviewQualification(db: Query, id: number, revision: number, verified: number, today: string) {
  const entry = await first<Pick<Qualification, 'id' | 'person' | 'name' | 'valid_until'>>(db, `UPDATE qualifications SET verified=$1,revision=revision+1
    WHERE id=$2 AND revision=$3 AND verified<>$1 RETURNING id,person,name,valid_until`, [verified, id, revision]);
  requireInput(entry, 'Der Nachweis hat sich geändert. Bitte öffne und prüfe den aktuellen Eintrag.');
  if (!verified) return entry;
  const expired = Boolean(entry.valid_until && entry.valid_until < today);
  await db.query(`UPDATE qualification_requests SET state=$3,revision=revision+$4
    WHERE person=$1 AND name=$2 AND state='submitted'`,
    [entry.person, entry.name, expired ? 'replacement_required' : 'done', expired ? 1 : 0]);
  return entry;
}

export async function requestQualification(db: Query, person: number, name: string, note: string) {
  requireInput(await first(db, `SELECT 1 FROM people WHERE id=$1 AND role='staff' AND status='active' AND access_suspended=0`, [person]),
    'Eine Nachforderung benötigt ein aktives Poolmitglied.');
  await requirePlace(db, person, name, 'Alle 30 Plätze dieses Poolprofils sind belegt oder durch Nachforderungen reserviert.');
  const change = await db.query(`INSERT INTO qualification_requests (person,name,note,state) VALUES ($1,$2,$3,'open')
    ON CONFLICT (person,name) DO UPDATE SET note=excluded.note,state='open',revision=qualification_requests.revision+1
    WHERE qualification_requests.state IN ('done','withdrawn')`, [person, name, note]);
  requireInput(change.rowCount === 1, 'Für diesen Nachweis läuft bereits eine Nachforderung.');
}

export async function withdrawQualificationRequest(db: Query, person: number, name: string, revision: number) {
  const updated = await db.query(`UPDATE qualification_requests SET state='withdrawn'
    WHERE person=$1 AND name=$2 AND revision=$3 AND state IN ('open','replacement_required')`, [person, name, revision]);
  requireInput(updated.rowCount === 1, 'Die Nachforderung hat sich geändert. Prüfe den aktuellen Stand im Profil.');
}
