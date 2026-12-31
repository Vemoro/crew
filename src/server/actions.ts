import { updatePublicAdvertisementLimits } from './public-advertisements';
import { actualTimePath, saveActualShiftTime } from './actual-shift-time';
import { planningShiftPath } from '../planning-links';
import { readDeskDraft } from './desk-projects';
import { updatePoolAccess, type Person } from './auth';
import { first, type Query } from './db';
import { localCalendarDate } from './calendar';
import { staffProfileLocation } from './staff-filters';
import { eventCreationRequest, expiration, field, id, lines, multilineField, recordId, replyFormRevision, requireFormSession } from './forms';
import { AvailabilityConflictError, EvidenceInputError, FormFieldError, FormSessionError, InputError, PlanningRepeatError, publishAudience, QualificationEditError, requireInput, ShiftAttemptError } from './inputs';
import { assign, cancelShift, changedInterest, correctEvent, correctShiftCapacity, declineInvitation, inviteToShift, releasePlace, respond, shiftCapacityPath, withdraw, withdrawInvitation, type Requirement, type Shift } from './planning';
import { qualificationRequestUnavailable, qualificationReviewLocation, replaceQualification, requestQualification, requireQualificationRequest,
  reviewQualification, submitQualification, withdrawQualificationRequest } from './qualifications';
import { draftRequirements, newQualificationName, requirePublishableQualifications } from './qualification-names';
import { shiftAttempt } from './shift-attempt';
import { requireShiftQualification, shiftQualificationUnavailable } from './shift-qualification';
import { ShiftTimeInputError, shiftTimes } from './shift-time';

function taskQualificationId(form: FormData) {
  try { return id(form, 'qualification'); }
  catch (error) {
    if (error instanceof InputError) throw new InputError(qualificationRequestUnavailable);
    throw error;
  }
}

async function qualificationSubmissionName(db: Query, user: Person, form: FormData) {
  const replacement = form.has('qualification');
  if (form.has('requestKey')) {
    requireInput(!form.has('qualificationShift'), qualificationRequestUnavailable);
    const target = replacement ? taskQualificationId(form) : form.get('name');
    requireInput(typeof target === 'number' || typeof target === 'string' && !target.includes('\0'), qualificationRequestUnavailable);
    return requireQualificationRequest(db, user.id, target, form.get('formContext'), form.get('requestKey'));
  }
  if (form.has('qualificationShift')) {
    requireInput(user.status === 'active', shiftQualificationUnavailable);
    return requireShiftQualification(db, user.id, form);
  }
  return replacement ? '' : newQualificationName(form.get('name'));
}

