import { updatePoolAccess, type Person } from './auth';
import { first, type Query } from './db';
import { eventCreationRequest, expiration, field, id, lines, replyFormRevision, requireFormSession } from './forms';
import { AvailabilityConflictError, EvidenceInputError, FormFieldError, FormSessionError, publishAudience, QualificationEditError, qualificationName, requireInput, ShiftAttemptError } from './inputs';
import { assign, cancelShift, changedInterest, correctEvent, inviteToShift, releasePlace, respond, withdraw, type Requirement } from './planning';
import { replaceQualification, requestQualification, reviewQualification, submitQualification, withdrawQualificationRequest } from './qualifications';
import { shiftAttempt } from './shift-attempt';
import { ShiftTimeInputError, shiftTimes } from './shift-time';

export async function submitStaff(db: Query, user: Person, path: string, form: FormData, timezone: string) {
  if (path === '/verfuegbarkeit') {
    const value = field(form, 'availability', 1000, false);
    const version = user.updatedAt.toISOString();
    if (form.get('availabilityVersion') !== version) throw new AvailabilityConflictError(value);
    const saved = await db.query(`UPDATE people SET availability=$1,
      "updatedAt"=greatest(date_trunc('milliseconds',clock_timestamp()),date_trunc('milliseconds',"updatedAt")+interval '1 millisecond')
      WHERE id=$2 AND date_trunc('milliseconds',"updatedAt")=$3::timestamptz`, [value, user.id, version]);
    if (saved.rowCount !== 1) throw new AvailabilityConflictError(value);
    return '/#profil';
  }
  if (path === '/qualifikation') {
    requireInput(user.status !== 'rejected', 'Deine Bewerbung wurde abgelehnt.');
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
      await replaceQualification(db, user.id, id(form, 'qualification'), id(form, 'revision'), validUntil, evidence, keep);
    } else await submitQualification(db, user.id, qualificationName(field(form, 'name', 100)), validUntil, evidence);
    return '/#profil';
  }
  if (path !== '/interesse' && path !== '/absagen') return null;
  requireInput(user.status === 'active', 'Die Dispo muss deine Bewerbung zuerst freigeben.');
  const shift = id(form, 'shift');
  if (path === '/interesse') {
    const revision = replyFormRevision(form);
    requireInput(revision !== undefined, changedInterest);
    const answers = form.getAll('answer').map(value => typeof value === 'string' ? value.trim() : '');
    await respond(db, shift, user.id, revision, answers, timezone);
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
  const previous = await first<{ id: number }>(db, 'SELECT id FROM shifts WHERE event=$1 AND draft_request=$2', [event, attempt]);
  if (previous) return `/dispo#shift-${previous.id}`;
  requireFormSession(form, formContext, 'Das Formular gehört zu einer früheren Sitzung. Gib den Schichtentwurf erneut am aktuellen Einsatz ein.');
  requireInput(await first(db, 'SELECT 1 FROM events WHERE id=$1', [event]), 'Einsatz nicht gefunden.');
  const values = draftValues(form, timezone);
  const created = await db.query<{ id: number }>(`INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9) RETURNING id`, [event, ...values, attempt]);
  await db.query('UPDATE events SET revision=revision+1 WHERE id=$1', [event]);
  return `/dispo#shift-${created.rows[0].id}`;
}

function draftValues(form: FormData, timezone: string, stored?: { starts: string; ends: string }) {
  const title = field(form, 'title', 120);
  const { starts, ends } = shiftTimes(form, timezone, stored);
  if (starts <= new Date().toISOString()) throw new ShiftTimeInputError({ starts: 'Der Beginn muss in der Zukunft liegen.' });
  if (ends <= starts) throw new ShiftTimeInputError({ ends: 'Das Ende muss nach dem Beginn liegen.' });
  const slots = Number(form.get('slots'));
  if (!Number.isInteger(slots) || slots < 1 || slots > 999) {
    throw new FormFieldError('Gib eine Platzanzahl von 1 bis 999 ein.', 'slots');
  }
  const pay = field(form, 'pay', 10).replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(pay)) {
    throw new FormFieldError('Gib die Vergütung in Euro mit höchstens zwei Nachkommastellen ein.', 'pay');
  }
  const [euros, fraction = ''] = pay.split('.');
  const cents = Number(euros) * 100 + Number(fraction.padEnd(2, '0'));
  const requirements = new Map<string, Requirement>();
  for (const timing of ['apply', 'assign'] as const) {
    const names = lines(form, timing);
    if (names.some(value => value.length > 100)) {
      throw new FormFieldError('Qualifikationen dürfen höchstens 100 Zeichen lang sein.', timing);
    }
    for (const value of names) {
      const name = qualificationName(value);
      if (!requirements.has(name)) requirements.set(name, { name, timing });
    }
  }
  return [title, starts, ends, slots, cents, JSON.stringify([...requirements.values()]), JSON.stringify(lines(form, 'questions'))] as const;
}

const changedDraft = 'Der Schichtentwurf hat sich geändert. Prüfe den aktuellen Stand.';

