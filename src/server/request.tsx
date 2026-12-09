import type { Pool } from 'pg';
import { passwordView } from '../views/account';
import { adminHome, type Failure } from '../views/admin';
import { authView, shiftView, staffHome } from '../views/staff';
import { page } from '../views/ui';
import { publishShiftPreview } from '../views/publish-shift';
import { advertisementDraftView } from '../views/advertisement-draft';
import { advertisementApprovalView } from '../views/advertisement-approval';
import { createAccountActions, sessionOwner } from './accounts';
import { submitPlanning, submitStaff } from './actions';
import { advertisementDraft, changedAdvertisement, saveAdvertisementDraft } from './advertisement-drafts';
import { advertisementApprovals, reviewAdvertisementApproval, saveAdvertisementApproval } from './advertisement-approvals';
import { advertisementPortals, portalAction, saveAdvertisementPortal } from './advertisement-portals';
import type { Person } from './auth';
import { createPool, first, writeTransaction, type Query } from './db';
import { formSessionContext, id, readForm, requireFormSession } from './forms';
import { AvailabilityConflictError, EvidenceInputError, FormFieldError, FormSessionError, InputError, InterestAnswerCountError, InterestAnswerError, publishAudience, QualificationEditError, requireInput, VisibilityInputError } from './inputs';
import { schemaReady } from './schema';
import { ShiftTimeInputError } from './shift-time';
import { publicAdvertisements } from './public-advertisements';
import { servePublicAdvertisement, submitPublicAdvertisement } from './public-advertisement-actions';
import { webConfig } from './web-config';

const profileFormPath = (path: string) => path === '/verfuegbarkeit' || path === '/qualifikation';
const responseReturn = { href: '/#bewerbungen', label: 'Zu meinen Rückmeldungen' };
const profileReturn = { href: '/#profil', label: 'Zum aktuellen Profil' };

function staffFormReturn(path: string) {
  if (path === '/absagen') return responseReturn;
  if (profileFormPath(path)) return profileReturn;
}

function requireCurrentFormSession(user: Person, path: string, form: FormData, session?: string) {
  if (user.role === 'staff' && profileFormPath(path)) requireFormSession(form, formSessionContext(session));
  if (user.role === 'staff' && path === '/interesse') requireFormSession(form, formSessionContext(session),
    'Das Formular gehört zu einer früheren Sitzung. Bitte öffne die Schichtdetails erneut.');
  if (user.role === 'staff' && path === '/absagen') requireFormSession(form, formSessionContext(session),
    'Das Formular gehört zu einer früheren Sitzung. Bitte öffne deine aktuellen Rückmeldungen.');
  if (user.role === 'admin' && path === '/dispo/sichtbarkeit') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe den Empfängerkreis erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && path === '/dispo/schicht-zuruecknehmen') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Öffne die Rückfrage erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && path === '/dispo/platz-freigeben') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Öffne die Platzfreigabe erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && (path === '/dispo/einsatz-korrigieren' || path === '/dispo/einsatz-referenz')) {
    const message = path === '/dispo/einsatz-referenz'
      ? 'Das Formular gehört zu einer früheren Sitzung. Öffne die externe Referenz erneut am aktuellen Einsatz.'
      : 'Das Formular gehört zu einer früheren Sitzung. Prüfe Ort und Hinweise erneut am aktuellen Einsatz.';
    requireFormSession(form, formSessionContext(session), message);
  }
  if (user.role === 'admin' && path === '/dispo/einteilen') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe die Rückmeldungen erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && path === '/dispo/einladen') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Öffne den Einladungsdialog erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && path === '/dispo/kontozugang') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Öffne die Rückfrage zum Kontozugang erneut im Personalprofil.');
  }
  if (user.role === 'admin' && path === '/dispo/freigabe') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe die Bewerbung erneut im aktuellen Personalprofil.');
  }
  if (user.role === 'admin' && path === '/dispo/nachforderung-zuruecknehmen') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Öffne die Rückfrage zur Nachforderung erneut im Personalprofil.');
  }
  if (user.role === 'admin' && path === '/dispo/nachforderung') {
    requireFormSession(form, formSessionContext(session),
      'Das Formular gehört zu einer früheren Sitzung. Erfasse die Nachforderung erneut im aktuellen Personalprofil.');
  }
  if (user.role === 'admin' && (path === '/dispo/nachweis' || path === '/dispo/nachweis-zuruecknehmen')) {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe den Nachweis erneut im aktuellen Personalprofil.');
  }
}

