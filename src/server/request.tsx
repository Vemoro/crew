import { adminFailure } from './admin-failure';
import { planningShiftPath } from '../planning-links';
import { readOfferFilters } from '../views/offer-filters';
import type { Pool } from 'pg';
import { passwordView, versionView } from '../views/account';
import { adminHome, adminShiftPage } from '../views/admin';
import { authView, shiftView, staffHome } from '../views/staff';
import { serveShift } from './shift-pages';
import { page } from '../views/ui';
import { publishShiftPreview, type PublishDraft } from '../views/publish-shift';
import { replacementPath } from '../views/shift-replacement';
import { createAccountActions, sessionOwner } from './accounts';
import { submitPlanning, submitStaff } from './actions';
import { reviewAdvertisement, showAdvertisement, submitAdvertisement } from './advertisement-routes';
import type { Person } from './auth';
import { createPool, first, writeTransaction } from './db';
import { eventCreationRequest, formSessionContext, id, readForm, recordId, requireFormSession } from './forms';
import { deskPreview, showDeskEvent, submitDeskEvent } from './desk-event';
import { deskEventPath, readDeskDraft } from './desk-projects';
import { AvailabilityConflictError, EvidenceInputError, FormFieldError, InputError, InterestAnswerCountError, InterestAnswerError, PlanningRepeatError, publishAudience, QualificationEditError, requireInput, ShiftStartedError } from './inputs';
import { createReadinessHandler } from './readiness';
import { advertisementApplicationReference, servePublicAdvertisement } from './public-advertisement-actions';
import { showAdvertisementApplication, submitAdvertisementApplication } from './advertisement-applications';
import { isReplacementRequestKey, qualificationRequestUnavailable, qualificationReviewLocation } from './qualifications';
import { requirePublishableQualifications } from './qualification-names';
import { shiftQualificationRef } from './shift-qualification';
import { shiftCapacityPath, shiftEventTitle } from './planning';
import { submitUnavailableDay, UnavailableDayError, unavailableDayPath } from './unavailable-days';
import { getShiftReplacement, submitShiftReplacement } from './shift-replacement-route';
import { servePersonalHistory } from './staff-history-route';
import { reviewStaffFilter, staffFilterPath, staffFilterSubmission } from './staff-filters';
import { personalHistoryPath } from '../views/staff-responses';
import { webConfig } from './web-config';
import { demoEmail, demoStartPath } from './demo-preview';
import { demoFailure, serveDemoAccess } from './demo-preview-route';
import { demoEntryView } from '../views/demo-entry';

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

