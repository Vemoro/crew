import type { ReactNode } from 'react';
import type { Person } from '../server/auth';
import { localCalendarDate } from '../server/calendar';
import { readDatabaseTime, rows, type Query } from '../server/db';
import { replyFormRevision } from '../server/forms';
import { changedInterest, missingRequirements, missingRequirementsForShift, overlappingAssignments,
  portalShiftDetail, portalShifts, type PortalShift, type Shift, type Requirement } from '../server/planning';
import { isLegacyQualification, qualificationNameLimit } from '../server/qualification-names';
import { readShiftQualification, type ShiftQualification, type ShiftQualificationRef } from '../server/shift-qualification';
import { isReplacementRequestKey, qualificationRequestKey, type Qualification, type QualificationRequest } from '../server/qualifications';
import { unavailableProfile } from '../server/unavailable-days';
import { locationFilterValue, offerFilterQuery, OfferFilters, type readOfferFilters } from './offer-filters';
import { AssignmentConflicts } from './assignment-conflicts';
import { UnavailableDays } from './unavailable-days';
import { Alert, Box, Confirmation, Empty, Form, Hidden, Field, Qualifications, Requests, ShiftFacts, Status,
  Submit, ambiguousShiftIds, date, money, page, valueOf, type StatusName } from './ui';

export function authView(path: string, registrationOpen: boolean, details?: {
  message?: string; form?: FormData; shift?: number; savedApplication?: boolean; switchingAccount?: boolean; staleSession?: string;
}) {
  const { savedApplication, switchingAccount } = details ?? {};
  const registering = path === '/registrieren' && registrationOpen;
  const title = savedApplication ? 'Deine Bewerbung wurde gespeichert' : switchingAccount ? 'Konto wechseln'
    : registering ? 'Für den Personalpool bewerben' : 'Bei Crew anmelden';
  return page({ title, registrationOpen: registrationOpen && !savedApplication && !switchingAccount, children: <div className="narrow"><h1>{title}</h1>
    {registering && <p>Die Dispo prüft deine Bewerbung. Den Status und deine Nachweise siehst du anschließend im Portal.</p>}
    {path === '/registrieren' && !registrationOpen && <p>Die Selbstregistrierung ist derzeit pausiert.</p>}
    {details?.shift && <p>Melde dich an, um die Schichtdetails zu öffnen.</p>}
    {savedApplication && <p>Die automatische Anmeldung ist fehlgeschlagen. Melde dich mit der E-Mail-Adresse und dem Passwort deiner Bewerbung an.</p>}
    {switchingAccount && <p>Dein bisheriges Konto bleibt bis zum erfolgreichen Wechsel angemeldet. <a href="/">Zum bisherigen Konto</a></p>}
    <Alert message={details?.message}/><Form action={registering ? '/registrieren' : '/anmelden'}>
      {details?.shift && <Hidden name="schicht" value={details.shift}/>}
      {details?.staleSession && <Hidden name="staleSession" value={details.staleSession}/>}
      {registering && <Field title="Name">{control => <input {...control} name="name" autoComplete="name" defaultValue={valueOf(details?.form,'name')} required maxLength={100}/>}</Field>}
      <Field title="E-Mail-Adresse">{control => <input {...control} type="email" name="email" autoComplete="email" defaultValue={valueOf(details?.form,'email')} required/>}</Field>
      <Field title="Passwort" hint={registering ? 'Mindestens 12 Zeichen.' : undefined}>{control =>
        <input {...control} name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'}
          required minLength={registering ? 12 : undefined} maxLength={128}/>}</Field>
      {registering && <Field title="Verfügbarkeit">{control => <textarea {...control} name="availability" maxLength={1000} defaultValue={valueOf(details?.form,'availability')}/>}</Field>}
      <Submit>{registering ? 'Bewerbung starten' : switchingAccount ? 'Zum neuen Konto wechseln' : 'Anmelden'}</Submit>
    </Form></div> });
}

const qualificationSelect = `SELECT id,person,name,valid_until,verified,revision,evidence IS NOT NULL AS has_evidence
  FROM qualifications`;
const requestSelect = 'SELECT name,note,state,revision FROM qualification_requests';

async function loadQualifications(db: Query, person: number) {
  return rows<Qualification>(db, `${qualificationSelect} WHERE person=$1 ORDER BY name`, [person]);
}

export interface ProofSnapshot { qualifications: Qualification[]; requests: QualificationRequest[] }