export async function submitStaff(db: Query, user: Person, path: string, form: FormData, timezone: string) {
  if (path === '/verfuegbarkeit') {
    const value = field(form, 'availability', 1000, false);
    const version = user.updatedAt.toISOString();
    if (form.get('availabilityVersion') !== version) throw new AvailabilityConflictError(value);
    const saved = await db.query(`UPDATE people SET availability=$1,
      application_revision=application_revision+CASE WHEN status<>'active'
        AND regexp_replace(availability,E'\\r\\n?',E'\\n','g') IS DISTINCT FROM regexp_replace($1,E'\\r\\n?',E'\\n','g')
        THEN 1 ELSE 0 END,
      "updatedAt"=greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',"updatedAt")+interval '1 millisecond')
      WHERE id=$2 AND date_trunc('milliseconds',"updatedAt")=$3::timestamptz`, [value, user.id, version]);
    if (saved.rowCount !== 1) throw new AvailabilityConflictError(value);
    return '/#profil';
  }
  if (path === '/qualifikation') {
    if (form.has('requestKey')) requireInput(user.status === 'active', qualificationRequestUnavailable);
    requireInput(user.status !== 'rejected', 'Deine Bewerbung wurde abgelehnt.');
    const qualificationName = await qualificationSubmissionName(db, user, form);
    const validUntil = expiration(form);
    const file = form.get('evidence');
    let evidence = null;
    if (file instanceof File && file.size) {
      if (file.size > 2_000_000 || file.type !== 'application/pdf') throw new EvidenceInputError('Erlaubt sind PDF-Dateien bis 2 MB.');
      evidence = Buffer.from(await file.arrayBuffer());
      if (evidence.subarray(0, 5).toString() !== '%PDF-') throw new EvidenceInputError('Die Datei ist keine PDF-Datei.');
    }
    if (form.has('qualification')) {
      if (form.get('confirmReplacement') !== 'yes') throw new QualificationEditError('Bestätige die Änderungen am Nachweis.');
      const keep = form.get('keepEvidence') === 'yes';
      if (keep && evidence) throw new EvidenceInputError('Wähle entweder die vorhandene PDF oder eine neue Datei.');
      await replaceQualification(db, user.id, id(form, 'qualification'), id(form, 'revision'), {
        validUntil, evidence, keep, unlimited: form.get('unlimitedExpiry') === 'yes',
      });
    } else await submitQualification(db, user.id, qualificationName, validUntil, evidence);
    return '/#profil';
  }
  if (path !== '/interesse' && path !== '/absagen' && path !== '/einladung-ablehnen') return null;
  requireInput(user.status === 'active', 'Die Dispo muss deine Bewerbung zuerst freigeben.');
  const shift = id(form, 'shift');
  if (path === '/interesse') {
    const revision = replyFormRevision(form);
    requireInput(revision !== undefined, changedInterest);
    const answers = form.getAll('answer').map(value => typeof value === 'string' ? value.trim() : '');
    await respond(db, shift, user.id, revision, answers, timezone, form.get('invitation'));
  } else if (path === '/einladung-ablehnen') {
    await declineInvitation(db, shift, user.id, form.get('invitation'));
  } else {
    const status = field(form, 'status', 10);
    requireInput(status === 'interested' || status === 'assigned', 'Antwortstatus prüfen.');
    await withdraw(db, shift, user.id, id(form, 'revision'), status);
  }
  return '/#bewerbungen';
}

async function addShift(db: Query, form: FormData, creator: string, secret: string, formContext: string, timezone: string) {
  const event = id(form, 'event');
  const attempt = shiftAttempt(form.get('shiftAttempt'), secret, event, creator);
  if (!attempt) throw new ShiftAttemptError('Das Schichtformular ist nicht mehr aktuell. Nutze das geöffnete Formular für einen neuen Versuch.');
  const previous = await first<StoredShiftDraft>(db, `
    SELECT id,title,starts,ends,slots,cents,requirements,questions,
      (visibility='draft' AND cancelled_at IS NULL AND starts::timestamptz>clock_timestamp()) AS editable
    FROM shifts WHERE event=$1 AND draft_request=$2`, [event, attempt.request]);
  if (previous) {
    if (attempt.current && formContext && form.get('formContext') === formContext) checkShiftRepeat(previous, form, timezone);
    return previous.editable ? `/dispo#shift-${previous.id}` : planningShiftPath(previous.id);
  }
  if (!attempt.current) throw new ShiftAttemptError('Das Schichtformular stammt aus einer früheren Crew-Version. Wähle die Vorlage erneut oder öffne das leere Schichtformular.');
  requireFormSession(form, formContext, 'Das Formular gehört zu einer früheren Sitzung. Gib den Schichtentwurf erneut am aktuellen Einsatz ein.');
  const template = attempt.template && await first<{ requirements: string }>(db,
    'SELECT requirements FROM shifts WHERE id=$1 AND placement_revision=$2',
    [attempt.template.id, attempt.template.revision]);
  if (attempt.template && !template) throw new ShiftAttemptError('Die Schichtvorlage hat sich geändert. Öffne sie erneut.');
  const values = draftValues(form, timezone, undefined, template?.requirements);
  requireInput(await first(db, 'SELECT 1 FROM events WHERE id=$1 FOR UPDATE', [event]), 'Einsatz nicht gefunden.');
  const created = await first<{ id: number }>(db, `INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request)
    SELECT $1,$2,$3,$4,$5,$6,$7,$8,'draft',$9 WHERE $3::text::timestamptz>clock_timestamp() RETURNING id`,
  [event, ...values, attempt.request]);
  requireInput(created, 'Die Schicht muss in der Zukunft starten und danach enden.');
  await db.query('UPDATE events SET revision=revision+1 WHERE id=$1', [event]);
  return `/dispo#shift-${created.id}`;
}

