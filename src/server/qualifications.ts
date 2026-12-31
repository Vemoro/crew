import { createHash } from 'node:crypto';
import { first, type Query } from './db';
import { isCalendarDate } from './calendar';
import { EvidenceInputError, QualificationEditError, qualificationName, requireInput } from './inputs';
import { isLegacyQualification, newQualificationName } from './qualification-names';
import { reviewStaffFilter } from './staff-filters';

export interface Qualification {
  id: number; person: number; name: string; valid_until: string; verified: number; revision: number; has_evidence: boolean;
}

export interface QualificationRequest {
  name: string; note: string; state: 'open' | 'submitted' | 'replacement_required' | 'done' | 'withdrawn'; revision: number; pdf_required: boolean;
}

export function hasInvalidQualificationExpiry(value: string) {
  return value !== '' && !isCalendarDate(value);
}

export function qualificationValidThrough(value: string, day: string) {
  return value === '' || (value >= day && !hasInvalidQualificationExpiry(value));
}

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

export function taskRequestKey(context: string, request: Pick<QualificationRequest, 'name' | 'revision' | 'state'>, proofId?: number) {
  if (request.state === 'open') return qualificationRequestKey(context, request);
  if (request.state === 'replacement_required' && proofId !== undefined) return qualificationRequestKey(context, request, proofId);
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
  const request = requests.rows.find(value => taskRequestKey(context, value, existingProof ? target : undefined) === key);
  requireInput(request, qualificationRequestUnavailable);
  if (typeof target === 'string') {
    const name = isLegacyQualification(request.name) ? target : newQualificationName(target);
    requireInput(name === request.name, qualificationRequestUnavailable);
  }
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

async function requireRequestedPdf(db: Query, person: number, name: string, evidence: Buffer | null) {
  if (!evidence && await first(db, `SELECT 1 FROM qualification_requests
    WHERE person=$1 AND name=$2 AND pdf_required AND state IN ('open','submitted','replacement_required')`, [person, name])) {
    throw new EvidenceInputError('Reiche für diese Nachforderung eine neue PDF ein.');
  }
}

async function submitRequest(db: Query, person: number, name: string) {
  await db.query(`UPDATE qualification_requests SET state='submitted' WHERE person=$1 AND name=$2 AND state IN ('open','replacement_required')`, [person, name]);
}

export async function submitQualification(db: Query, person: number, name: string, validUntil: string, evidence: Buffer | null) {
  const requiresReplacement = await first(db, `SELECT 1 FROM qualification_requests
    WHERE person=$1 AND name=$2 AND state='replacement_required'`, [person, name]);
  requireInput(!requiresReplacement, qualificationRequestUnavailable);
  await requirePlace(db, person, name, 'Alle 30 Plätze für Qualifikationen sind belegt oder durch Nachforderungen reserviert.');
  await requireRequestedPdf(db, person, name, evidence);
  const created = await db.query(`INSERT INTO qualifications (id,person,name,valid_until,evidence)
    VALUES (${nextId},$1,$2,$3,$4) ON CONFLICT (person,name) DO NOTHING`, [person, name, validUntil, evidence]);
  if (created.rowCount !== 1) throw new QualificationEditError('Diese Qualifikation ist vorhanden. Wähle am Eintrag „Nachweis bearbeiten“.');
  await submitRequest(db, person, name);
}

export async function replaceQualification(db: Query, person: number, id: number, revision: number, {
  validUntil, evidence, keep, unlimited,
}: { validUntil: string; evidence: Buffer | null; keep: boolean; unlimited: boolean }) {
  const current = await first<Pick<Qualification, 'name' | 'valid_until'>>(db,
    'SELECT name,valid_until FROM qualifications WHERE id=$1 AND revision=$2 AND person=$3 FOR UPDATE', [id, revision, person]);
  if (current) await requireRequestedPdf(db, person, current.name, evidence);
  if (current && hasInvalidQualificationExpiry(current.valid_until) && Boolean(validUntil) === unlimited) {
    throw new EvidenceInputError('Gib ein gültiges Ablaufdatum ein oder wähle ausdrücklich „Unbegrenzt“.', 'validUntil');
  }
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
  const requiresReplacement = !qualificationValidThrough(entry.valid_until, today);
  await db.query(`UPDATE qualification_requests SET state=$3,revision=revision+$4
    WHERE person=$1 AND name=$2 AND state='submitted'`,
    [entry.person, entry.name, requiresReplacement ? 'replacement_required' : 'done', requiresReplacement ? 1 : 0]);
  return entry;
}

export async function requestQualification(db: Query, person: number, name: string, note: string, pdfRequired = false) {
  requireInput(await first(db, `SELECT 1 FROM people WHERE id=$1 AND role='staff' AND status='active' AND access_suspended=0`, [person]),
    'Eine Nachforderung benötigt ein aktives Poolmitglied.');
  await requirePlace(db, person, name, 'Alle 30 Plätze dieses Poolprofils sind belegt oder durch Nachforderungen reserviert.');
  const change = await db.query(`INSERT INTO qualification_requests (person,name,note,state,pdf_required) VALUES ($1,$2,$3,'open',$4)
    ON CONFLICT (person,name) DO UPDATE SET note=excluded.note,state='open',pdf_required=excluded.pdf_required,
      revision=qualification_requests.revision+1
    WHERE qualification_requests.state IN ('done','withdrawn')`, [person, name, note, pdfRequired]);
  requireInput(change.rowCount === 1, 'Für diesen Nachweis läuft bereits eine Nachforderung.');
}

export async function withdrawQualificationRequest(db: Query, person: number, name: string, revision: number) {
  const updated = await db.query(`UPDATE qualification_requests SET state='withdrawn'
    WHERE person=$1 AND name=$2 AND revision=$3 AND state IN ('open','replacement_required')`, [person, name, revision]);
  requireInput(updated.rowCount === 1, 'Die Nachforderung hat sich geändert. Prüfe den aktuellen Stand im Profil.');
}
