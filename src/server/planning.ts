import { first, rows, type Query } from './db';
import { localCalendarDate } from './calendar';
import { qualificationValidThrough } from './qualifications';
import { normalizeLineEndings } from './forms';
import { FormFieldError, InterestAnswerCountError, InterestAnswerError, maxInterestAnswerLength, requireInput, ShiftStartedError } from './inputs';
import type { ProfileStatus } from './auth';
import { activeAdvertisedShift, closePublicAdvertisements, publicAdvertisementOpen } from './public-advertisements';

export type Timing = 'apply' | 'assign';
export type ReplyStatus = 'interested' | 'assigned' | 'withdrawn';

export interface CrewEvent {
  id: number;
  title: string;
  location: string;
  reference: string;
  instructions: string;
  revision: number;
}

export interface Shift {
  id: number;
  event: number;
  title: string;
  starts: string;
  ends: string;
  slots: number;
  cents: number;
  requirements: string;
  questions: string;
  visibility: 'draft' | 'pool' | 'invite';
  cancelled_at: string | null;
  placement_revision: number;
  anonymous_assigned: number;
  event_title: string;
  location: string;
  instructions: string;
  filled: number;
}

export interface Reply {
  shift: number;
  person: number;
  status: ReplyStatus;
  answers: string;
  revision: number;
  released_by_dispo: number;
  withdrawn_from: 'assigned' | 'interested' | null;
}

export interface Requirement { name: string; timing: Timing }
type VerifiedQualification = { name: string; valid_until: string };

export const shiftEventTitle = 'coalesce(s.locked_event_title,e.title) AS event_title';

export const shiftsFrom = (source: 'shifts' | 'selected_shifts') => `
  SELECT s.*,${shiftEventTitle},coalesce(s.locked_location,e.location) AS location,
    coalesce(s.locked_instructions,e.instructions) AS instructions,
    s.anonymous_assigned+(SELECT count(*)::integer FROM responses r WHERE r.shift=s.id AND r.status='assigned') AS filled
  FROM ${source} s JOIN events e ON e.id=s.event
`;

export const shiftQuery = shiftsFrom('shifts');

export interface OverviewShift extends Shift {
  starts_in_future: boolean;
  ends_in_future: boolean;
}

export interface PortalShift extends OverviewShift {
  reply_status: ReplyStatus | null;
  reply_revision: number | null;
  released_by_dispo: number | null;
  offered: boolean;
  closed_invitation: boolean;
  assignment_detail_visible: boolean;
  declined: boolean;
}

interface PortalShiftDetail extends Shift {
  invitation: string | null;
  declined: boolean;
  reply: Reply | null;
  running: boolean;
  conflicts: AssignmentConflict[];
}

export function portalShiftDetail(db: Query, shift: number, person: number, readingTime?: string) {
  return first<PortalShiftDetail>(db, `WITH reading AS (SELECT coalesce($3::timestamptz,statement_timestamp()) AS at)
    SELECT s.*,i.attempt AS invitation,i.declined_at IS NOT NULL AS declined,row_to_json(r) AS reply,
    s.starts::timestamptz<=reading.at AS running,
    coalesce((SELECT json_agg(conflict ORDER BY conflict.starts,conflict.id)
      FROM (SELECT planned.id,planned.title,planned.starts,planned.ends,
        coalesce(planned.locked_event_title,(SELECT title FROM events WHERE id=planned.event)) AS event_title
        ${assignmentOverlapQuery('s.ends', 's.starts')}
        AND booked.person=$2 AND booked.released_by_dispo=0 AND planned.id<>s.id AND planned.visibility<>'draft'
        AND s.starts::timestamptz>reading.at AND r.status IS DISTINCT FROM 'assigned' AND i.declined_at IS NULL
      ) conflict),'[]'::json) AS conflicts
    FROM (${shiftQuery}) s CROSS JOIN reading
    LEFT JOIN responses r ON r.shift=s.id AND r.person=$2
    LEFT JOIN invitations i ON s.visibility='invite' AND i.shift=s.id AND i.person=$2
    WHERE s.id=$1 AND s.cancelled_at IS NULL AND (s.visibility='pool' OR i.shift IS NOT NULL)
      AND (s.starts::timestamptz>reading.at OR (
        s.ends::timestamptz>reading.at AND r.status='assigned' AND r.released_by_dispo=0 AND i.declined_at IS NULL
      ))`, [shift,person,readingTime ?? null]);
}

