import { updatePoolAccess, type Person } from './auth';
import { first, type Query } from './db';
import { checkedShiftField, eventCreationRequest, eventField, expiration, field, id, lines, localTime } from './forms';
import { EvidenceInputError, qualificationName, requireInput, ShiftAttemptError } from './inputs';
import { assign, cancelShift, correctEvent, inviteToShift, releasePlace, respond, withdraw, type Requirement } from './planning';
import { requestQualification, reviewQualification, submitQualification } from './qualifications';
import { shiftAttempt } from './shift-attempt';

export async function submitStaff(db: Query, user: Person, path: string, form: FormData, timezone: string) {
  if (path === '/verfuegbarkeit') {
    await db.query('UPDATE people SET availability=$1 WHERE id=$2', [field(form, 'availability', 1000, false), user.id]);
    return '/#profil';
  }
  if (path === '/qualifikation') {
    requireInput(user.status !== 'rejected', 'Deine Bewerbung wurde abgelehnt.');
    const name = qualificationName(field(form, 'name', 100));
    const validUntil = expiration(field(form, 'validUntil', 10, false));
    const file = form.get('evidence');
    let evidence = null;
    if (file instanceof File && file.size) {
      if (file.size > 2_000_000 || file.type !== 'application/pdf') throw new EvidenceInputError('Erlaubt sind PDF-Dateien bis 2 MB.');
      evidence = Buffer.from(await file.arrayBuffer());
      if (evidence.subarray(0, 5).toString() !== '%PDF-') throw new EvidenceInputError('Die Datei ist keine PDF-Datei.');
    }
    await submitQualification(db, user.id, name, validUntil, evidence);
    return '/#profil';
  }
  if (path !== '/interesse' && path !== '/absagen') return null;
  requireInput(user.status === 'active', 'Die Dispo muss deine Bewerbung zuerst freigeben.');
  const shift = id(form, 'shift');
  if (path === '/interesse') {
    const answers = form.getAll('answer').map(value => typeof value === 'string' ? value.trim() : '');
    await respond(db, shift, user.id, answers, timezone);
  } else {
    const status = field(form, 'status', 10);
    requireInput(status === 'interested' || status === 'assigned', 'Antwortstatus prüfen.');
    await withdraw(db, shift, user.id, id(form, 'revision'), status);
  }
  return '/#bewerbungen';
}

async function addShift(db: Query, form: FormData, creator: string, secret: string) {
  const event = id(form, 'event');
  const attempt = shiftAttempt(form.get('shiftAttempt'), secret, event, creator);
  if (!attempt) throw new ShiftAttemptError('Das Schichtformular ist nicht mehr aktuell. Nutze das geöffnete Formular für einen neuen Versuch.');
  const previous = await first<{ id: number }>(db, 'SELECT id FROM shifts WHERE event=$1 AND draft_request=$2', [event, attempt]);
  if (previous) return `/dispo#shift-${previous.id}`;
  requireInput(await first(db, 'SELECT 1 FROM events WHERE id=$1', [event]), 'Einsatz nicht gefunden.');
  const title = checkedShiftField('title', () => field(form, 'title', 120));
  const starts = localTime(field(form, 'starts', 16));
  const ends = localTime(field(form, 'ends', 16));
  requireInput(starts < ends && starts > new Date().toISOString(), 'Die Schicht muss in der Zukunft starten und danach enden.');
  const slots = checkedShiftField('slots', () => {
    const value = Number(form.get('slots'));
    requireInput(Number.isInteger(value) && value >= 1 && value <= 999, 'Gib eine Platzanzahl von 1 bis 999 ein.');
    return value;
  });
  const pay = checkedShiftField('pay', () => {
    const value = field(form, 'pay', 10).replace(',', '.');
    requireInput(/^\d{1,7}(\.\d{1,2})?$/.test(value), 'Gib die Vergütung in Euro mit höchstens zwei Nachkommastellen ein.');
    return value;
  });
  const [euros, fraction = ''] = pay.split('.');
  const cents = Number(euros) * 100 + Number(fraction.padEnd(2, '0'));
  const requirements = new Map<string, Requirement>();
  for (const timing of ['apply', 'assign'] as const) {
    const names = checkedShiftField(timing, () => {
      const values = lines(form, timing);
      requireInput(values.every(value => value.length <= 100), 'Qualifikationen dürfen höchstens 100 Zeichen lang sein.');
      return values;
    });
    for (const value of names) {
      const name = qualificationName(value);
      if (!requirements.has(name)) requirements.set(name, { name, timing });
    }
  }
  const created = await db.query<{ id: number }>(`INSERT INTO shifts (event,title,starts,ends,slots,cents,requirements,questions,visibility,draft_request)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9) RETURNING id`,
  [event, title, starts, ends, slots, cents,
    JSON.stringify([...requirements.values()]), JSON.stringify(checkedShiftField('questions', () => lines(form, 'questions'))), attempt]);
  await db.query('UPDATE events SET revision=revision+1 WHERE id=$1', [event]);
  return `/dispo#shift-${created.rows[0].id}`;
}

async function changeShift(db: Query, shift: number, path: string, form: FormData, timezone: string) {
  if (path === '/dispo/sichtbarkeit') {
    const visibility = field(form, 'visibility', 10);
    requireInput(visibility === 'pool' || visibility === 'invite', 'Sichtbarkeit prüfen.');
    const published = await db.query(`UPDATE shifts SET visibility=$1,placement_revision=placement_revision+1
      WHERE id=$2 AND visibility='draft' AND starts>$3 AND cancelled_at IS NULL`, [visibility, shift, new Date().toISOString()]);
    requireInput(published.rowCount === 1, 'Diese Schicht ist bereits veröffentlicht oder hat begonnen.');
  } else if (path === '/dispo/einladen') await inviteToShift(db, shift, id(form, 'person'));
  else await assign(db, shift, id(form, 'person'), id(form, 'revision'), timezone);
  return `/dispo#shift-${shift}`;
}

async function addEvent(db: Query, form: FormData, creator: string) {
  const request = eventCreationRequest(form);
  requireInput(request, 'Bitte prüfe das Einsatzformular und sende es erneut.');
  const prior = await first<{ id: number; creator_auth_id: string }>(db,
    'SELECT id,creator_auth_id FROM events WHERE creation_request=$1', [request]);
  if (prior) {
    requireInput(prior.creator_auth_id === creator, 'Öffne das Formular für diesen Einsatz erneut.');
    return `/dispo#event-${prior.id}`;
  }
  const result = await db.query<{ id: number }>(`INSERT INTO events
    (title,location,reference,instructions,creation_request,creator_auth_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
  [eventField(form, 'title', 120), eventField(form, 'location', 180), eventField(form, 'reference', 250, false),
    eventField(form, 'instructions', 2000, false), request, creator]);
  return `/dispo#event-${result.rows[0].id}`;
}

export async function submitPlanning(db: Query, path: string, form: FormData, timezone: string, creator: string, shiftSecret: string) {
  switch (path) {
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
      await db.query(`UPDATE people SET status=$1,review_note=$2 WHERE id=$3 AND role='staff' AND status<>'active'`,
        [status, field(form, 'note', 1000, false), id(form, 'person')]);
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
    case '/dispo/einsatz': return addEvent(db, form, creator);
    case '/dispo/schicht': return addShift(db, form, creator, shiftSecret);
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