function shiftSlots(form: FormData) {
  const slots = Number(form.get('slots'));
  if (!Number.isInteger(slots) || slots < 1 || slots > 999) {
    throw new FormFieldError('Gib eine Platzanzahl von 1 bis 999 ein.', 'slots');
  }
  return slots;
}

function draftValues(form: FormData, timezone: string, stored?: { starts: string; ends: string; requirements: string }, template?: string) {
  const title = field(form, 'title', 120);
  const { starts, ends } = shiftTimes(form, timezone, stored);
  if (ends <= starts) throw new ShiftTimeInputError({ ends: 'Das Ende muss nach dem Beginn liegen.' });
  const slots = shiftSlots(form);
  const pay = field(form, 'pay', 10).replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(pay)) {
    throw new FormFieldError('Gib die Vergütung in Euro mit höchstens zwei Nachkommastellen ein.', 'pay');
  }
  const [euros, fraction = ''] = pay.split('.');
  const cents = Number(euros) * 100 + Number(fraction.padEnd(2, '0'));
  return [title, starts, ends, slots, cents, draftRequirements(form, stored?.requirements ?? template, template !== undefined), JSON.stringify(lines(form, 'questions'))] as const;
}

type StoredShiftDraft = Pick<Shift, 'id' | 'title' | 'starts' | 'ends' | 'slots' | 'cents' | 'requirements' | 'questions'> & { editable: boolean };

function requirementSet(json: string) {
  const requirements = JSON.parse(json) as Requirement[];
  return JSON.stringify(requirements.map(({ name, timing }) => [name, timing]).sort());
}

function checkShiftRepeat(previous: StoredShiftDraft, form: FormData, timezone: string) {
  let values: ReturnType<typeof draftValues>;
  try {
    values = draftValues(form, timezone, previous);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    throw new PlanningRepeatError('shift', previous.id, 'Die erneut übermittelten Angaben sind unvollständig oder ungültig.');
  }
  const [title, starts, ends, slots, cents, requirements, questions] = values;
  const comparisons = [
    ['Titel', title, previous.title],
    ['Beginn', starts, previous.starts],
    ['Ende', ends, previous.ends],
    ['Plätze', slots, previous.slots],
    ['Vergütung', cents, previous.cents],
    ['Qualifikationen', requirementSet(requirements), requirementSet(previous.requirements)],
    ['Pflichtfragen', questions, JSON.stringify(JSON.parse(previous.questions))],
  ] as const;
  const changed = comparisons.filter(([, submitted, stored]) => submitted !== stored).map(([field]) => field);
  if (changed.length) {
    throw new PlanningRepeatError('shift', previous.id, `Abweichend von der aktuell gespeicherten Schicht: ${changed.join(', ')}.`);
  }
}

const changedDraft = 'Der Schichtentwurf hat sich geändert. Prüfe den aktuellen Stand.';