export const assignmentOverlapWindow = (endExpression: string, startExpression: string) =>
  `planned.cancelled_at IS NULL AND planned.starts<${endExpression} AND planned.ends>${startExpression}`;
const assignmentOverlapQuery = (endExpression: string, startExpression: string) => `FROM responses booked JOIN shifts planned ON planned.id=booked.shift
  WHERE booked.status='assigned' AND ${assignmentOverlapWindow(endExpression, startExpression)}`;
export const assignmentOverlapNotice = 'Die Person ist zeitgleich bereits eingeteilt.';

export type AssignmentConflict = Pick<Shift, 'id' | 'title' | 'starts' | 'ends' | 'event_title'>;

export function overlappingAssignments(shift: Shift, assignments: PortalShift[]) {
  return assignments.filter(assigned => assigned.id !== shift.id && assigned.visibility !== 'draft'
    && assigned.starts < shift.ends && assigned.ends > shift.starts);
}

export async function missingRequirements(db: Query, shift: Shift, person: number, timezone: string) {
  const verified = await rows<VerifiedQualification>(db,
    'SELECT name,valid_until FROM qualifications WHERE person=$1 AND verified=1', [person]);
  return missingRequirementsForShift(shift, verified, timezone);
}

export function missingRequirementsForShift(shift: Shift, verified: VerifiedQualification[], timezone: string) {
  const lastDay = localCalendarDate(new Date(Date.parse(shift.ends) - 1), timezone);
  return (JSON.parse(shift.requirements) as Requirement[])
    .filter(requirement => !verified.some(q => q.name === requirement.name && qualificationValidThrough(q.valid_until, lastDay)));
}

export async function missingQualifications(db: Query, shift: Shift, person: number, timing: Timing, timezone: string) {
  return (await missingRequirements(db, shift, person, timezone))
    .filter(requirement => timing === 'assign' || requirement.timing === 'apply')
    .map(requirement => requirement.name);
}

export async function shiftAccess(db: Query, shift: Shift, person: number): Promise<{ invitation?: string; declined?: boolean } | undefined> {
  if (shift.cancelled_at) return;
  if (shift.visibility === 'pool') return {};
  if (shift.visibility === 'invite') {
    return first(db, 'SELECT attempt AS invitation,declined_at IS NOT NULL AS declined FROM invitations WHERE shift=$1 AND person=$2', [shift.id, person]);
  }
}

export const changedInterest = 'Die Rückmeldung hat sich geändert. Bitte öffne die Schichtdetails erneut.';
export const changedInvitation = 'Die Einladung hat sich geändert. Bitte öffne die Schichtdetails erneut.';
export const invitationDeclined = 'Du hast diese Einladung bereits abgelehnt.';
const invitationAttempt = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const shiftForDecision = `SELECT current_shift.*, starts::timestamptz<=clock_timestamp() AS started
  FROM (${shiftQuery}) current_shift WHERE id=$1`;

function sameInterestAnswers(saved: string, answers: string[]) {
  let values: unknown;
  try { values = JSON.parse(saved); }
  catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  return Array.isArray(values) && values.length === answers.length &&
    values.every((value, index) => typeof value === 'string' && normalizeLineEndings(value) === answers[index]);
}