function recordId(value: unknown) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : undefined;
}

function advertisementShift(path: string) {
  return recordId(/^\/dispo\/anzeigenentwurf\/(\d+)$/.exec(path)?.[1]);
}

async function showAdvertisement(db: Query, user: Person | undefined, path: string, timezone: string, context: string,
  failure?: { error: InputError; form: FormData }) {
  const shift = advertisementShift(path);
  if (!shift || user?.role !== 'admin') return undefined;
  const entry = await advertisementDraft(db, shift);
  if (!entry || !entry.eligible && !entry.draft && !failure) return undefined;
  const error = failure?.error;
  const form = failure?.form;
  const feedback = error instanceof FormFieldError
    ? ['channel','portalReference'].includes(error.field) || form?.get('revision') === String(entry.draft?.revision ?? 0)
      ? { message: error.message, field: error.field, form } : { message: changedAdvertisement }
    : error ? { message: error.message } : undefined;
  const [history, portals, publicLinks] = await Promise.all([
    advertisementApprovals(db, shift, entry, timezone), advertisementPortals(db, shift), publicAdvertisements(db, shift),
  ]);
  return advertisementDraftView(user, shift, entry, timezone, context, { history, portals, publicLinks }, feedback);
}

async function submitAdvertisement(db: Query, path: string, form: FormData, context: string, timezone: string, secret: string) {
  const shift = advertisementShift(path);
  if (!shift) return undefined;
  requireFormSession(form, context, 'Das Anzeigenformular gehört zu einer früheren Sitzung. Öffne die aktuelle Fassung.');
  const operation = portalAction(form);
  if (operation) await saveAdvertisementPortal(db, shift, operation, form);
  else if (form.get('advertisementAction') === 'approve') await saveAdvertisementApproval(db, shift, timezone, context, secret, form);
  else if (!await submitPublicAdvertisement(db, shift, timezone, form)) await saveAdvertisementDraft(db, shift, form);
  return `/dispo/anzeigenentwurf/${shift}`;
}

