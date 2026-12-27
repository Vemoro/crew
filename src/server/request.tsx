import { readOfferFilters } from '../views/offer-filters';
import type { Pool } from 'pg';
import { passwordView } from '../views/account';
import { adminHome, type Failure } from '../views/admin';
import { authView, shiftView, staffHome } from '../views/staff';
import { cancelledShiftView } from '../views/cancelled-shift';
import { page } from '../views/ui';
import { publishShiftPreview, type PublishDraft } from '../views/publish-shift';
import { createAccountActions, sessionOwner } from './accounts';
import { submitPlanning, submitStaff } from './actions';
import type { Person } from './auth';
import { createPool, first, writeTransaction } from './db';
import { eventCreationRequest, field, formSessionContext, id, readForm, requireFormSession } from './forms';
import { fetchDeskProject, prepareDeskDraft, readDeskDraft, type DeskConfig } from './desk-projects';
import { AvailabilityConflictError, EvidenceInputError, FormFieldError, FormSessionError, InputError, InterestAnswerCountError, InterestAnswerError, publishAudience, QualificationEditError, requireInput, ShiftStartedError, VisibilityInputError } from './inputs';
import { createReadinessHandler } from './readiness';
import { isReplacementRequestKey, qualificationRequestUnavailable, qualificationReviewLocation } from './qualifications';
import { QualificationLineError, requirePublishableQualifications } from './qualification-names';
import { shiftQualificationRef } from './shift-qualification';
import { ShiftTimeInputError } from './shift-time';
import { serveCalendar } from './shift-calendar';
import { submitUnavailableDay, UnavailableDayError, unavailableDayPath } from './unavailable-days';
import { webConfig } from './web-config';

const profileFormPath = (path: string) => path === '/verfuegbarkeit' || path === '/qualifikation' || path === unavailableDayPath;
const responseReturn = { href: '/#bewerbungen', label: 'Zu meinen Rückmeldungen' };
const profileReturn = { href: '/#profil', label: 'Zum aktuellen Profil' };

function staffFormReturn(user: Person, path: string, form?: FormData) {
  if (path === '/absagen' || path === '/interesse' || path === '/einladung-ablehnen') return responseReturn;
  if (path === '/qualifikation' && form?.has('qualificationShift')) return { href: '/#schichten', label: 'Zu den offenen Schichten' };
  if (path === '/qualifikation' && form?.has('requestKey')) {
    if (user.status !== 'active') return { href: '/#bewerbungen', label: 'Zu meiner Bewerbung' };
    if (isReplacementRequestKey(qualificationFormKey(form))) return profileReturn;
    return { href: '/#aufgaben', label: 'Zu den aktuellen Nachweisaufgaben' };
  }
  if (path === unavailableDayPath) return { href: '/#nicht-verfuegbar', label: 'Zu meinen nicht verfügbaren Tagen' };
  if (profileFormPath(path)) return profileReturn;
}

function qualificationFormKey(form: FormData) {
  const key = form.get('requestKey');
  return typeof key === 'string' ? key : undefined;
}