export async function respond(db: Query, shiftId: number, person: number, revision: number, answers: string[], timezone: string,
  invitation: FormDataEntryValue | null, advertisement?: string) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shiftId]);
  await db.query('SELECT id FROM people WHERE id=$1 FOR KEY SHARE', [person]);
  await db.query('SELECT shift FROM responses WHERE shift=$1 AND person=$2 FOR UPDATE', [shiftId, person]);
  const unavailable = 'Die Anzeige ist nicht mehr verfügbar. Öffne bei Bedarf die aktuelle Schicht im Personalportal.';
  requireInput(!advertisement || (await activeAdvertisedShift(db, advertisement))?.shift === shiftId, unavailable);
  const shift = await first<Shift & { started: boolean }>(db, shiftForDecision, [shiftId]);
  const access = shift && await shiftAccess(db, shift, person);
  requireInput(shift && access, 'Der Einsatz ist nicht verfügbar.');
  requireInput(!access.invitation || access.invitation === invitation, changedInvitation);
  requireInput(!access.declined, invitationDeclined);
  const current = await first<Reply>(db, 'SELECT * FROM responses WHERE shift=$1 AND person=$2', [shiftId, person]);
  const normalizedAnswers = answers.map(normalizeLineEndings);
  const replay = current?.status === 'interested' && current.revision === revision + 1 && sameInterestAnswers(current.answers, normalizedAnswers);
  if (!replay && shift.started) throw new ShiftStartedError();
  requireInput(replay || (current ? current.status === 'withdrawn' && current.revision === revision : revision === 0), changedInterest);
  requireInput((await missingQualifications(db, shift, person, 'apply', timezone)).length === 0,
    'Für diese Bewerbung fehlen geprüfte Qualifikationen.');
  if (replay) return;
  const questions = JSON.parse(shift.questions) as string[];
  const answerError = 'Bitte beantworte alle Fragen mit höchstens 2.000 Zeichen pro Antwort.';
  if (normalizedAnswers.length !== questions.length) throw new InterestAnswerCountError(answerError);
  const invalid = normalizedAnswers.findIndex(answer => !answer || answer.length > maxInterestAnswerLength);
  if (invalid >= 0) throw new InterestAnswerError(answerError, invalid);
  const updated = await db.query(`INSERT INTO responses (shift,person,status,answers)
    SELECT id,$2,'interested',$3 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp()
    AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM public_advertisements p JOIN shifts s ON s.id=p.shift
      WHERE p.reference=$5 AND p.shift=shifts.id AND ${publicAdvertisementOpen}))
    ON CONFLICT (shift,person) DO UPDATE SET status='interested',answers=excluded.answers,revision=responses.revision+1,released_by_dispo=0,withdrawn_from=NULL
    WHERE responses.status='withdrawn' AND responses.revision=$4`, [shiftId, person, JSON.stringify(normalizedAnswers), revision, advertisement ?? null]);
  if (!updated.rowCount) {
    requireInput(!advertisement || (await activeAdvertisedShift(db, advertisement))?.shift === shiftId, unavailable);
    throw new ShiftStartedError();
  }
}

const changedPlacement = 'Die Besetzung hat sich geändert. Prüfe die aktuelle Belegung und bestätige erneut.';
export const shiftCapacityPath = '/dispo/platzanzahl';

export async function correctShiftCapacity(db: Query, shiftId: number, revision: number, slots: number) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shiftId]);
  const shift = await first<Shift & { started: boolean }>(db, shiftForDecision, [shiftId]);
  requireInput(shift && !shift.cancelled_at && (shift.visibility === 'pool' || shift.visibility === 'invite'),
    'Die Platzanzahl dieser Schicht kann nicht mehr geändert werden.');
  if (shift.started) throw new ShiftStartedError();
  requireInput(shift.placement_revision === revision, changedPlacement);
  if (slots < shift.filled) throw new FormFieldError('Die Platzanzahl darf nicht unter der bestätigten Belegung liegen.', 'slots');
  if (slots === shift.slots) return;
  const saved = await db.query(`UPDATE shifts SET slots=$2,placement_revision=placement_revision+1
    WHERE id=$1 AND starts::timestamptz>clock_timestamp()`, [shiftId, slots]);
  if (!saved.rowCount) throw new ShiftStartedError();
  if (slots === shift.filled) await closePublicAdvertisements(db, shiftId, 'filled');
}