export function proofSnapshotColumns(person: '$1' | 'people.id', includeWithdrawn: boolean) {
  const requests = includeWithdrawn ? '' : " AND state<>'withdrawn'";
  return `ARRAY(SELECT to_json(q) FROM (${qualificationSelect} WHERE person=${person}) q ORDER BY q.name) AS qualifications,
    ARRAY(SELECT to_json(r) FROM (${requestSelect} WHERE person=${person}${requests}) r
      ORDER BY r.state IN ('done','withdrawn'),r.name) AS requests`;
}

export async function loadProofSnapshot(db: Query, person: number, includeWithdrawn: boolean) {
  // Both lists must see the same commit when Dispo reviews a proof.
  const [snapshot] = await rows<ProofSnapshot>(db, `SELECT ${proofSnapshotColumns('$1', includeWithdrawn)}`, [person]);
  return snapshot;
}

type EvidenceFailure = { message: string; form: FormData; field: 'evidence' | 'validUntil' | 'name' };
type AvailabilityConflict = { message: string; value: string };
type ProfileOptions = {
  formContext: string; evidenceFailure?: EvidenceFailure; qualificationError?: string; replacementId?: number; availabilityConflict?: AvailabilityConflict; legacyRef?: ShiftQualificationRef;
  unavailableError?: string;
};

function AvailabilityForm({ user, formContext, conflict }: { user: Person; formContext: string; conflict?: AvailabilityConflict }) {
  return <Form action="/verfuegbarkeit">
    <Hidden name="formContext" value={formContext}/><Hidden name="availabilityVersion" value={user.updatedAt.toISOString()}/>
    {conflict && <><Alert message={conflict.message}/><p><strong>Gespeicherte Verfügbarkeit</strong></p>
      <p className="preserve">{user.availability || 'Keine typische Verfügbarkeit hinterlegt.'}</p></>}
    <Field title="Typische Verfügbarkeit oder Hinweis" hint={conflict ? 'Dein bisher nicht gespeicherter Entwurf.' : undefined}>
      {control => <textarea {...control} name="availability" maxLength={1000} defaultValue={conflict?.value ?? user.availability}
        autoFocus={Boolean(conflict)}/>}</Field>
    {conflict && <p><a href="/#profil">Entwurf verwerfen</a></p>}
    <Submit>{conflict ? 'Änderung übernehmen' : 'Verfügbarkeit speichern'}</Submit>
  </Form>;
}

function Profile({ user, qualifications, today, formContext, evidenceFailure, qualificationError, replacementId, requestName, requestKey, requestMissing, legacy, legacyMissing, replacementRequest, availabilityConflict, unavailable }: ProfileOptions & {
  user: Person; qualifications: Qualification[]; today: string; requestName?: string; requestKey?: string; requestMissing?: boolean; legacy?: ShiftQualification; legacyMissing?: boolean; replacementRequest?: boolean; unavailable: ReactNode;
}) {
  const failedReplacement = evidenceFailure?.form.get('qualification');
  const replacement = qualifications.find(entry => entry.id === replacementId && (!failedReplacement ||
    evidenceFailure?.form.get('revision') === String(entry.revision)));
  const stale = Boolean(failedReplacement && !replacement);
  return <Box title="Profil und Qualifikationen" id="profil" tabIndex={-1}>
    <AvailabilityForm user={user} formContext={formContext} conflict={availabilityConflict}/>
    {unavailable}
    <Qualifications entries={qualifications} today={today} editable={user.status !== 'rejected'}/>
    <Alert focus id="nachweis-hinweis" message={stale ? 'Der Nachweis hat sich geändert. Öffne den aktuellen Nachweis erneut.' : qualificationError}/>
    {user.status === 'rejected' && requestMissing && <Alert message="Diese Nachforderung ist nicht verfügbar."/>}
    {user.status !== 'rejected' && <QualificationForm formContext={formContext} evidenceFailure={stale ? undefined : evidenceFailure}
      replacement={replacement} requestName={requestName} requestKey={requestKey} requestMissing={requestMissing || Boolean(replacementRequest && stale)} replacementRequest={replacementRequest} legacy={legacy} legacyMissing={legacyMissing}/>}
  </Box>;
}