function requireCurrentFormSession(user: Person, path: string, form: FormData, session?: string) {
  const taskForm = path === '/qualifikation' && form.has('requestKey');
  if (taskForm) requireInput(user.role === 'staff', qualificationRequestUnavailable);
  if (user.role === 'staff' && profileFormPath(path)) requireFormSession(form, formSessionContext(session),
    taskForm ? qualificationRequestUnavailable : undefined);
  if (user.role === 'staff' && path === '/interesse') requireFormSession(form, formSessionContext(session),
    'Das Formular gehört zu einer früheren Sitzung. Bitte öffne die Schichtdetails erneut.');
  if (user.role === 'staff' && (path === '/absagen' || path === '/einladung-ablehnen')) requireFormSession(form, formSessionContext(session),
    'Das Formular gehört zu einer früheren Sitzung. Bitte öffne deine aktuellen Rückmeldungen.');
  if (user.role === 'admin' && path === '/dispo/sichtbarkeit') {
    requireFormSession(form, formSessionContext(session),
      'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe den Empfängerkreis erneut an der aktuellen Schicht.');
  }
  if (user.role === 'admin' && path === '/dispo/schicht-bearbeiten') {
    requireFormSession(form, formSessionContext(session), 'Das Formular gehört zu einer früheren Sitzung. Öffne den aktuellen Schichtentwurf.');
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
  if (user.role === 'admin' && (path === '/dispo/einladen' || path === '/dispo/einladung-zuruecknehmen')) {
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

function returnShift(value: unknown) {
  return typeof value === 'string' && /^\d{1,10}$/.test(value) ? recordId(value) : undefined;
}

function profileQuery(context: string, query: URLSearchParams) {
  const requestKey = query.get('nachforderung') ?? undefined;
  const replacementId = requestKey === undefined ? recordId(query.get('nachweis')) : undefined;
  const legacyRef = !requestKey && !replacementId ? shiftQualificationRef(query.get('nachweis-schicht'), query.get('anforderung')) : undefined;
  return { formContext: context, replacementId, requestKey, legacyRef, offerFilters: readOfferFilters(query) };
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
      timeErrors: error instanceof ShiftTimeInputError ? error.fields : undefined, line: error instanceof QualificationLineError ? error.line : undefined };
  }
  if (shift && (path === '/dispo/schicht-bearbeiten' || path === '/dispo/sichtbarkeit' && error instanceof QualificationLineError)
    && await first(pool, 'SELECT 1 FROM shifts WHERE id=$1', [shift])) {
    const formError = path === '/dispo/schicht-bearbeiten' && (error instanceof FormFieldError || error instanceof ShiftTimeInputError);
    return { type: 'draft-edit', shift, message, form: formError ? form : undefined,
      field: error instanceof FormFieldError ? error.field : undefined,
      timeErrors: error instanceof ShiftTimeInputError ? error.fields : undefined, line: error instanceof QualificationLineError ? error.line : undefined };
  }
  if (shift && ['/dispo/schicht-zuruecknehmen','/dispo/platz-freigeben','/dispo/einteilen','/dispo/einladen',
    '/dispo/einladung-zuruecknehmen','/dispo/sichtbarkeit'].includes(path)
    && await first(pool, 'SELECT 1 FROM shifts WHERE id=$1', [shift])) {
    return { shift, message, audienceError: error instanceof VisibilityInputError, shiftStarted: error instanceof ShiftStartedError };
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

async function reviewPublication(pool: Pool, session: string, form: FormData, timezone: string) {
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
  requireCurrentFormSession(current, '/dispo/sichtbarkeit', form, session);
  const shift = id(form, 'shift');
  const audience = publishAudience(form.get('audience'));
  const revision = id(form, 'revision');
  const draft = await first<PublishDraft & { requirements: string }>(pool,
    `SELECT s.title,e.title AS event_title,s.starts,s.ends,s.requirements FROM shifts s JOIN events e ON e.id=s.event
     WHERE s.id=$1 AND s.placement_revision=$2 AND s.visibility='draft'
       AND s.starts::timestamptz>statement_timestamp() AND s.cancelled_at IS NULL`, [shift, revision]);
  requireInput(draft, 'Der Schichtentwurf hat sich geändert, wurde bereits veröffentlicht oder hat begonnen.');
  requirePublishableQualifications(draft.requirements);
  return publishShiftPreview(current, shift, revision, draft, audience, formSessionContext(session), timezone);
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

function qualificationFailure(error: InputError, form: FormData, context: string): Parameters<typeof staffHome>[3] {
  const field = error instanceof EvidenceInputError ? error.field
    : error instanceof FormFieldError && error.field === 'name' ? 'name' : undefined;
  const legacyRef = shiftQualificationRef(form.get('qualificationShift'), form.get('qualificationLine'));
  return field ? { formContext: context, evidenceFailure: { message: error.message, form, field },
    replacementId: recordId(form.get('qualification')), requestKey: qualificationFormKey(form), legacyRef }
    : { formContext: context, qualificationError: error.message, legacyRef };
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
      <a href={qualificationReviewLocation(review)}>Zum aktuellen Nachweis in der Dispo</a></div> }), 409);
  const evidence = recordId(/^\/nachweis\/(\d+)$/.exec(path)?.[1]);
  if (evidence && user) {
    const file = await first<{ evidence: Buffer; person: number }>(db, 'SELECT person,evidence FROM qualifications WHERE id=$1', [evidence]);
    if (file?.evidence && (user.role === 'admin' || user.id === file.person)) return respond(new Uint8Array(file.evidence), 200, pdfHeaders);
  }
}

async function serveShift(db: Pool, path: string, user: Person | undefined, timezone: string, context: string,
  respond: ReturnType<typeof createResponder>, query: URLSearchParams) {
  const [, id, calendar] = /^\/schichten\/(\d+)(\/kalender\.ics)?$/.exec(path) ?? [];
  const shift = recordId(id);
  if (!shift) return undefined;
  if (calendar) return serveCalendar(db, shift, user?.role === 'staff' ? user.id : undefined, respond);
  if (!user) return respond(null, 303, { Location: `/anmelden?schicht=${shift}` });
  if (user.role === 'staff' && user.status === 'active') {
    const body = await shiftView(db, user, shift, timezone, context, { filters: readOfferFilters(query) })
      ?? await cancelledShiftView(db, user, shift, timezone, context);
    if (body) return respond(body, 200);
  }
}

async function deskPreview(pool: Pool, session: string, user: Person | undefined, form: FormData,
  timezone: string, desk: DeskConfig | undefined, secret: string) {
  requireInput(user?.role === 'admin', 'Der Desk-Abruf ist nur für die Dispo verfügbar.');
  const context = formSessionContext(session);
  requireFormSession(form, context);
  const project = await fetchDeskProject(desk, field(form, 'deskLink', 600));
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin' && current.auth_id === user.auth_id, 'Bitte melde dich erneut an.');
  const request = crypto.randomUUID();
  const draft = prepareDeskDraft(project, request, context, secret);
  const values = new FormData();
  for (const key of ['title','location','reference','instructions','deskLink']) {
    const value = form.get(key);
    if (typeof value === 'string') values.set(key, value);
  }
  values.set('creationRequest', request);
  if (!String(values.get('title') ?? '').trim() && project.name.length <= 120) values.set('title', project.name);
  return adminHome(pool, current, timezone, context, secret,
    { type: 'event', message: '', form: values }, undefined, undefined, { enabled: true, draft });
}

async function renderPlanningFailure(pool: Pool, user: Person | undefined, path: string, form: FormData | undefined,
  error: InputError, timezone: string, context: string, secret: string, enabled: boolean) {
  if (user?.role !== 'admin' || !form) return;
  const details = await adminFailure(pool, path === '/dispo/desk-projekt' ? '/dispo/einsatz' : path, form, error);
  if (!details) return;
  if (path === '/dispo/desk-projekt') details.form?.delete('creationRequest');
  const attempt = eventCreationRequest(form);
  const draft = path === '/dispo/einsatz' && attempt ? readDeskDraft(form, attempt, context, secret) : undefined;
  return adminHome(pool, user, timezone, context, secret, details, undefined, undefined, { enabled, draft });
}

function renderProfileFailure(pool: Pool, user: Person | undefined, path: string, form: FormData | undefined, error: InputError,
  timezone: string, context: string) {
  if (user?.role !== 'staff') return;
  if (error instanceof AvailabilityConflictError)
    return staffHome(pool, user, timezone, { formContext: context, availabilityConflict: { message: error.message, value: error.value } });
  if (error instanceof UnavailableDayError)
    return staffHome(pool, user, timezone, { formContext: context, unavailableError: error.message });
  if (form && path === '/qualifikation' && (error instanceof EvidenceInputError ||
    error instanceof QualificationEditError || error instanceof FormFieldError && error.field === 'name'))
    return staffHome(pool, user, timezone, qualificationFailure(error, form, context));
}

export function createCrewHandler(pool: Pool, authPool: Pool, config: ReturnType<typeof webConfig>, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const { origin, registrationOpen } = config;
  const secret = process.env.CREW_AUTH_SECRET ?? '';
  const accounts = createAccountActions(pool, authPool, config);
  const respond = createResponder(origin);
  const readiness = createReadinessHandler(pool, authPool, respond);
  const redirect = (location: string, cookies?: string[]) => respond(null, 303, { Location: location }, cookies);
  const notice = (message: string, user?: Person, context?: string, link?: { href: string; label: string }) => noticePage(message, registrationOpen, user, context, link);

  async function failure(path: string, error: InputError, user?: Person, form?: FormData, context = '', staleSession?: string) {
    const { message } = error;
    if (path === '/konto/passwort' && user) return passwordView(user, context, error);
    const profile = renderProfileFailure(pool, user, path, form, error, timezone, context);
    if (profile) return profile;
    if (path === '/anmelden' || (!user && path === '/registrieren')) return authView(path, registrationOpen,
      { message, form, shift: path === '/anmelden' ? returnShift(form?.get('schicht')) : undefined, switchingAccount: Boolean(user), staleSession });
    const planning = await renderPlanningFailure(pool, user, path, form, error, timezone, context, secret, Boolean(config.desk));
    if (planning) return planning;
    const shift = recordId(form?.get('shift'));
    if (user?.role === 'staff' && user.status === 'active' && path === '/interesse' && form && shift) {
      return (error instanceof ShiftStartedError ? null : await shiftView(pool, user, shift, timezone, context,
        { failure: interestFailure(error, form) })) ?? notice(message, user, context, responseReturn);
    }
    return notice(message, user, context, user?.role === 'staff' ? staffFormReturn(user, path, form) : undefined);
  }

  async function get(path: string, user: Person | undefined, context: string, query: URLSearchParams, staleSession?: string) {
    if (path === '/konto/passwort') return user ? respond(passwordView(user, context), 200) : redirect('/anmelden');
    const evidence = await serveEvidence(pool, path, user, context, respond);
    if (evidence) return evidence;
    const shift = await serveShift(pool, path, user, timezone, context, respond, query);
    if (shift) return shift;
    if (!['/', '/registrieren', '/anmelden', '/dispo'].includes(path)) return respond(notice('Die Seite ist nicht verfügbar.', user, context), 404);
    if (user?.role === 'admin') return path === '/dispo' ? respond(await adminHome(pool, user, timezone, context, secret, undefined, recordId(query.get('profil')), query, { enabled: Boolean(config.desk) }), 200) : redirect('/dispo');
    if (path === '/dispo' || (user && path !== '/')) return redirect('/');
    return respond(user ? await staffHome(pool, user, timezone, profileQuery(context, query)) : authView(path, registrationOpen,
      { shift: path === '/anmelden' ? returnShift(query.get('schicht')) : undefined, staleSession }), 200);
  }

  return async (request: Request, peer?: string) => {
    const { pathname: path, searchParams } = new URL(request.url);
    let user: Person | undefined;
    let session: string | undefined;
    let form: FormData | undefined;
    try {
      if (path === '/ready' && ['GET', 'HEAD'].includes(request.method)) return await readiness(request.method);
      if (path === '/api/auth' || path.startsWith('/api/auth/')) return respond(notice('Die Seite ist nicht verfügbar.'), 404);
      session = await accounts.currentSession(request);
      user = await sessionOwner(pool, session);
      if (request.method === 'GET' || request.method === 'HEAD') {
        const result = await get(path, user, formSessionContext(session), searchParams, user ? undefined : accounts.staleSessionProof(request));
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
      if (path === '/dispo/desk-projekt') return respond(await deskPreview(pool, session, user, form, timezone, config.desk, secret), 200);
      const submitted = form;
      const activeSession = session;
      if (path === '/dispo/sichtbarkeit' && !form.has('publishAudience') && user?.role === 'admin') {
        return respond(await reviewPublication(pool, session, form, timezone), 200);
      }
      const destination = await writeTransaction(pool, async db => {
        const current = await sessionOwner(db, activeSession);
        requireInput(current, 'Bitte melde dich an.');
        requireCurrentFormSession(current, path, submitted, session);
        if (current.role === 'staff' && path === unavailableDayPath)
          return submitUnavailableDay(db, current.id, activeSession, submitted, timezone);
        return current.role === 'staff' ? submitStaff(db, current, path, submitted, timezone)
          : submitPlanning(db, path, submitted, timezone, current.auth_id, secret, formSessionContext(session));
      });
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