async function reviewAdvertisement(pool: Pool, shift: number, form: FormData, session: string, timezone: string, secret: string) {
  const context = formSessionContext(session);
  return writeTransaction(pool, async db => {
    const user = await sessionOwner(db, session);
    requireInput(user?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
    requireFormSession(form, context, 'Das Anzeigenformular gehört zu einer früheren Sitzung. Öffne die aktuelle Fassung.');
    return advertisementApprovalView(user, shift, await reviewAdvertisementApproval(db, shift, timezone, context, secret, form), context);
  });
}

async function reviewPlanningAction(pool: Pool, path: string, form: FormData, session: string, timezone: string, secret: string) {
  if (path === '/dispo/sichtbarkeit' && !form.has('publishAudience')) return reviewPublication(pool, session, form);
  const shift = advertisementShift(path);
  if (shift && form.get('advertisementAction') === 'review') return reviewAdvertisement(pool, shift, form, session, timezone, secret);
}

function submitCurrentForm(pool: Pool, path: string, form: FormData, session: string, timezone: string, secret: string) {
  const context = formSessionContext(session);
  return writeTransaction(pool, async db => {
    const current = await sessionOwner(db, session);
    requireInput(current, 'Bitte melde dich an.');
    requireCurrentFormSession(current, path, form, session);
    if (current.role === 'staff') return submitStaff(db, current, path, form, timezone);
    return await submitAdvertisement(db, path, form, context, timezone, secret)
      ?? submitPlanning(db, path, form, timezone, current.auth_id, secret, context);
  });
}

function returnShift(value: unknown) {
  return typeof value === 'string' && /^\d{1,10}$/.test(value) ? recordId(value) : undefined;
}

async function checkReadiness(pool: Pool, method: string, respond: ReturnType<typeof createResponder>) {
  const headers = { 'Content-Type': 'text/plain' };
  if (!await schemaReady(pool)) {
    return respond(method === 'HEAD' ? null : 'Crew benötigt die aktuelle Datenbankmigration.', 503, headers);
  }
  await pool.query(`SELECT (SELECT application_revision FROM people LIMIT 1),
    (SELECT revision FROM qualification_requests LIMIT 1), (SELECT creation_request FROM events LIMIT 1),
    (SELECT creator_auth_id FROM events LIMIT 1), (SELECT draft_request FROM shifts LIMIT 1),
    (SELECT revision FROM advertisement_drafts LIMIT 1), (SELECT snapshot FROM advertisement_approvals LIMIT 1),
    (SELECT revision FROM advertisement_portals LIMIT 1), (SELECT reference FROM public_advertisements LIMIT 1)`);
  return respond(method === 'HEAD' ? null : 'OK', 200, headers);
}

function profileQuery(context: string, query: URLSearchParams) {
  const requestKey = query.get('nachforderung') ?? undefined;
  return { formContext: context, replacementId: requestKey === undefined ? recordId(query.get('nachweis')) : undefined, requestKey };
}

const pdfHeaders = { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="qualifikationsnachweis.pdf"' };

async function reviewFile(pool: Pool, path: string, user?: Person) {
  const match = /^\/nachweis\/(\d+)\/pruefung\/(\d+)$/.exec(path);
  if (!match || user?.role !== 'admin') return undefined;
  const id = recordId(match[1]);
  const revision = recordId(match[2]);
  if (!id || !revision) return undefined;
  return first<{ evidence: Buffer | null; id: number; person: number; current: boolean }>(pool,
    'SELECT id, person, revision=$2 AS current, CASE WHEN revision=$2 THEN evidence END AS evidence FROM qualifications WHERE id=$1 AND revision >= $2',
    [id, revision]);
}

async function adminFailure(pool: Pool, path: string, form: FormData, error: InputError): Promise<Failure | undefined> {
  const { message } = error;
  const event = recordId(form.get('event'));
  const shift = recordId(form.get('shift'));
  const person = recordId(form.get('person'));
  if (path === '/dispo/einsatz') return { type: 'event', message,
    form: error instanceof FormSessionError ? undefined : form, field: error instanceof FormFieldError ? error.field : undefined };
  if (event && path === '/dispo/einsatz-referenz' && await first(pool, 'SELECT 1 FROM events WHERE id=$1', [event])) {
    const invalidReference = error instanceof FormFieldError && error.field === 'reference';
    return { type: 'reference', event, message, form: invalidReference ? form : undefined, field: invalidReference ? error.field : undefined };
  }
  if (event && ['/dispo/schicht', '/dispo/einsatz-korrigieren'].includes(path) && await first(pool, 'SELECT 1 FROM events WHERE id=$1', [event])) {
    return { type: path.endsWith('korrigieren') ? 'correction' : 'shift', event, message,
      form: error instanceof FormSessionError ? undefined : form, field: error instanceof FormFieldError ? error.field : undefined,
      timeErrors: error instanceof ShiftTimeInputError ? error.fields : undefined };
  }
  if (shift && ['/dispo/schicht-zuruecknehmen','/dispo/platz-freigeben','/dispo/einteilen','/dispo/einladen','/dispo/sichtbarkeit'].includes(path)
    && await first(pool, 'SELECT 1 FROM shifts WHERE id=$1', [shift])) {
    return { shift, message, audienceError: error instanceof VisibilityInputError };
  }
  if (person && ['/dispo/kontozugang','/dispo/nachforderung','/dispo/nachforderung-zuruecknehmen','/dispo/freigabe'].includes(path)
    && await first(pool, "SELECT 1 FROM people WHERE id=$1 AND role='staff'", [person])) {
    if (path === '/dispo/freigabe') return { type: 'application', person, message };
    if (path === '/dispo/kontozugang') return { type: 'account-access', person, message };
    if (path === '/dispo/nachforderung-zuruecknehmen') return { type: 'request-withdrawal', person, message };
    return path === '/dispo/nachforderung'
      ? { type: 'request', person, message, form: error instanceof FormSessionError ? undefined : form,
        field: error instanceof FormFieldError ? error.field : undefined } : { person, message };
  }
  const qualification = recordId(form.get('qualification'));
  if (qualification && ['/dispo/nachweis','/dispo/nachweis-zuruecknehmen'].includes(path)) {
    const owner = await first<{ person: number }>(pool, 'SELECT person FROM qualifications WHERE id=$1', [qualification]);
    if (owner) return { person: owner.person, message };
  }
}

async function reviewPublication(pool: Pool, session: string, form: FormData) {
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
  const shift = id(form, 'shift');
  const audience = publishAudience(form.get('audience'));
  const draft = await first<{ title: string; event_title: string }>(pool,
    `SELECT s.title,e.title AS event_title FROM shifts s JOIN events e ON e.id=s.event
     WHERE s.id=$1 AND s.visibility='draft' AND s.starts>$2 AND s.cancelled_at IS NULL`, [shift, new Date().toISOString()]);
  requireInput(draft, 'Diese Schicht ist bereits veröffentlicht oder hat begonnen.');
  return publishShiftPreview(current, shift, draft, audience, formSessionContext(session));
}

function createResponder(origin: string) {
  const baseHeaders = {
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; worker-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    ...(origin.startsWith('https:') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  return (body: BodyInit | null, status: number, headers: Record<string, string> = {}, cookies: string[] = []) => {
    const responseHeaders = new Headers({ ...baseHeaders, 'Content-Type': 'text/html; charset=utf-8', ...headers });
    for (const cookie of cookies) responseHeaders.append('Set-Cookie', cookie);
    return new Response(body, { status, headers: responseHeaders });
  };
}

function noticePage(message: string, registrationOpen: boolean, user?: Person, formContext?: string,
  link = { href: user?.role === 'admin' ? '/dispo' : '/', label: 'Zur Übersicht' }) {
  return page({ user, formContext, registrationOpen, title: 'Hinweis', children:
    <div className="narrow"><h1>Hinweis</h1><p role="alert">{message}</p><a href={link.href}>{link.label}</a></div> });
}

function interestFailure(error: InputError, form: FormData) {
  return { message: error.message, form, answerIndex: error instanceof InterestAnswerError ? error.index : undefined,
    invalidCount: error instanceof InterestAnswerCountError };
}

async function serveEvidence(db: Pool, path: string, user: Person | undefined, formContext: string, respond: ReturnType<typeof createResponder>) {
  const review = await reviewFile(db, path, user);
  if (review?.evidence) return respond(new Uint8Array(review.evidence), 200, pdfHeaders);
  if (review && !review.current) return respond(page({ user, formContext, title: 'Nachweisstand geändert', children:
    <div className="narrow"><h1>Nachweisstand geändert</h1>
      <p role="alert">Dieser Link gehört zu einem früheren Nachweisstand. Öffne den aktuellen Nachweis erneut.</p>
      <a href={`/dispo?profil=${review.person}&nachweis=${review.id}#nachweis-${review.id}`}>Zum aktuellen Nachweis in der Dispo</a></div> }), 409);
  const evidence = recordId(/^\/nachweis\/(\d+)$/.exec(path)?.[1]);
  if (evidence && user) {
    const file = await first<{ evidence: Buffer; person: number }>(db, 'SELECT person,evidence FROM qualifications WHERE id=$1', [evidence]);
    if (file?.evidence && (user.role === 'admin' || user.id === file.person)) return respond(new Uint8Array(file.evidence), 200, pdfHeaders);
  }
}

async function serveShift(db: Pool, path: string, user: Person | undefined, timezone: string, context: string, respond: ReturnType<typeof createResponder>) {
  const shift = recordId(/^\/schichten\/(\d+)$/.exec(path)?.[1]);
  if (!shift) return undefined;
  if (!user) return respond(null, 303, { Location: `/anmelden?schicht=${shift}` });
  if (user.role === 'staff' && user.status === 'active') {
    const body = await shiftView(db, user, shift, timezone, context);
    if (body) return respond(body, 200);
  }
}

export function createCrewHandler(pool: Pool, authPool: Pool, config: ReturnType<typeof webConfig>, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const { origin, registrationOpen } = config;
  const secret = process.env.CREW_AUTH_SECRET ?? '';
  const accounts = createAccountActions(pool, authPool, config);
  const respond = createResponder(origin);
  const redirect = (location: string, cookies?: string[]) => respond(null, 303, { Location: location }, cookies);
  const notice = (message: string, user?: Person, context?: string, link?: { href: string; label: string }) => noticePage(message, registrationOpen, user, context, link);

  async function failure(path: string, error: InputError, user?: Person, form?: FormData, context = '', staleSession?: string) {
    const { message } = error;
    if (path === '/konto/passwort' && user) return passwordView(user, context, error);
    if (error instanceof AvailabilityConflictError && user?.role === 'staff') {
      return staffHome(pool, user, timezone, { formContext: context, availabilityConflict: { message, value: error.value } });
    }
    if (user?.role === 'staff' && form && (error instanceof EvidenceInputError || error instanceof QualificationEditError)) {
      return staffHome(pool, user, timezone, error instanceof EvidenceInputError
        ? { formContext: context, evidenceFailure: { message, form, field: error.field }, replacementId: recordId(form.get('qualification')) }
        : { formContext: context, qualificationError: message });
    }
    if (path === '/anmelden' || (!user && path === '/registrieren')) return authView(path, registrationOpen,
      { message, form, shift: path === '/anmelden' ? returnShift(form?.get('schicht')) : undefined, switchingAccount: Boolean(user), staleSession });
    if (user?.role === 'admin' && form) {
      const advertisement = await showAdvertisement(pool, user, path, timezone, context, { error, form });
      if (advertisement) return advertisement;
      const details = await adminFailure(pool, path, form, error);
      if (details) return adminHome(pool, user, timezone, context, secret, details);
    }
    const shift = recordId(form?.get('shift'));
    if (user?.role === 'staff' && user.status === 'active' && path === '/interesse' && form && shift) {
      return await shiftView(pool, user, shift, timezone, context, interestFailure(error, form)) ?? notice(message, user, context);
    }
    return notice(message, user, context, user?.role === 'staff' ? staffFormReturn(path) : undefined);
  }

  async function get(path: string, user: Person | undefined, context: string, query: URLSearchParams, staleSession?: string) {
    if (path === '/konto/passwort') return user ? respond(passwordView(user, context), 200) : redirect('/anmelden');
    const evidence = await serveEvidence(pool, path, user, context, respond);
    if (evidence) return evidence;
    const shift = await serveShift(pool, path, user, timezone, context, respond);
    if (shift) return shift;
    const advertisement = await showAdvertisement(pool, user, path, timezone, context);
    if (advertisement) return respond(advertisement, 200);
    if (!['/', '/registrieren', '/anmelden', '/dispo'].includes(path)) return respond(notice('Die Seite ist nicht verfügbar.', user, context), 404);
    if (user?.role === 'admin') return path === '/dispo' ? respond(await adminHome(pool, user, timezone, context, secret, undefined, recordId(query.get('profil')), query), 200) : redirect('/dispo');
    if (path === '/dispo' || (user && path !== '/')) return redirect('/');
    return respond(user ? await staffHome(pool, user, timezone, profileQuery(context, query)) : authView(path, registrationOpen,
      { shift: path === '/anmelden' ? returnShift(query.get('schicht')) : undefined, staleSession }), 200);
  }

  return async (request: Request, peer?: string) => {
    const url = new URL(request.url);
    const path = url.pathname;
    let user: Person | undefined;
    let session: string | undefined;
    let form: FormData | undefined;
    try {
      if (path === '/ready' && ['GET', 'HEAD'].includes(request.method)) return await checkReadiness(pool, request.method, respond);
      if (path === '/anzeigen' || path.startsWith('/anzeigen/')) return await servePublicAdvertisement(pool, request.method, path, respond);
      if (path === '/api/auth' || path.startsWith('/api/auth/')) return respond(notice('Die Seite ist nicht verfügbar.'), 404);
      session = await accounts.currentSession(request);
      user = await sessionOwner(pool, session);
      if (request.method === 'GET' || request.method === 'HEAD') {
        const result = await get(path, user, formSessionContext(session), url.searchParams, user ? undefined : accounts.staleSessionProof(request));
        return request.method === 'HEAD' ? new Response(null, result) : result;
      }
      if (request.method !== 'POST') return respond(notice('Die Seite ist nicht verfügbar.', user, formSessionContext(session)), 405, { Allow: 'GET, HEAD, POST' });
      requireInput(request.headers.get('origin') === origin, 'Der Ursprung des Formulars stimmt nicht. Öffne Crew über seine konfigurierte Adresse.');
      requireInput(registrationOpen || path !== '/registrieren', 'Die Selbstregistrierung ist derzeit pausiert.');
      const account = ['/anmelden', '/registrieren', '/abmelden', '/konto/passwort'].includes(path);
      requireInput(account || user, 'Bitte melde dich an.');
      form = await readForm(request);
      if (account) {
        const result = await accounts.submit(request, path, form, session, peer, returnShift(form.get('schicht')));
        if ('applicationSaved' in result) {
          const current = await sessionOwner(pool, session);
          return respond(authView('/anmelden', registrationOpen, { savedApplication: true, switchingAccount: Boolean(current),
            staleSession: current ? undefined : accounts.staleSessionProof(request) }), 200);
        }
        return redirect(result.destination, result.cookies);
      }
      requireInput(session, 'Bitte melde dich an.');
      const review = user?.role === 'admin' && await reviewPlanningAction(pool, path, form, session, timezone, secret);
      if (review) return respond(review, 200);
      const destination = await submitCurrentForm(pool, path, form, session, timezone, secret);
      return destination ? redirect(destination) : respond(notice('Die Seite ist nicht verfügbar.', user, formSessionContext(session)), 404);
    } catch (error) {
      if (error instanceof InputError) {
        const current = await sessionOwner(pool, session);
        return respond(await failure(path, error, current, form, formSessionContext(session),
          current ? undefined : accounts.staleSessionProof(request)), 422);
      }
      console.error('Crew-Anfrage fehlgeschlagen.', error instanceof Error ? error.name : typeof error);
      return respond(notice('Die Anfrage konnte nicht abgeschlossen werden.'), 500);
    }
  };
}

let handler: ReturnType<typeof createCrewHandler> | undefined;
export function handleRequest(request: Request, peer?: string) {
  handler ??= createCrewHandler(createPool(), createPool(), webConfig(process.env));
  return handler(request, peer);
}