export async function assign(db: Query, shiftId: number, person: number, revision: number, timezone: string, placementRevision: number | undefined) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shiftId]);
  await db.query('SELECT shift FROM responses WHERE shift=$1 AND person=$2 FOR UPDATE', [shiftId, person]);
  const shift = await first<Shift & { started: boolean }>(db, shiftForDecision, [shiftId]);
  const response = await first<Reply & {person_status: ProfileStatus; access_suspended: number}>(db,
    `SELECT r.*,p.status AS person_status,p.access_suspended FROM responses r JOIN people p ON p.id=r.person
    WHERE r.shift=$1 AND r.person=$2`, [shiftId, person]);
  requireInput(response?.revision === revision, 'Die Bewerbung hat sich geändert. Bitte prüfe die aktuelle Rückmeldung.');
  requireInput(shift && !shift.cancelled_at, 'Die Schicht steht nicht mehr zur Besetzung bereit.');
  if (response.status === 'assigned') return;
  requireInput(response.status === 'interested' && response.person_status === 'active' && !response.access_suspended
    && await shiftAccess(db, shift, person), 'Es liegt keine gültige Einsatzbewerbung vor.');
  if (shift.started) throw new ShiftStartedError();
  requireInput(shift.placement_revision === placementRevision, changedPlacement);
  requireInput(shift.filled < shift.slots, 'Alle Plätze sind bereits besetzt.');
  const missing = await missingQualifications(db, shift, person, 'assign', timezone);
  requireInput(!missing.length, 'Fehlende geprüfte Qualifikationen: ' + missing.join(', '));
  requireInput(!await first(db, 'SELECT 1 ' + assignmentOverlapQuery('$2', '$3') + ' AND booked.person=$1',
    [person, shift.ends, shift.starts]), assignmentOverlapNotice);
  const assigned = await db.query(`WITH changed AS (
    UPDATE responses SET status='assigned' WHERE shift=$1 AND person=$2
    AND EXISTS (SELECT 1 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp())
    RETURNING shift,person
  ) INSERT INTO placement_decisions (shift,person,decision) SELECT shift,person,'assigned' FROM changed`, [shiftId, person]);
  if (!assigned.rowCount) throw new ShiftStartedError();
  await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shiftId]);
  if (shift.filled + 1 >= shift.slots) await closePublicAdvertisements(db, shiftId, 'filled');
}

export async function correctEvent(db: Query, event: number, revision: number, { title, location, instructions }: Pick<CrewEvent, 'title' | 'location' | 'instructions'>) {
  const previous = await first<CrewEvent>(db, 'SELECT * FROM events WHERE id=$1 FOR UPDATE', [event]);
  requireInput(previous?.revision === revision, 'Der Einsatz hat sich geändert. Bitte öffne die aktuellen Angaben.');
  const unlocked = 'locked_event_title IS NULL OR locked_location IS NULL';
  await db.query(`SELECT id FROM shifts WHERE event=$1 AND (${unlocked}) ORDER BY id FOR UPDATE`, [event]);
  await db.query(`WITH correction AS MATERIALIZED (SELECT clock_timestamp() AS at)
    UPDATE shifts SET locked_event_title=coalesce(locked_event_title,$1),
      locked_location=coalesce(locked_location,$2),
      locked_instructions=CASE WHEN locked_location IS NULL THEN $3 ELSE locked_instructions END
    FROM correction WHERE event=$4 AND (${unlocked}) AND (starts::timestamptz<=correction.at OR cancelled_at IS NOT NULL)`,
  [previous.title, previous.location, previous.instructions, event]);
  if (location !== previous.location) await db.query(`UPDATE shifts SET calendar_updated_at=clock_timestamp()
    WHERE event=$1 AND locked_location IS NULL AND cancelled_at IS NULL`, [event]);
  await db.query('UPDATE events SET title=$1,location=$2,instructions=$3,revision=revision+1 WHERE id=$4', [title, location, instructions, event]);
}

