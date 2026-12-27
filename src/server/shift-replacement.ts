import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { first, type Query } from './db';
import { eventCreationRequest } from './forms';
import { requireInput } from './inputs';
import { cancelShift, shiftQuery, type ReplyStatus, type Requirement, type Shift } from './planning';
import { draftRequirements, isLegacyQualification } from './qualification-names';
import { ShiftTimeInputError, shiftTimes, storedLocalTime } from './shift-time';

type Participant = { person: number; name: string };
export type ReplacementSource = Pick<Shift, 'id' | 'event_title' | 'title' | 'starts' | 'ends' | 'visibility'
  | 'cancelled_at' | 'placement_revision' | 'slots' | 'cents' | 'requirements' | 'questions' | 'anonymous_assigned' | 'filled'> & {
  upcoming: boolean;
  invitations: (Participant & { attempt: string; declined_at: string | null })[];
  replies: (Participant & { status: ReplyStatus; revision: number })[];
  successor: { id: number; starts: string; ends: string; visibility: Shift['visibility']; cancelled_at: string | null } | null;
};
type Window = Pick<Shift, 'starts' | 'ends'>;
type Confirmation = { request: string; digest: string; proof: string; requirements: string };

export const changedReplacement = 'Die Schicht oder ihre Rückmeldungen haben sich geändert. Prüfe den aktuellen Stand erneut.';
const unavailable = 'Für diese Schicht kann kein Nachfolgetermin angelegt werden.';

export function readReplacementSource(db: Query, shift: number) {
  return first<ReplacementSource>(db, `
    SELECT s.id,s.event_title,s.title,s.starts,s.ends,s.visibility,s.cancelled_at,s.placement_revision,
      s.slots,s.cents,s.requirements,s.questions,s.anonymous_assigned,s.filled,
      s.starts::timestamptz>statement_timestamp() AS upcoming,
      coalesce((SELECT json_agg(i ORDER BY i.person) FROM (
        SELECT p.name,i.person,i.attempt,i.declined_at FROM invitations i JOIN people p ON p.id=i.person
        WHERE i.shift=s.id
      ) i),'[]'::json) AS invitations,
      coalesce((SELECT json_agg(r ORDER BY r.person) FROM (
        SELECT p.name,r.person,r.status,r.revision FROM responses r JOIN people p ON p.id=r.person
        WHERE r.shift=s.id
      ) r),'[]'::json) AS replies,
      (SELECT json_build_object('id',n.id,'starts',n.starts,'ends',n.ends,'visibility',n.visibility,'cancelled_at',n.cancelled_at)
        FROM shifts n WHERE n.predecessor=s.id) AS successor
    FROM (${shiftQuery}) s WHERE s.id=$1`, [shift]);
}

export function canReplaceShift(source: ReplacementSource) {
  return source.upcoming && source.visibility !== 'draft' && !source.cancelled_at && !source.successor;
}

function replacementWindow(form: FormData, timezone: string) {
  const window = shiftTimes(form, timezone);
  if (window.ends <= window.starts) throw new ShiftTimeInputError({ ends: 'Das Ende muss nach dem Beginn liegen.' });
  return window;
}

function sourceDigest(source: ReplacementSource) {
  return createHash('sha256').update(JSON.stringify(source)).digest('hex');
}

function proofFor(secret: string, context: string, shift: number, window: Window, request: string, digest: string, requirements: string) {
  return createHmac('sha256', secret).update('crew:shift-replacement\0')
    .update(JSON.stringify([context, shift, window.starts, window.ends, request, digest, requirements])).digest();
}

function readConfirmation(form: FormData): Confirmation {
  const request = eventCreationRequest(form);
  const digest = form.get('replacementDigest');
  const proof = form.get('replacementProof');
  const requirements = form.get('replacementRequirements');
  requireInput(request && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest)
    && typeof proof === 'string' && /^[a-f0-9]{64}$/.test(proof) && typeof requirements === 'string', changedReplacement);
  return { request, digest, proof, requirements };
}

export function legacyReplacementRequirements(source: ReplacementSource) {
  const requirements = JSON.parse(source.requirements) as Requirement[];
  return requirements.some(requirement => isLegacyQualification(requirement.name)) ? requirements : undefined;
}

function replacementRequirements(source: ReplacementSource, form: FormData) {
  if (!legacyReplacementRequirements(source)) return JSON.stringify(JSON.parse(source.requirements));
  requireInput(form.has('apply') && form.has('assign'), 'Korrigiere im neuen Entwurf zuerst die älteren Qualifikationsbezeichnungen.');
  return draftRequirements(form, source.requirements, true);
}

function requireNewWindow(source: ReplacementSource, window: Window, timezone: string) {
  if (storedLocalTime(source.starts, timezone).choice === window.starts && storedLocalTime(source.ends, timezone).choice === window.ends) {
    throw new ShiftTimeInputError({ starts: 'Gib für den Nachfolgetermin einen abweichenden Beginn oder ein abweichendes Ende ein.' });
  }
}

export async function previewReplacement(db: Query, source: ReplacementSource, form: FormData, timezone: string, secret: string, context: string) {
  requireInput(canReplaceShift(source), unavailable);
  const requirements = replacementRequirements(source, form);
  const window = replacementWindow(form, timezone);
  requireNewWindow(source, window, timezone);
  const future = await first<{ valid: boolean }>(db, 'SELECT $1::timestamptz>statement_timestamp() AS valid', [window.starts]);
  if (!future?.valid) throw new ShiftTimeInputError({ starts: 'Der neue Termin muss in der Zukunft beginnen.' });
  const request = randomUUID();
  const digest = sourceDigest(source);
  const proof = proofFor(secret, context, source.id, window, request, digest, requirements).toString('hex');
  return { window, request, digest, proof, requirements };
}

// Called inside the same write transaction as the authenticated Dispo action.
export async function saveReplacement(db: Query, shift: number, form: FormData, timezone: string, secret: string, context: string) {
  const window = replacementWindow(form, timezone);
  const { request, digest, proof, requirements } = readConfirmation(form);
  requireInput(timingSafeEqual(Buffer.from(proof, 'hex'), proofFor(secret, context, shift, window, request, digest, requirements)),
    changedReplacement);
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const previous = await first<{ id: number }>(db, 'SELECT id FROM shifts WHERE predecessor=$1 AND draft_request=$2', [shift, request]);
  if (previous) return previous.id;
  const source = await readReplacementSource(db, shift);
  requireInput(source && canReplaceShift(source) && sourceDigest(source) === digest, changedReplacement);
  requireNewWindow(source, window, timezone);
  await cancelShift(db, shift, source.placement_revision);
  const created = await first<{ id: number }>(db, `
    INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request,predecessor)
    SELECT event,title,$2,$3,slots,cents,$5,questions,'draft',$4,id FROM shifts
    WHERE id=$1 AND $2::text::timestamptz>clock_timestamp() RETURNING id`, [shift, window.starts, window.ends, request, requirements]);
  if (!created) throw new ShiftTimeInputError({ starts: 'Der neue Termin muss in der Zukunft beginnen.' });
  return created.id;
}