function QualificationForm({ formContext, evidenceFailure, replacement, requestName, requestKey, requestMissing, legacy, legacyMissing, replacementRequest }: {
  formContext: string; evidenceFailure?: EvidenceFailure; replacement?: Qualification; requestName?: string; requestKey?: string; requestMissing?: boolean; legacy?: ShiftQualification; legacyMissing?: boolean; replacementRequest?: boolean;
}) {
  if (requestMissing && replacementRequest) return <section id="qualifikation-einreichen" tabIndex={-1}>
    <Alert message="Diese Nachforderung ist nicht verfügbar."/><p><a href="/#profil">Zum aktuellen Profil</a></p></section>;
  const nameError = evidenceFailure?.field === 'name' ? evidenceFailure.message : undefined;
  const fixedName = requestName ?? legacy?.name;
  const dateError = evidenceFailure?.field === 'validUntil' ? evidenceFailure.message : undefined;
  const fileError = evidenceFailure?.field === 'evidence' ? evidenceFailure.message : undefined;
  return <section id={replacement && !fixedName ? 'nachweis-ersetzen' : 'qualifikation-einreichen'} tabIndex={-1}>
    {requestMissing && <Alert message="Diese Nachforderung ist nicht verfügbar. Du kannst eine Qualifikation im Profil einreichen."/>}
    {legacyMissing && <><Alert message="Diese Qualifikationsanforderung ist nicht mehr verfügbar."/><p><a href="/#schichten">Zu den offenen Schichten</a></p></>}
    <Form action={replacement ? '/qualifikation#nachweis-hinweis' : '/qualifikation'} multipart id={replacement ? 'nachweis-formular' : undefined}
      confirmation={replacement ? 'nachweis-rueckfrage' : undefined}>
      <Hidden name="formContext" value={formContext}/>
      {requestKey && <Hidden name="requestKey" value={requestKey}/>}
      {legacy && <><Hidden name="qualificationShift" value={legacy.shift}/><Hidden name="qualificationLine" value={legacy.line}/>
        <Hidden name="qualificationShiftKey" value={legacy.key}/></>}
      {replacement ? <><h3>Nachweis bearbeiten: {replacement.name}</h3>
        <p>Die Dispo prüft den neuen Stand.</p>
        <Hidden name="qualification" value={replacement.id}/><Hidden name="revision" value={replacement.revision}/></> : <>
        <h3>Qualifikation einreichen</h3>
        <Field title="Bezeichnung" error={nameError}>{control => <input {...control} name="name" maxLength={fixedName ? undefined : qualificationNameLimit} required
          autoFocus={Boolean(nameError || fixedName)} readOnly={Boolean(fixedName)}
          defaultValue={fixedName ?? valueOf(evidenceFailure?.form, 'name')}/>}</Field></>}
      <Field title="Gültig bis (optional)" error={dateError}>{control => <input {...control} name="validUntil" type="date"
        autoFocus={Boolean(dateError)} defaultValue={dateError ? '' : valueOf(evidenceFailure?.form, 'validUntil', replacement?.valid_until)}/>}</Field>
      {replacement?.has_evidence && <Field title="Vorhandene PDF behalten">{control =>
        <input {...control} type="checkbox" name="keepEvidence" value="yes"
          defaultChecked={valueOf(evidenceFailure?.form, 'keepEvidence') === 'yes'}/>}</Field>}
      <Field title="Nachweis als PDF" hint={replacement?.has_evidence ? 'Wähle hier eine neue PDF bis 2 MB, wenn du die Datei ersetzen möchtest.' : 'Optional, bis 2 MB.'} error={fileError}>{control =>
        <div className="file-picker">
          <input {...control} name="evidence" type="file" accept="application/pdf" autoFocus={Boolean(fileError)}/>
          <div className="file-picker-control" hidden>
            <button type="button" className="quiet"><span id={`${control.id}-choose`}>Datei wählen</span></button>
            <span className="muted" role="status">Keine Datei ausgewählt</span>
          </div>
        </div>}</Field>
      {dateError && <p className="muted">Wenn du eine PDF einreichen möchtest, wähle sie vor dem erneuten Absenden aus.</p>}
      {replacement && <div data-confirm-fallback><Field title="Ich bestätige die Änderungen am Nachweis.">{control =>
        <input {...control} type="checkbox" name="confirmReplacement" value="yes" required/>}</Field></div>}
      {replacement && <p><a href="/#profil">Zurück zum Profil</a></p>}
      <Submit>{replacement ? 'Änderungen prüfen' : 'Qualifikation einreichen'}</Submit>
    </Form>
    {replacement && <dialog id="nachweis-rueckfrage" aria-labelledby="nachweis-rueckfrage-titel" aria-describedby="nachweis-rueckfrage-folge">
      <h3 id="nachweis-rueckfrage-titel">Nachweis ändern?</h3>
      <p id="nachweis-rueckfrage-folge">Die Änderungen an „{replacement.name}“ werden gespeichert. Eine neu ausgewählte PDF ersetzt die bisherige Datei. Die Dispo prüft den neuen Stand.</p>
      <div className="dialog-actions">
        <form method="dialog"><button className="quiet" type="submit" autoFocus>Abbrechen</button></form>
        <button form="nachweis-formular" type="submit" name="confirmReplacement" value="yes">Änderungen bestätigen</button>
      </div>
    </dialog>}
  </section>;
}