async function editDraft(db: Query, form: FormData, timezone: string) {
  const shift = id(form, 'shift');
  const revision = id(form, 'revision');
  const parent = await first<{ event: number }>(db, 'SELECT event FROM shifts WHERE id=$1', [shift]);
  requireInput(parent, changedDraft);
  await db.query('SELECT id FROM events WHERE id=$1 FOR UPDATE', [parent.event]);
  await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
  const original = await first<{ starts: string; ends: string; requirements: string }>(db, `
    SELECT starts,ends,requirements FROM shifts WHERE id=$1 AND placement_revision=$2
    AND visibility='draft' AND starts::timestamptz>clock_timestamp() AND cancelled_at IS NULL`, [shift, revision]);
  requireInput(original, changedDraft);
  const values = draftValues(form, timezone, original);
  const decision = await first<{ saved: boolean; proposed_future: boolean }>(db, `
    WITH decision AS MATERIALIZED (SELECT clock_timestamp() AS at), updated AS (
      UPDATE shifts SET title=$1,starts=$2,ends=$3,slots=$4,cents=$5,requirements=$6,questions=$7,
        calendar_updated_at=CASE WHEN (title,starts::timestamptz,ends::timestamptz)
          IS DISTINCT FROM ($1::text,$2::text::timestamptz,$3::text::timestamptz) THEN decision.at ELSE calendar_updated_at END,
        placement_revision=placement_revision+1 FROM decision
      WHERE id=$8 AND placement_revision=$9 AND visibility='draft' AND cancelled_at IS NULL
        AND shifts.starts::timestamptz>decision.at AND $2::text::timestamptz>decision.at RETURNING id
    )
    SELECT EXISTS (SELECT 1 FROM updated) AS saved,$2::text::timestamptz>decision.at AS proposed_future FROM decision`,
  [...values, shift, revision]);
  if (decision && !decision.proposed_future) throw new ShiftTimeInputError({ starts: 'Der Beginn muss in der Zukunft liegen.' });
  requireInput(decision?.saved, changedDraft);
  await updatePublicAdvertisementLimits(db, shift);
  await db.query('UPDATE events SET revision=revision+1 WHERE id=$1', [parent.event]);
  return `/dispo#shift-${shift}`;
}

async function changeShift(db: Query, shift: number, path: string, form: FormData, timezone: string) {
  if (path === '/dispo/sichtbarkeit') {
    const visibility = publishAudience(form.get('publishAudience'));
    await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
    const revision = id(form, 'revision');
    const draft = await first<{ requirements: string }>(db, `
      SELECT requirements FROM shifts WHERE id=$1 AND placement_revision=$2 AND visibility='draft'
        AND starts::timestamptz>clock_timestamp() AND cancelled_at IS NULL`, [shift, revision]);
    requireInput(draft, 'Der Schichtentwurf hat sich geändert, wurde bereits veröffentlicht oder hat begonnen.');
    requirePublishableQualifications(draft.requirements);
    const published = await db.query(`UPDATE shifts SET visibility=$1,placement_revision=placement_revision+1
      WHERE id=$2 AND visibility='draft' AND starts::timestamptz>clock_timestamp() AND cancelled_at IS NULL AND placement_revision=$3`,
    [visibility, shift, revision]);
    requireInput(published.rowCount === 1, 'Der Schichtentwurf hat sich geändert, wurde bereits veröffentlicht oder hat begonnen.');
  } else if (path === '/dispo/einladen') await inviteToShift(db, shift, id(form, 'person'), id(form, 'revision'));
  else await assign(db, shift, id(form, 'person'), id(form, 'revision'), timezone, recordId(form.get('placementRevision')));
  return `/dispo#shift-${shift}`;
}

type StoredEvent = {
  id: number;
  creator_auth_id: string;
  title: string;
  location: string;
  reference: string;
  instructions: string;
  desk_origin: string | null;
  desk_project: string | null;
};

function eventInput(form: FormData, request: string, context: string, secret: string) {
  const desk = readDeskDraft(form, request, context, secret);
  requireInput(desk || !['deskOrigin','deskProject','deskTitle','deskProof'].some(key => form.has(key)),
    'Der Desk-Bezug ist nicht mehr gültig. Rufe das Projekt erneut ab.');
  const fields = [field(form, 'title', 120), field(form, 'location', 180), field(form, 'reference', 250, false),
    multilineField(form, 'instructions', 2000, false)] as const;
  return { fields, desk };
}