export async function cancelShift(db: Query, shift: number, revision: number) {
  // Prüfe die Uhr erst nach einer möglichen Wartezeit auf die Zeilensperre.
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const result = await db.query(`WITH decision AS MATERIALIZED (SELECT clock_timestamp() AS at)
    UPDATE shifts SET cancelled_at=to_char(decision.at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      placement_revision=placement_revision+1 FROM decision
    WHERE id=$1 AND placement_revision=$2 AND starts::timestamptz>decision.at AND cancelled_at IS NULL`, [shift, revision]);
  if (result.rowCount === 1) {
    await db.query('UPDATE events SET revision=revision+1 WHERE id=(SELECT event FROM shifts WHERE id=$1)', [shift]);
    await closePublicAdvertisements(db, shift, 'cancelled');
    return;
  }
  const current = await first<Shift>(db, 'SELECT * FROM shifts WHERE id=$1', [shift]);
  requireInput(current?.cancelled_at && current.placement_revision === revision+1,
    'Die Schicht hat sich geändert oder bereits begonnen. Bitte prüfe den aktuellen Stand.');
}

export async function inviteToShift(db: Query, shift: number, person: number, revision: number) {
  const unavailable = 'Eine Einladung benötigt eine offene Einladungsschicht und ein aktives Poolmitglied.';
  const locked = await first(db, `SELECT s.id FROM shifts s CROSS JOIN people p
    WHERE s.id=$1 AND p.id=$2 FOR UPDATE OF s FOR SHARE OF p`, [shift, person]);
  requireInput(locked, unavailable);
  const open = await first<{ placement_revision: number; invited: boolean }>(db, `SELECT placement_revision,
    EXISTS (SELECT 1 FROM invitations WHERE shift=$1 AND person=$2) AS invited
    FROM shifts WHERE id=$1 AND visibility='invite' AND cancelled_at IS NULL AND starts::timestamptz>clock_timestamp()
    AND EXISTS (SELECT 1 FROM people WHERE id=$2 AND role='staff' AND status='active' AND access_suspended=0)`,
  [shift, person]);
  requireInput(open, unavailable);
  if (open.invited) return;
  requireInput(open.placement_revision === revision, 'Die Schicht hat sich geändert. Öffne den Einladungsdialog erneut.');
  const result = await db.query(`INSERT INTO invitations (shift,person)
    SELECT id,$2 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp()`, [shift, person]);
  requireInput(result.rowCount === 1, 'Die Einladungsschicht ist nicht mehr offen.');
  await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shift]);
}

export async function withdrawInvitation(db: Query, shift: number, person: number, attempt: FormDataEntryValue | null) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const current = await first<{ attempt: string }>(db, 'SELECT attempt FROM invitations WHERE shift=$1 AND person=$2 FOR UPDATE', [shift, person]);
  const open = await first(db, `SELECT 1 FROM shifts WHERE id=$1 AND visibility='invite' AND cancelled_at IS NULL
    AND starts::timestamptz>clock_timestamp()`, [shift]);
  requireInput(open, 'Die Einladungsschicht ist nicht mehr offen.');
  const conflict = 'Die Einladung hat sich geändert oder wurde bereits beantwortet oder abgelehnt. Prüfe den aktuellen Stand an der Schicht.';
  requireInput(typeof attempt === 'string' && invitationAttempt.test(attempt), conflict);
  if (!current) return;
  requireInput(current.attempt === attempt, conflict);
  const deleted = await db.query(`DELETE FROM invitations WHERE shift=$1 AND person=$2 AND attempt=$3 AND declined_at IS NULL
    AND EXISTS (SELECT 1 FROM shifts WHERE id=$1 AND cancelled_at IS NULL AND starts::timestamptz>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM responses WHERE shift=$1 AND person=$2)`, [shift, person, attempt]);
  requireInput(deleted.rowCount === 1, conflict);
  await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shift]);
}