function ShiftList<Item extends Shift>({ shifts, render, timezone, empty }: { shifts: Item[]; render: (shift: Item) => ReactNode; timezone: string; empty: string }) {
  return shifts.length ? <ul className="items">{shifts.map(shift => <li key={shift.id}><h3>{shift.event_title} · {shift.title}</h3>
    <ShiftFacts shift={shift} timezone={timezone}/>{render(shift)}</li>)}</ul> : <Empty>{empty}</Empty>;
}

function offerLabel(shift: Shift, timezone: string) {
  return `${shift.event_title} · ${shift.title} · ${date(shift.starts, timezone)} bis ${date(shift.ends, timezone)}`;
}

function Offer({ shift, missing, timezone, repeated, query }: {
  shift: Shift; missing: string[]; timezone: string; repeated: boolean; query: string;
}) {
  const action = shift.filled >= shift.slots ? 'Für die Nachbesetzung vormerken' : 'Schicht ansehen';
  const identifier = `Schicht #${shift.id}`;
  const label = `${action}: ${offerLabel(shift, timezone)}${repeated ? ` · ${identifier}` : ''}`;
  return <>{repeated && <p className="muted">{identifier}</p>}
    {missing.length > 0 && <p>Vor der Bewerbung fehlen geprüfte Nachweise: {missing.join(', ')}</p>}
    <a href={`/schichten/${shift.id}${query}`} aria-label={label}>{action}</a></>;
}

function requestActions(requests: QualificationRequest[], qualifications: Qualification[], context: string) {
  return requests.flatMap(request => {
    const proof = qualifications.find(entry => entry.name === request.name);
    if (request.state !== 'open' && !(request.state === 'replacement_required' && proof)) return [];
    const key = qualificationRequestKey(context, request, request.state === 'replacement_required' ? proof?.id : undefined);
    return [{ request, proof, key }];
  });
}

function Cancellation({ shift, revision, formContext, timezone }: { shift: Shift; revision: number; formContext: string; timezone: string }) {
  const label = `${shift.event_title} · ${shift.title}`;
  const start = date(shift.starts, timezone);
  const descriptionId = `cancel-${shift.id}-folge`;
  return <Confirmation id={`cancel-${shift.id}`} title="Einsatz absagen?" toggle="Einsatz absagen" action="/absagen" submit="Absage bestätigen"
    toggleLabel={`Einsatz absagen: ${label} · ${start} · Schicht #${shift.id}`} descriptionId={descriptionId}
    detail={<div id={descriptionId}><p><strong>{label}</strong><br/>{start} bis {date(shift.ends, timezone)} · Schicht #{shift.id}</p>
      <p>Dein Platz wird wieder frei. Die Schicht entfällt aus deiner erwarteten Vergütung.</p></div>}>
    <Hidden name="shift" value={shift.id}/><Hidden name="status" value="assigned"/><Hidden name="revision" value={revision}/>
    <Hidden name="formContext" value={formContext}/>
  </Confirmation>;
}

type OfferSelection = ReturnType<typeof readOfferFilters>;