function checkEventRepeat(prior: StoredEvent, form: FormData, request: string, context: string, secret: string) {
  if (!context || form.get('formContext') !== context) return;
  let input: ReturnType<typeof eventInput>;
  try {
    input = eventInput(form, request, context, secret);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    throw new PlanningRepeatError('event', prior.id, 'Die erneut übermittelten Angaben sind unvollständig oder ungültig.');
  }
  const stored = [prior.title, prior.location, prior.reference];
  const changed = ['Name', 'Ort', 'Referenz'].filter((_, index) => input.fields[index] !== stored[index]);
  const normalized = (text: string) => text.replace(/\r\n?/g, '\n');
  if (normalized(input.fields[3]) !== normalized(prior.instructions)) changed.push('Hinweise');
  if ((input.desk?.origin ?? null) !== prior.desk_origin || (input.desk?.id ?? null) !== prior.desk_project) {
    changed.push('Desk-Projektbezug');
  }
  if (changed.length) {
    throw new PlanningRepeatError('event', prior.id, `Abweichend vom aktuell gespeicherten Einsatz: ${changed.join(', ')}.`);
  }
}

async function addEvent(db: Query, form: FormData, creator: string, formContext: string, secret: string) {
  const request = eventCreationRequest(form);
  const prior = request && await first<StoredEvent>(db, `
    SELECT e.id,e.creator_auth_id,e.title,e.location,e.reference,e.instructions,d.origin AS desk_origin,d.project AS desk_project
    FROM events e LEFT JOIN event_desk_projects d ON d.event=e.id WHERE e.creation_request=$1`, [request]);
  if (prior && prior.creator_auth_id === creator) {
    checkEventRepeat(prior, form, request, formContext, secret);
    return `/dispo#event-${prior.id}`;
  }
  requireFormSession(form, formContext, 'Das Formular gehört zu einer früheren Sitzung. Gib den Einsatz im aktuellen Formular erneut ein.');
  if (prior) throw new FormSessionError('Öffne das Formular für einen neuen Einsatz und gib die Daten erneut ein.');
  requireInput(request, 'Bitte prüfe das Einsatzformular und sende es erneut.');
  const { fields, desk } = eventInput(form, request, formContext, secret);
  const result = await db.query<{ id: number }>(`INSERT INTO events
    (title,location,reference,instructions,creation_request,creator_auth_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
  [...fields, request, creator]);
  const event = result.rows[0].id;
  if (desk) await db.query('INSERT INTO event_desk_projects(event,origin,project) VALUES ($1,$2,$3)', [event, desk.origin, desk.id]);
  return `/dispo#event-${event}`;
}

async function updateEventReference(db: Query, form: FormData) {
  const event = id(form, 'event');
  const revision = id(form, 'revision');
  const reference = field(form, 'reference', 250, false);
  const result = await db.query('UPDATE events SET reference=$1,revision=revision+1 WHERE id=$2 AND revision=$3',
    [reference, event, revision]);
  requireInput(result.rowCount === 1, 'Der Einsatz hat sich geändert. Prüfe die aktuelle Referenz vor dem Speichern.');
  return `/dispo#event-${event}`;
}

export async function submitPlanning(db: Query, path: string, form: FormData, timezone: string,
  creator: string, shiftSecret: string, formContext: string) {
  switch (path) {
    case actualTimePath: return saveActualShiftTime(db, form, timezone, formContext);
    case '/dispo/einsatz-referenz': return updateEventReference(db, form);
    case '/dispo/einsatz-korrigieren': {
      const event = id(form, 'event');
      await correctEvent(db, event, id(form, 'revision'), {
        title: field(form, 'title', 120), location: field(form, 'location', 180), instructions: multilineField(form, 'instructions', 2000, false),
      });
      return `/dispo#event-${event}`;
    }
    case '/dispo/schicht-zuruecknehmen':
    case '/dispo/platz-freigeben': {
      const shift = id(form, 'shift');
      const revision = id(form, 'revision');
      if (path === '/dispo/schicht-zuruecknehmen') {
        await cancelShift(db, shift, revision);
        return planningShiftPath(shift);
      }
      await releasePlace(db, shift, id(form, 'person'), revision);
      return `/dispo#shift-${shift}`;
    }
    case '/dispo/kontozugang': {
      const action = field(form, 'action', 10);
      requireInput(action === 'suspend' || action === 'resume', 'Kontozugang prüfen.');
      const person = id(form, 'person');
      await updatePoolAccess(db, person, id(form, 'revision'), action === 'suspend' ? 1 : 0);
      return staffProfileLocation(person, form.get('personalfilter'));
    }
    case '/dispo/freigabe': {
      const status = field(form, 'status', 10);
      requireInput(['active', 'rejected', 'pending'].includes(status), 'Ungültiger Bewerbungsstatus.');
      const person = id(form, 'person');
      const updated = await db.query(`UPDATE people SET status=$1,review_note=$2,application_revision=application_revision+1
        WHERE id=$3 AND role='staff' AND status<>'active' AND application_revision=$4`,
        [status, field(form, 'note', 1000, false), person, id(form, 'revision')]);
      requireInput(updated.rowCount === 1, 'Die Bewerbung ist nicht mehr auf dem Stand des Formulars. Bitte prüfe die aktuellen Angaben.');
      return staffProfileLocation(person, form.get('personalfilter'));
    }
    case '/dispo/nachweis':
    case '/dispo/nachweis-zuruecknehmen':
      return qualificationReviewLocation(await reviewQualification(db, id(form, 'qualification'), id(form, 'revision'),
        path === '/dispo/nachweis' ? 1 : 0, localCalendarDate(new Date(), timezone)), form.get('personalfilter'));
    case '/dispo/nachforderung': {
      const person = id(form, 'person');
      await requestQualification(db, person, newQualificationName(form.get('name')), field(form, 'note', 1000),
        form.get('pdfRequired') === 'yes');
      return staffProfileLocation(person, form.get('personalfilter'));
    }
    case '/dispo/nachforderung-zuruecknehmen': {
      const person = id(form, 'person');
      const name = form.get('name');
      requireInput(typeof name === 'string' && name.length > 0, 'Nachforderung prüfen.');
      await withdrawQualificationRequest(db, person, name, id(form, 'revision'));
      return staffProfileLocation(person, form.get('personalfilter'));
    }
    case '/dispo/einsatz': return addEvent(db, form, creator, formContext, shiftSecret);
    case '/dispo/schicht': return addShift(db, form, creator, shiftSecret, formContext, timezone);
    case '/dispo/schicht-bearbeiten': return editDraft(db, form, timezone);
    case shiftCapacityPath: {
      const shift = id(form, 'shift');
      await correctShiftCapacity(db, shift, id(form, 'revision'), shiftSlots(form));
      return planningShiftPath(shift);
    }
    case '/dispo/einladung-zuruecknehmen': {
      const shift = id(form, 'shift');
      await withdrawInvitation(db, shift, id(form, 'person'), form.get('invitation'));
      return `/dispo#shift-${shift}`;
    }
    case '/dispo/sichtbarkeit':
    case '/dispo/einladen':
    case '/dispo/einteilen': {
      const shift = id(form, 'shift');
      requireInput(await first(db, 'SELECT 1 FROM shifts WHERE id=$1', [shift]), 'Schicht nicht gefunden.');
      return changeShift(db, shift, path, form, timezone);
    }
    default: return null;
  }
}