export async function declineInvitation(db: Query, shift: number, person: number, attempt: FormDataEntryValue | null) {
  requireInput(typeof attempt === 'string' && invitationAttempt.test(attempt), changedInvitation);
  const locked = await first(db, `SELECT i.attempt FROM shifts s JOIN invitations i ON i.shift=s.id
    WHERE s.id=$1 AND i.person=$2 AND i.attempt=$3 FOR UPDATE OF s,i`, [shift, person, attempt]);
  requireInput(locked, changedInvitation);
  const current = await first<{ declined: boolean }>(db, `SELECT declined_at IS NOT NULL AS declined FROM invitations i
    JOIN shifts s ON s.id=i.shift WHERE i.shift=$1 AND i.person=$2 AND i.attempt=$3
    AND s.visibility='invite' AND s.cancelled_at IS NULL AND s.starts::timestamptz>clock_timestamp()`, [shift, person, attempt]);
  requireInput(current, changedInvitation);
  if (current.declined) return;
  const saved = await db.query(`UPDATE invitations SET declined_at=clock_timestamp()
    WHERE shift=$1 AND person=$2 AND attempt=$3 AND declined_at IS NULL
    AND EXISTS (SELECT 1 FROM shifts WHERE id=$1 AND cancelled_at IS NULL AND starts::timestamptz>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM responses WHERE shift=$1 AND person=$2)`, [shift, person, attempt]);
  requireInput(saved.rowCount === 1, 'Die Einladung ist nicht mehr offen oder du hast bereits geantwortet.');
  await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shift]);
}

export async function releasePlace(db: Query, shift: number, person: number, revision: number) {
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  await db.query('SELECT shift FROM responses WHERE shift=$1 AND person=$2 FOR UPDATE', [shift, person]);
  const result = await db.query(`WITH changed AS (
    UPDATE responses SET status='withdrawn',released_by_dispo=1,revision=revision+1
      WHERE shift=$1 AND person=$2 AND revision=$3 AND status='assigned'
      AND EXISTS (SELECT 1 FROM shifts WHERE id=$1 AND starts::timestamptz>clock_timestamp() AND cancelled_at IS NULL)
      RETURNING shift,person
  ) INSERT INTO placement_decisions (shift,person,decision) SELECT shift,person,'released' FROM changed`,
  [shift, person, revision]);
  if (result.rowCount === 1) {
    await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shift]);
    return;
  }
  const current = await first<Reply>(db,'SELECT * FROM responses WHERE shift=$1 AND person=$2', [shift, person]);
  requireInput(current?.status === 'withdrawn' && current.released_by_dispo && current.revision === revision+1,
    'Die Besetzung hat sich geändert oder die Schicht ist nicht mehr offen.');
}

export async function withdraw(db: Query, shift: number, person: number, revision: number, status: string) {
  requireInput(status === 'assigned' || status === 'interested', 'Antwortstatus prüfen.');
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  await db.query('SELECT shift FROM responses WHERE shift=$1 AND person=$2 FOR UPDATE', [shift, person]);
  const updated = await db.query(`UPDATE responses SET status='withdrawn',withdrawn_from=status
    WHERE shift=$1 AND person=$2 AND revision=$3 AND status=$4
    AND EXISTS (SELECT 1 FROM shifts WHERE id=responses.shift AND starts::timestamptz>clock_timestamp() AND cancelled_at IS NULL)`,
  [shift, person, revision, status]);
  if (updated.rowCount === 1) {
    await db.query('UPDATE shifts SET placement_revision=placement_revision+1 WHERE id=$1', [shift]);
    return;
  }
  const current = await first<Reply>(db, 'SELECT * FROM responses WHERE shift=$1 AND person=$2', [shift, person]);
  requireInput(current?.status === 'withdrawn' && current.revision === revision && current.withdrawn_from === status,
    'Die Rückmeldung hat sich geändert oder die Schicht hat begonnen. Bitte prüfe den aktuellen Stand.');
}
