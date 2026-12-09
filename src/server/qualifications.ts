import { first, rows, type Query } from './db';
import { EvidenceInputError, QualificationEditError, qualificationName, requireInput } from './inputs';

export interface Qualification {
  id: number; person: number; name: string; valid_until: string; verified: number; revision: number; has_evidence: boolean;
}

export interface QualificationRequest { name: string; note: string; state: 'open' | 'submitted' | 'done' | 'withdrawn'; revision: number }

export async function peopleWithQualification(db: Query, label: string, today: string) {
  const name = qualificationName(label);
  if (!name) return undefined;
  if (name.includes('\0')) return new Set<number>();
  const matches = await rows<{ person: number }>(db, `SELECT person FROM qualifications
    WHERE name=$1 AND verified=1 AND (valid_until='' OR valid_until >= $2)`, [name,today]);
  return new Set(matches.map(match => match.person));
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
  await db.query(`UPDATE qualification_requests SET state='submitted' WHERE person=$1 AND name=$2 AND state='open'`, [person, name]);
}

export async function submitQualification(db: Query, person: number, name: string, validUntil: string, evidence: Buffer | null) {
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

export async function reviewQualification(db: Query, id: number, revision: number, verified: number) {
  const entry = await first<Qualification>(db, `UPDATE qualifications SET verified=$1,revision=revision+1
    WHERE id=$2 AND revision=$3 AND verified<>$1 RETURNING person,name`, [verified, id, revision]);
  requireInput(entry, 'Der Nachweis hat sich geändert. Bitte öffne und prüfe den aktuellen Eintrag.');
  if (verified) await db.query(`UPDATE qualification_requests SET state='done'
    WHERE person=$1 AND name=$2 AND state='submitted'`, [entry.person, entry.name]);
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
    WHERE person=$1 AND name=$2 AND revision=$3 AND state='open'`, [person, name, revision]);
  requireInput(updated.rowCount === 1, 'Die Nachforderung hat sich geändert. Prüfe den aktuellen Stand im Profil.');
}