async function editDraft(db: Query, form: FormData, timezone: string) {
  const shift = id(form, 'shift');
  const revision = id(form, 'revision');
  const original = await first<{ event: number; starts: string; ends: string }>(db, `
    SELECT event,starts,ends FROM shifts WHERE id=$1 AND placement_revision=$2
    AND visibility='draft' AND starts>$3 AND cancelled_at IS NULL`, [shift, revision, new Date().toISOString()]);
  requireInput(original, changedDraft);
  const values = draftValues(form, timezone, original);
  const updated = await db.query(`UPDATE shifts
    SET title=$1,starts=$2,ends=$3,slots=$4,cents=$5,requirements=$6,questions=$7,placement_revision=placement_revision+1
    WHERE id=$8 AND placement_revision=$9 AND visibility='draft' AND starts>$10 AND $2>$10 AND cancelled_at IS NULL`,
  [...values, shift, revision, new Date().toISOString()]);
  requireInput(updated.rowCount === 1, changedDraft);
  await db.query('UPDATE events SET revision=revision+1 WHERE id=$1', [original.event]);
  return `/dispo#shift-${shift}`;
}

async function changeShift(db: Query, shift: number, path: string, form: FormData, timezone: string) {
  if (path === '/dispo/sichtbarkeit') {
    const visibility = publishAudience(form.get('publishAudience'));
    const published = await db.query(`UPDATE shifts SET visibility=$1,placement_revision=placement_revision+1
      WHERE id=$2 AND visibility='draft' AND starts>$3 AND cancelled_at IS NULL AND placement_revision=$4`,
    [visibility, shift, new Date().toISOString(), id(form, 'revision')]);
    requireInput(published.rowCount === 1, changedDraft);
  } else if (path === '/dispo/einladen') await inviteToShift(db, shift, id(form, 'person'));
  else await assign(db, shift, id(form, 'person'), id(form, 'revision'), timezone);
  return `/dispo#shift-${shift}`;
}

async function addEvent(db: Query, form: FormData, creator: string, formContext: string) {
  const request = eventCreationRequest(form);
  const prior = request && await first<{ id: number; creator_auth_id: string }>(db,
    'SELECT id,creator_auth_id FROM events WHERE creation_request=$1', [request]);
  if (prior && prior.creator_auth_id === creator) return `/dispo#event-${prior.id}`;
  requireFormSession(form, formContext, 'Das Formular gehört zu einer früheren Sitzung. Gib den Einsatz im aktuellen Formular erneut ein.');
  if (prior) throw new FormSessionError('Öffne das Formular für einen neuen Einsatz und gib die Daten erneut ein.');
  requireInput(request, 'Bitte prüfe das Einsatzformular und sende es erneut.');
  const result = await db.query<{ id: number }>(`INSERT INTO events
    (title,location,reference,instructions,creation_request,creator_auth_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
  [field(form, 'title', 120), field(form, 'location', 180), field(form, 'reference', 250, false),
    field(form, 'instructions', 2000, false), request, creator]);
  return `/dispo#event-${result.rows[0].id}`;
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
    case '/dispo/einsatz-referenz': return updateEventReference(db, form);
    case '/dispo/einsatz-korrigieren': {
      const event = id(form, 'event');
      await correctEvent(db, event, id(form, 'revision'), field(form, 'location', 180), field(form, 'instructions', 2000, false));
      return `/dispo#event-${event}`;
    }
    case '/dispo/schicht-zuruecknehmen':
    case '/dispo/platz-freigeben': {
      const shift = id(form, 'shift');
      const revision = id(form, 'revision');
      if (path === '/dispo/schicht-zuruecknehmen') await cancelShift(db, shift, revision);
      else await releasePlace(db, shift, id(form, 'person'), revision);
      return `/dispo#shift-${shift}`;
    }
    case '/dispo/kontozugang': {
      const action = field(form, 'action', 10);
      requireInput(action === 'suspend' || action === 'resume', 'Kontozugang prüfen.');
      const person = id(form, 'person');
      await updatePoolAccess(db, person, id(form, 'revision'), action === 'suspend' ? 1 : 0);
      return `/dispo#person-${person}`;
    }
    case '/dispo/freigabe': {
      const status = field(form, 'status', 10);
      requireInput(['active', 'rejected', 'pending'].includes(status), 'Ungültiger Bewerbungsstatus.');
      const person = id(form, 'person');
      const updated = await db.query(`UPDATE people SET status=$1,review_note=$2,application_revision=application_revision+1
        WHERE id=$3 AND role='staff' AND status<>'active' AND application_revision=$4`,
        [status, field(form, 'note', 1000, false), person, id(form, 'revision')]);
      requireInput(updated.rowCount === 1, 'Die Bewerbung ist nicht mehr auf dem Stand des Formulars. Bitte prüfe die aktuellen Angaben.');
      return '/dispo#personal';
    }
    case '/dispo/nachweis':
    case '/dispo/nachweis-zuruecknehmen':
      await reviewQualification(db, id(form, 'qualification'), id(form, 'revision'), path === '/dispo/nachweis' ? 1 : 0);
      return '/dispo#personal';
    case '/dispo/nachforderung': {
      const person = id(form, 'person');
      await requestQualification(db, person, qualificationName(field(form, 'name', 100)), field(form, 'note', 1000));
      return `/dispo#person-${person}`;
    }
    case '/dispo/nachforderung-zuruecknehmen': {
      const person = id(form, 'person');
      const name = form.get('name');
      requireInput(typeof name === 'string' && name.length > 0, 'Nachforderung prüfen.');
      await withdrawQualificationRequest(db, person, name, id(form, 'revision'));
      return `/dispo?profil=${person}#person-${person}`;
    }
    case '/dispo/einsatz': return addEvent(db, form, creator, formContext);
    case '/dispo/schicht': return addShift(db, form, creator, shiftSecret, formContext, timezone);
    case '/dispo/schicht-bearbeiten': return editDraft(db, form, timezone);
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