function failureReturn(user: Person | undefined, path: string, error: InputError, form?: FormData) {
  if (user?.role === 'admin' && error instanceof PlanningRepeatError) {
    return error.target === 'event' ? { href: `/dispo#event-${error.id}`, label: 'Zum vorhandenen Einsatz' }
      : { href: planningShiftPath(error.id), label: 'Zur vorhandenen Schicht' };
  }
  if (user?.role === 'staff') return staffFormReturn(user, path, form);
  if (user?.role === 'admin' && form?.has('personalfilter')) {
    const filter = reviewStaffFilter(form.get('personalfilter'));
    return { href: `/dispo${filter ? `?${filter}` : ''}#personal`, label: 'Zur Personalliste' };
  }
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
  if (user.role === 'admin' && (path === '/dispo/schicht-bearbeiten' || path === shiftCapacityPath)) {
    requireFormSession(form, formSessionContext(session),
      `Das Formular gehört zu einer früheren Sitzung. Öffne ${path === shiftCapacityPath ? 'die aktuelle Schicht' : 'den aktuellen Schichtentwurf'}.`);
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
      : 'Das Formular gehört zu einer früheren Sitzung. Prüfe die Einsatzangaben erneut am aktuellen Einsatz.';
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

async function reviewPublication(pool: Pool, session: string, form: FormData, timezone: string) {
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
  requireCurrentFormSession(current, '/dispo/sichtbarkeit', form, session);
  const shift = id(form, 'shift');
  const audience = publishAudience(form.get('audience'));
  const revision = id(form, 'revision');
  const draft = await first<PublishDraft & { requirements: string }>(pool,
    `SELECT s.title,${shiftEventTitle},s.starts,s.ends,s.requirements FROM shifts s JOIN events e ON e.id=s.event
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
  link = { href: user?.role === 'admin' ? '/dispo' : '/', label: 'Zur Übersicht' }, demo = false) {
  return page({ user, formContext, registrationOpen, demo, title: 'Hinweis', children:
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

async function renderPlanningFailure(pool: Pool, user: Person | undefined, path: string, form: FormData | undefined,
  error: InputError, timezone: string, context: string, secret: string, enabled: boolean) {
  if (user?.role !== 'admin' || !form) return;
  const details = await adminFailure(pool, path === '/dispo/desk-projekt' ? '/dispo/einsatz' : path, form, error);
  if (!details) return;
  if (details.shift) {
    const target = await adminShiftPage(pool, user, timezone, context, { shift: details.shift }, details);
    if (target) return target;
  }
  if (path === '/dispo/desk-projekt') details.form?.delete('creationRequest');
  const attempt = eventCreationRequest(form);
  const draft = path === '/dispo/einsatz' && attempt ? readDeskDraft(form, attempt, context, secret) : undefined;
  const staffFilter = details.person && reviewStaffFilter(form.get('personalfilter'));
  return adminHome(pool, user, timezone, context, secret, details, undefined,
    staffFilter ? new URLSearchParams({ personalfilter: staffFilter }) : undefined, { enabled, draft });
}

function createPageHandler(pool: Pool, config: ReturnType<typeof webConfig>, timezone: string, secret: string,
  respond: ReturnType<typeof createResponder>, notice: (message: string, user?: Person, context?: string) => string) {
  const { registrationOpen } = config;
  const demo = Boolean(config.demo);
  const redirect = (location: string) => respond(null, 303, { Location: location });
  return async function get(path: string, user: Person | undefined, context: string, query: URLSearchParams, staleSession?: string, session?: string) {
    if (!demo && path === '/konto/version') return user ? respond(versionView(user, context), 200) : redirect('/anmelden');
    if (path === '/konto/passwort') return user ? respond(passwordView(user, context), 200) : redirect('/anmelden');
    if (path === personalHistoryPath) {
      return await servePersonalHistory(pool, user, timezone, context, secret, session, query, respond)
        ?? respond(notice('Die Seite ist nicht verfügbar.', user, context), 404);
    }
    const evidence = await serveEvidence(pool, path, user, context, respond);
    if (evidence) return evidence;
    const shift = await serveShift(pool, path, user, timezone, context, respond, query, session, demo);
    if (shift) return shift;
    const advertisement = await showAdvertisement(pool, user, path, timezone, context);
    if (advertisement) return respond(advertisement, 200);
    if ((path === replacementPath || path === deskEventPath) && user?.role === 'admin') {
      const body = path === replacementPath ? await getShiftReplacement(pool, user, context, timezone, recordId(query.get('schicht')))
        : await showDeskEvent(pool, user, recordId(query.get('einsatz')), context, config.desk);
      if (body) return respond(body, 200);
    }
    if (!['/', '/registrieren', '/anmelden', '/dispo'].includes(path)) return respond(notice('Die Seite ist nicht verfügbar.', user, context), 404);
    if (user?.role === 'admin') return path === '/dispo' ? respond(await adminHome(pool, user, timezone, context, secret, undefined, recordId(query.get('profil')), query, { enabled: Boolean(config.desk) }), 200) : redirect('/dispo');
    if (path === '/dispo' || (user && path !== '/')) return redirect('/');
    if (!user && config.demo) return respond(demoEntryView(returnShift(query.get('schicht')), staleSession), 200);
    return respond(user ? await staffHome(pool, user, timezone, { ...profileQuery(context, query), demo }) : authView(path, registrationOpen,
      { shift: path === '/anmelden' ? returnShift(query.get('schicht')) : undefined, staleSession }), 200);
  };
}

function createFailureHandler(pool: Pool, config: ReturnType<typeof webConfig>, timezone: string, secret: string,
  notice: (message: string, user?: Person, context?: string, link?: { href: string; label: string }) => string) {
  const { registrationOpen } = config;
  return async function failure(path: string, error: InputError, query: URLSearchParams, user?: Person, form?: FormData, context = '', staleSession?: string) {
    const { message } = error;
    if (path === '/konto/passwort' && user) return passwordView(user, context, error);
    if (error instanceof AvailabilityConflictError && user?.role === 'staff') {
      return staffHome(pool, user, timezone, { formContext: context, availabilityConflict: { message, value: error.value } });
    }
    if (error instanceof UnavailableDayError && user?.role === 'staff') {
      return staffHome(pool, user, timezone, { formContext: context, unavailableError: { message, day: error.day } });
    }
    if (user?.role === 'staff' && form && path === '/qualifikation' && (error instanceof EvidenceInputError ||
      error instanceof QualificationEditError || error instanceof FormFieldError && error.field === 'name')) {
      return staffHome(pool, user, timezone, qualificationFailure(error, form, context));
    }
    if (path === '/anmelden' || (!user && path === '/registrieren')) return authView(path, registrationOpen,
      { message, form, shift: path === '/anmelden' ? returnShift(form?.get('schicht')) : undefined, switchingAccount: Boolean(user), staleSession });
    const advertisement = form && await showAdvertisement(pool, user, path, timezone, context, { error, form });
    if (advertisement) return advertisement;
    const planning = error instanceof PlanningRepeatError ? undefined : await renderPlanningFailure(pool, user, path, form, error, timezone, context, secret, Boolean(config.desk));
    if (planning) return planning;
    const shift = recordId(form?.get('shift'));
    if (user?.role === 'staff' && user.status === 'active' && path === '/interesse' && form && shift) {
      return (error instanceof ShiftStartedError ? null : await shiftView(pool, user, shift, timezone, context, {
        failure: interestFailure(error, form), filters: readOfferFilters(query),
      })) ?? notice(message, user, context, responseReturn);
    }
    return notice(message, user, context, failureReturn(user, path, error, form));
  }
}

async function accountResponse(pool: Pool, accounts: ReturnType<typeof createAccountActions>, respond: ReturnType<typeof createResponder>,
  registrationOpen: boolean, request: Request, path: string, form: FormData, session?: string, peer?: string) {
  const result = await accounts.submit(request, path, form, session, peer, returnShift(form.get('schicht')));
  if ('applicationSaved' in result) {
    const current = await sessionOwner(pool, session);
    return respond(authView('/anmelden', registrationOpen, { savedApplication: true, switchingAccount: Boolean(current),
      staleSession: current ? undefined : accounts.staleSessionProof(request) }), 200);
  }
  return respond(null, 303, { Location: result.destination }, result.cookies);
}
export function createCrewHandler(pool: Pool, authPool: Pool, config: ReturnType<typeof webConfig>, timezone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const { origin, registrationOpen } = config;
  const secret = process.env.CREW_AUTH_SECRET ?? '';
  const accounts = createAccountActions(pool, authPool, config);
  const respond = createResponder(origin);
  const readiness = createReadinessHandler(pool, authPool, respond);
  const notice = (message: string, user?: Person, context?: string, link?: { href: string; label: string }) =>
    noticePage(message, registrationOpen, user, context, link, Boolean(config.demo && user));
  const get = createPageHandler(pool, config, timezone, secret, respond, notice);
  const redirect = (location: string, cookies?: string[]) => respond(null, 303, { Location: location }, cookies);
  const failure = createFailureHandler(pool, config, timezone, secret, notice);
  return async (request: Request, peer?: string) => {
    const { pathname: path, searchParams } = new URL(request.url);
    const application = advertisementApplicationReference(path);
    let user: Person | undefined;
    let session: string | undefined;
    let form: FormData | undefined;
    try {
      if (path === '/ready' && ['GET', 'HEAD'].includes(request.method)) return await readiness(request.method);
      const preview = await serveDemoAccess(pool, config, secret, respond, request, path, peer);
      if (preview) return preview;
      if (application && config.demo) return respond(null, 404);
      if (!application && (path === '/anzeigen' || path.startsWith('/anzeigen/')))
        return await servePublicAdvertisement(pool, request.method, path, respond, config.demo ? undefined : registrationOpen);
      if (path === '/api/auth' || path.startsWith('/api/auth/')) return respond(notice('Die Seite ist nicht verfügbar.'), 404);
      session = await accounts.currentSession(request);
      user = await sessionOwner(pool, session);
      if (config.demo && user && (user.email !== demoEmail || user.role !== 'staff' || user.status !== 'active')) return respond(null, 403);
      if (request.method === 'GET' || request.method === 'HEAD') {
        const context = formSessionContext(session);
        const result = application ? await showAdvertisementApplication(pool, application, user, timezone, secret, context, respond)
          : await get(path, user, context, searchParams, user ? undefined : accounts.staleSessionProof(request), session);
        return request.method === 'HEAD' ? new Response(null, result) : result;
      }
      if (request.method !== 'POST') return respond(notice('Die Seite ist nicht verfügbar.', user, formSessionContext(session)), 405, { Allow: 'GET, HEAD, POST' });
      requireInput(request.headers.get('origin') === origin, 'Der Ursprung des Formulars stimmt nicht. Öffne Crew über seine konfigurierte Adresse.');
      requireInput(registrationOpen || path !== '/registrieren', 'Die Selbstregistrierung ist derzeit pausiert.');
      const account = ['/anmelden', '/registrieren', '/abmelden', '/konto/passwort'].includes(path) || (path === demoStartPath && config.demo);
      requireInput(account || user, 'Bitte melde dich an.');
      form = await readForm(request);
      if (path === demoStartPath && [...form.keys()].some(key =>
        !['schicht', 'staleSession'].includes(key) || form?.getAll(key).length !== 1)) return respond(null, 422);
      if (account) return await accountResponse(pool, accounts, respond, registrationOpen, request, path, form, session, peer);
      requireInput(session, 'Bitte melde dich an.');
      if (application) return await submitAdvertisementApplication(pool, application, form, session, timezone, secret, respond);
      if (path === staffFilterPath && user?.role === 'admin') {
        const submitted = staffFilterSubmission(form);
        return submitted.location ? redirect(submitted.location) : get('/dispo', user, formSessionContext(session), submitted.params);
      }
      if (path === replacementPath) {
        const result = await submitShiftReplacement(pool, session, form, timezone, secret);
        return result.status === undefined ? redirect(result.location) : respond(result.body, result.status);
      }
      if (path === '/dispo/desk-projekt') return respond(await deskPreview(pool, session, user, form, timezone, config.desk, secret), 200);
      if (path === deskEventPath) {
        const result = await submitDeskEvent(pool, user, session, form, config.desk, secret);
        if (!result) return respond(null, 404);
        return 'destination' in result ? redirect(result.destination) : respond(result.body, result.status);
      }
      const submitted = form;
      const activeSession = session;
      if (path === '/dispo/sichtbarkeit' && !form.has('publishAudience') && user?.role === 'admin') {
        return respond(await reviewPublication(pool, session, form, timezone), 200);
      }
      const approval = user?.role === 'admin' && await reviewAdvertisement(pool, path, form, session, timezone, secret);
      if (approval) return respond(approval, 200);
      const destination = await writeTransaction(pool, async db => {
        const current = await sessionOwner(db, activeSession);
        requireInput(current, 'Bitte melde dich an.');
        requireCurrentFormSession(current, path, submitted, session);
        if (current.role === 'staff' && path === unavailableDayPath)
          return submitUnavailableDay(db, current.id, activeSession, submitted, timezone);
        if (current.role === 'staff') return submitStaff(db, current, path, submitted, timezone);
        const context = formSessionContext(activeSession);
        return await submitAdvertisement(db, path, submitted, context, timezone, secret)
          ?? submitPlanning(db, path, submitted, timezone, current.auth_id, secret, context);
      });
      return destination ? redirect(destination) : respond(notice('Die Seite ist nicht verfügbar.', user, formSessionContext(session)), 404);
    } catch (error) {
      if (config.demo && path === demoStartPath)
        return demoFailure(respond, error, returnShift(form?.get('schicht')), accounts.staleSessionProof(request));
      if (error instanceof InputError) {
        const current = await sessionOwner(pool, session);
        return respond(await failure(path, error, searchParams, current, form, formSessionContext(session),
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