function OpenOffers({ open, timezone, filters, verified, assignments }: {
  open: Shift[]; timezone: string; filters: OfferSelection; verified: Qualification[]; assignments: PortalShift[];
}) {
  const { day, location } = filters;
  const locations = [...new Set(open.map(shift => locationFilterValue(shift.location)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'de'));
  const shown = open.filter(shift => (!location || locationFilterValue(shift.location) === location)
    && (!day || (localCalendarDate(new Date(shift.starts), timezone) <= day
      && localCalendarDate(new Date(Date.parse(shift.ends) - 1), timezone) >= day)));
  const ambiguous = ambiguousShiftIds(shown, shift => offerLabel(shift, timezone));
  const empty = location && !locations.includes(location) ? 'Dieser Einsatzort ist für offene Schichten nicht mehr verfügbar.'
    : location && day ? 'Keine offenen Schichtangebote für diesen Tag an diesem Einsatzort.'
    : day ? 'Keine offenen Schichtangebote für diesen Tag.' : 'Zurzeit gibt es keine neuen Schichtangebote für dich.';
  const query = offerFilterQuery(day, location);
  return <Box title="Offene Schichten" id="schichten" tabIndex={-1}><OfferFilters {...filters} locations={locations} timezone={timezone}/>
    <ShiftList shifts={shown} timezone={timezone} empty={empty}
      render={shift => <><AssignmentConflicts shifts={overlappingAssignments(shift, assignments)} timezone={timezone} href="#einteilungen"/>
        <Offer shift={shift} timezone={timezone} repeated={ambiguous.has(shift.id)} query={query}
        missing={missingRequirementsForShift(shift, verified, timezone).filter(requirement => requirement.timing === 'apply')
          .map(requirement => requirement.name)}/></>}/></Box>;
}

export async function staffHome(db: Query, user: Person, timezone: string,
  profileOptions: ProfileOptions & { requestKey?: string; offerFilters?: OfferSelection }, readingTime?: Date) {
  const { requestKey, legacyRef, offerFilters = { day: undefined, location: undefined, invalidDay: false }, ...options } = profileOptions;
  const now = readingTime?.toISOString() ?? await readDatabaseTime(db);
  const today = localCalendarDate(new Date(now), timezone);
  const days = await unavailableProfile(db, user.id, today);
  const unavailable = days && <UnavailableDays profile={days} today={today} timezone={timezone}
    formContext={profileOptions.formContext} error={profileOptions.unavailableError}/>;
  const heading = <><p className="eyebrow">Personalportal</p><h1>Hallo, {user.name}</h1></>;
  if (user.status !== 'active') return page({ user, formContext: profileOptions.formContext, title: 'Meine Bewerbung', children: <>{heading}
    <Box title="Meine Bewerbung" id="bewerbungen"><p><Status state={user.status}/></p>
      {user.review_note && <p>{user.review_note}</p>}</Box>
      <Profile user={user} qualifications={await loadQualifications(db, user.id)} today={today} unavailable={unavailable} {...options}
        requestMissing={requestKey !== undefined} replacementRequest={isReplacementRequestKey(requestKey)} legacyMissing={legacyRef !== undefined}/></> });
  const [shifts, { qualifications, requests }, legacy] = await Promise.all([
    portalShifts(db, user.id, now), loadProofSnapshot(db, user.id, false),
    !requestKey && legacyRef ? readShiftQualification(db, user.id, legacyRef, profileOptions.formContext) : undefined,
  ]);
  const openQualificationTasks = requests.filter(request => request.state === 'open' || request.state === 'replacement_required').length;
  const responses = shifts.filter(shift => shift.reply_status !== null);
  const actions = requestActions(requests, qualifications, profileOptions.formContext);
  const selectedRequest = actions.find(action => action.key === requestKey);
  const requestMissing = requestKey !== undefined && !selectedRequest;
  const legacyMissing = legacyRef !== undefined && !legacy;
  const legacyProof = legacy && qualifications.find(entry => entry.name === legacy.name);
  const state = (shift: PortalShift): StatusName => shift.cancelled_at ? 'cancelled'
    : shift.declined ? 'declined' : shift.released_by_dispo ? 'released' : shift.reply_status ?? 'interested';
  const replyStatus = (shift: PortalShift) => <p><Status state={state(shift)}/>
    {shift.cancelled_at && shift.declined && <> <Status state="declined"/></>}</p>;
  const currentAssignments = responses.filter(shift => shift.ends_in_future && state(shift) === 'assigned');
  const upcoming = currentAssignments.filter(shift => shift.starts_in_future);
  const open = shifts.filter(shift => shift.offered && (shift.reply_status === null || !['assigned','interested'].includes(state(shift))));
  const verified = qualifications.filter(qualification => qualification.verified === 1);
  const missingNames = (shift: Shift) => missingRequirementsForShift(shift, verified, timezone).map(requirement => requirement.name);
  const upcomingProofs = new Map(upcoming
    .map(shift => [shift.id, [...new Set(missingNames(shift))]]));
  const tasks = responses.filter(shift => state(shift) === 'interested' && shift.starts_in_future)
    .flatMap(shift => missingNames(shift).map(name => ({ id: `${shift.id}-${name}`, text: `${shift.title} · ${name} prüfen lassen` })));
  const responsesByStart = shifts.filter(shift => shift.reply_status !== null || shift.closed_invitation);
  const current = responsesByStart.filter(shift => shift.ends_in_future);
  const history = responsesByStart.filter(shift => !shift.ends_in_future).reverse();
  return page({ user, formContext: profileOptions.formContext, title: 'Meine Einsätze',
    staffSectionQuery: offerFilterQuery(offerFilters.day, offerFilters.location), children: <>{heading}
    {openQualificationTasks > 0 && <p><a href="#aufgaben">{openQualificationTasks === 1
      ? '1 offene Nachweisaufgabe' : `${openQualificationTasks} offene Nachweisaufgaben`}</a></p>}
    <div className="overview"><div><span className="muted">Bevorstehende Schichten</span><strong>{upcoming.length}</strong></div>
      <div><span className="muted">Erwartete Vergütung</span><strong>{money(currentAssignments.reduce((sum, shift) => sum + shift.cents, 0))}</strong></div></div>
    <Box title="Als Nächstes" id="einteilungen" tabIndex={-1}><ShiftList shifts={currentAssignments} timezone={timezone} empty="Du bist für keine laufende oder bevorstehende Schicht eingeteilt."
      render={shift => {
        const missing = upcomingProofs.get(shift.id) ?? missingNames(shift).filter(isLegacyQualification);
        return <>{!shift.starts_in_future && <p><Status state="running"/></p>}<p className="preserve">{shift.instructions}</p>
          {missing?.length ? <div><p>Fehlende geprüfte Nachweise: {missing.join(', ')}</p>
            {!shift.starts_in_future && <LegacyQualificationLinks shift={shift} missing={new Set(missing)}/>}
            <a href="/#profil">Qualifikationen ansehen</a></div> : null}
          <p><a href={`/schichten/${shift.id}`}>Schicht ansehen</a></p>
          {shift.visibility !== 'draft' && <p><a href={`/schichten/${shift.id}/kalender.ics`}
            aria-label={`Kalenderdatei herunterladen: ${shift.event_title} · ${shift.title} · ${date(shift.starts, timezone)}`}>Kalenderdatei herunterladen</a></p>}
          {shift.starts_in_future && <Cancellation shift={shift} revision={shift.reply_revision!} formContext={profileOptions.formContext} timezone={timezone}/>}</>;
      }}/></Box>
    <OpenOffers open={open} timezone={timezone} filters={offerFilters} verified={verified} assignments={currentAssignments}/>
    <Box title="Meine Rückmeldungen" id="bewerbungen" tabIndex={-1}><ShiftList shifts={current} timezone={timezone} empty="Du hast keine aktuellen Rückmeldungen."
      render={shift => <>{replyStatus(shift)}
        {((shift.offered && ['interested', 'assigned'].includes(state(shift))) || (state(shift) === 'declined' && shift.starts_in_future)) &&
          <p><a href={`/schichten/${shift.id}`}>Schicht ansehen</a></p>}
        {state(shift) === 'interested' && shift.starts_in_future && <Form action="/absagen" secondary>
        <Hidden name="shift" value={shift.id}/><Hidden name="status" value="interested"/><Hidden name="revision" value={shift.reply_revision!}/>
        <Hidden name="formContext" value={profileOptions.formContext}/>
        <Submit>Interesse zurückziehen</Submit></Form>}</>}/>
      {history.length > 0 && <details><summary>Vergangene Rückmeldungen</summary>
        <ShiftList shifts={history} timezone={timezone} empty="Du hast keine vergangenen Rückmeldungen."
          render={replyStatus}/>
      </details>}</Box>
    <ProofTasks requests={requests} actions={actions}
      reviewNote={user.review_note} tasks={tasks}/>
    <Profile user={user} qualifications={qualifications} today={today} unavailable={unavailable} {...options}
      evidenceFailure={requestMissing || legacyMissing ? undefined : profileOptions.evidenceFailure}
      replacementId={requestMissing || legacyMissing ? undefined : selectedRequest?.proof?.id ?? legacyProof?.id ?? profileOptions.replacementId}
      requestName={selectedRequest?.request.name} requestKey={requestMissing ? undefined : requestKey} requestMissing={requestMissing} legacy={legacy} legacyMissing={legacyMissing}
      replacementRequest={isReplacementRequestKey(requestKey)}/></> });
}

function ProofTasks({ requests, actions, reviewNote, tasks }: {
  requests: QualificationRequest[]; actions: ReturnType<typeof requestActions>; reviewNote: string;
  tasks: { id: string; text: string }[];
}) {
  const completedRequests = requests.filter(request => request.state === 'done');
  return <Box title="Aufgaben" id="aufgaben" tabIndex={-1}><Requests entries={requests.filter(request => request.state !== 'done')} actions={request => {
      const action = actions.find(entry => entry.request === request);
      if (!action) return request.state === 'replacement_required' ? <a href="/#profil">Zum aktuellen Profil</a> : null;
      return <a href={`/?nachforderung=${action.key}#qualifikation-einreichen`}
        aria-label={`${action.proof ? 'Nachweis bearbeiten für Aufgabe' : 'Bezeichnung übernehmen'}: ${request.name}`}
        tabIndex={0}>{action.proof ? 'Nachweis bearbeiten' : 'Bezeichnung übernehmen'}</a>;
    }}/>{reviewNote && <p>{reviewNote}</p>}
      {tasks.length ? <><ul>{tasks.map(task => <li key={task.id}>{task.text}</li>)}</ul>
        <p><a href="/#profil">Qualifikationen ansehen</a></p></> : <Empty>Für deine offenen Einsatzbewerbungen fehlen keine Qualifikationen.</Empty>}
      {completedRequests.length > 0 && <details><summary>Erledigte Nachweisaufgaben</summary><Requests entries={completedRequests}/></details>}</Box>;
}

function LegacyQualificationLinks({ shift, missing }: { shift: Shift; missing: Set<string> }) {
  const requirements = JSON.parse(shift.requirements) as Requirement[];
  return requirements.map(({ name }, index) => missing.has(name) && isLegacyQualification(name) &&
    <p key={index}><a href={`/?nachweis-schicht=${shift.id}&anforderung=${index + 1}#qualifikation-einreichen`}
      aria-label={`Bezeichnung aus Schichtanforderung übernehmen: ${name}`}>Bezeichnung aus Schichtanforderung übernehmen</a></p>);
}

type InterestFailure = { message: string; form: FormData; answerIndex?: number; invalidCount: boolean };

function RunningShift({ shift, timezone, query }: { shift: Shift; timezone: string; query: string }) {
  return <><a href={`/${query}#einteilungen`}>Zu meinen Einteilungen</a>
    <p className="eyebrow">{shift.event_title}</p><h1>{shift.title}</h1>
    <p className="muted">{shift.location} · {date(shift.starts, timezone)} bis {date(shift.ends, timezone)}</p>
    <p><Status state="assigned"/> <Status state="running"/></p>
    {shift.instructions.trim() && <Box title="Treffpunkt und Hinweise"><p className="preserve">{shift.instructions}</p></Box>}</>;
}

export async function shiftView(db: Query, user: Person, id: number, timezone: string, formContext: string,
  { failure, filters, readingTime }: { failure?: InterestFailure; filters?: OfferSelection; readingTime?: Date } = {}) {
  const shift = await portalShiftDetail(db, id, user.id, readingTime);
  if (!shift) return null;
  const query = offerFilterQuery(filters?.day, filters?.location);
  if (shift.running) return failure ? null : page({ user, formContext, title: shift.title,
    children: <RunningShift shift={shift} timezone={timezone} query={query}/> });
  if (shift.declined) return page({ user, formContext, title: shift.title, children: <>
    <h1>{shift.title}</h1><p><Status state="declined"/></p>
    <Alert focus={Boolean(failure)} message={failure?.message}/><p><a href="/#bewerbungen">Zu meinen Rückmeldungen</a></p></> });
  const requirements = await missingRequirements(db, shift, user.id, timezone);
  const { invitation, reply: response } = shift;
  const beforeApplication = new Set(requirements.filter(item => item.timing === 'apply').map(item => item.name));
  const beforePlacement = new Set(requirements.filter(item => item.timing !== 'apply' && !beforeApplication.has(item.name)).map(item => item.name));
  const questions = JSON.parse(shift.questions) as string[];
  const hasActiveReply = response?.status === 'interested' || response?.status === 'assigned';
  const revision = response?.revision ?? 0;
  const reopen = failure && (hasActiveReply || replyFormRevision(failure.form) !== revision || failure.form.get('formContext') !== formContext
    || Boolean(invitation && failure.form.get('invitation') !== invitation));
  const answers = reopen || failure?.invalidCount ? [] : failure?.form.getAll('answer') ?? [];
  const answerIndex = !reopen && !beforeApplication.size ? failure?.answerIndex : undefined;
  const alert = reopen && failure.answerIndex !== undefined ? changedInterest : failure?.message;
  const savedAnswers = hasActiveReply ? JSON.parse(response.answers) as string[] : [];
  const answeredQuestions = questions.slice(0, savedAnswers.length);
  const released = response?.status === 'withdrawn' && Boolean(response.released_by_dispo);
  const full = shift.filled >= shift.slots;
  return page({ user, formContext, title: shift.title, children: <><a href={`/${query}#schichten`}>
    {query ? 'Zur gefilterten Schichtliste' : 'Alle offenen Schichten'}</a><p className="eyebrow">{shift.event_title}</p>
    <h1>{shift.title}</h1><ShiftFacts shift={shift} timezone={timezone}/>
    <AssignmentConflicts shifts={shift.conflicts} timezone={timezone} href={`/${query}#einteilungen`}/>
    <Alert focus={Boolean(reopen || failure?.invalidCount)} message={answerIndex === undefined ? alert : undefined}/>
    {released && <p><Status state="released"/></p>}
    {response?.status === 'assigned' && shift.instructions.trim() && <Box title="Treffpunkt und Hinweise">
      <p className="preserve">{shift.instructions}</p></Box>}
    {beforeApplication.size > 0 && <Box title="Vor der Bewerbung erforderlich">
      <p>{[...beforeApplication].join(', ')}</p><LegacyQualificationLinks shift={shift} missing={beforeApplication}/><a href="/#profil">Qualifikationen ansehen</a></Box>}
    {beforePlacement.size > 0 && <Box title="Vor der Einteilung erforderlich">
      <p>{[...beforePlacement].join(', ')}</p><LegacyQualificationLinks shift={shift} missing={beforePlacement}/>{!beforeApplication.size && <a href="/#profil">Qualifikationen ansehen</a>}</Box>}
    {hasActiveReply && <><p><Status state={response.status}/></p>
      {answeredQuestions.length > 0 && <Box title="Meine Antworten"><dl className="shift-answers">
        {answeredQuestions.map((question, index) => <div key={index}><dt>{question}</dt>
          <dd className="preserve">{savedAnswers[index]}</dd></div>)}
      </dl></Box>}</>}
    {reopen ? <p><a href={`/schichten/${id}`}>Schichtdetails neu öffnen</a></p>
      : !hasActiveReply && !beforeApplication.size && <Box title={full ? 'Für die Nachbesetzung vormerken' : 'Für die Schicht bewerben'}>
        {full && <p>Alle Plätze sind belegt. Mit deiner Rückmeldung meldest du Interesse. Die Dispo bestätigt eine mögliche Einteilung später.</p>}
        <Form action="/interesse"><Hidden name="shift" value={id}/>
        <Hidden name="formContext" value={formContext}/><Hidden name="replyRevision" value={revision}/>
        {invitation && <Hidden name="invitation" value={invitation}/>}
        {questions.map((question, index) => <Field title={question} key={index} error={answerIndex === index ? failure?.message : undefined}>{control => <textarea {...control} name="answer" maxLength={2000} required autoFocus={answerIndex === index}
          defaultValue={typeof answers[index] === 'string' ? answers[index].slice(0,2000) : ''}/>}</Field>)}
        <Submit>{full ? 'Interesse für die Nachbesetzung melden' : 'Interesse melden'}</Submit></Form></Box>}
    {invitation && !response && <Confirmation id={`decline-invitation-${id}`} toggle="Einladung ablehnen"
      title="Schichteinladung ablehnen?" action="/einladung-ablehnen" submit="Ablehnung bestätigen"
      detail={<p>„{shift.title}“ am {date(shift.starts, timezone)} erscheint anschließend unter deinen Rückmeldungen. Die Dispo sieht deine Ablehnung.</p>}>
      <Hidden name="shift" value={id}/><Hidden name="invitation" value={invitation}/>
      <Hidden name="formContext" value={formContext}/></Confirmation>}</> });
}
