import type { ReactNode } from 'react';
import { newShiftAttempt } from '../server/shift-attempt';
import { planningHistoryPath, planningShiftPath } from '../planning-links';
import { CancelPlanningShift, cancelPlanningShiftPage } from './cancel-planning-shift';
import { planningEvents, planningTemplates, type NamedReply, type PlanningShift } from '../server/dispo-read';
import type { Person } from '../server/auth';
import { localCalendarDate } from '../server/calendar';
import { readStaffFilters, reviewStaffFilter, staffFilterLimit, staffFilterQuery } from '../server/staff-filters';
import { readDatabaseTime, rows, type Query } from '../server/db';
import { eventCreationRequest } from '../server/forms';
import { qualificationName } from '../server/inputs';
import type { DeskDraft } from '../server/desk-projects';
import { DeskProjectInput, DeskProjectSource } from './desk-project';
import { assignmentOverlapNotice, missingQualifications, type CrewEvent, type Reply, type Requirement, type Shift } from '../server/planning';
import { EditDraft, ShiftForm, type ShiftFormFailure } from './shift-draft';
import { templateState } from './shift-template';
import { InvitationWithdrawals } from './invitation-withdrawals';
import { FreePlaceFilter, hasFreePlaces, planningPath, StaffFilters } from './admin-filters';
import { loadProofSnapshot, proofSnapshotColumns, type ProofSnapshot } from './staff';
import { ActualShiftTimeForm, type ActualTimeFailure } from './actual-shift-time';
import { PlacementDecisions } from './placement-decisions';
import { EditShiftCapacity } from './shift-capacity';
import { unavailableDayLabel } from './unavailable-days';
import { Alert, Box, Confirmation, Empty, Form, Hidden, Field, Qualifications, Requests, ShiftFacts, Status,
  Submit, ambiguousShiftIds, date, page, valueOf, visibleText } from './ui';

export interface Failure extends ShiftFormFailure {
  type?: 'event' | 'correction' | 'reference' | 'shift' | 'draft-edit' | 'request' | 'application' | 'request-withdrawal' | 'account-access' | 'actual-time' | 'capacity';
  actualTime?: ActualTimeFailure;
  event?: number; shift?: number; person?: number; audienceError?: boolean; shiftStarted?: boolean;
}
type Staff = Pick<Person,'id'|'name'|'email'|'status'|'availability'|'access_suspended'|'access_revision'|'review_note'>
  & { application_revision: number; proofs: ProofSnapshot | null };
type InvitationStaff = Pick<Person,'id'|'name'|'email'|'status'|'access_suspended'>;

async function staffReview(db: Query, person: Staff, formContext: string, today: string, options: {
  failure?: Failure; selected: boolean; reviewTarget?: string; staffFilter: string;
}) {
  const { failure, selected, reviewTarget, staffFilter } = options;
  const { qualifications, requests } = person.proofs ?? await loadProofSnapshot(db, person.id, true);
  const values = failure?.type === 'request' ? failure.form : undefined;
  const nameError = failure?.type === 'request' && failure.field === 'name' ? failure.message : undefined;
  const noteError = failure?.type === 'request' && failure.field === 'note' ? failure.message : undefined;
  const suspended = Boolean(person.access_suspended);
  const accessTitle = suspended ? 'Zugang wieder freigeben?' : 'Zugang sperren?';
  const focusQualification = reviewTarget ? qualifications.find(entry => String(entry.id) === reviewTarget)?.id : undefined;
  return <li id={`person-${person.id}`} tabIndex={-1} key={person.id} data-entry-focus={Boolean(reviewTarget && !focusQualification) || undefined}>
    <details open={selected || Boolean(failure)}><summary>{person.name}{' '}
    {suspended ? <span className="status danger">Zugang gesperrt</span> : <Status state={person.status}/>}</summary>
    <Alert message={nameError || noteError ? undefined : failure?.message}/><p>{person.email}</p>
    <p className="preserve">{person.availability || 'Keine typische Verfügbarkeit hinterlegt.'}</p>
    {suspended && failure?.type === 'application' && <p>Gespeicherte Bewerbungsentscheidung <Status state={person.status}/></p>}
    {person.review_note && <p className="preserve"><strong>Gespeicherte Rückmeldung</strong><br/>{person.review_note}</p>}
    <Qualifications entries={qualifications} today={today} reviewContext={formContext} focusId={focusQualification}
      staffFilter={staffFilter}/><Requests entries={requests} actions={(request,index) => (request.state === 'open' || request.state === 'replacement_required') &&
      <Confirmation id={`request-withdraw-${person.id}-${index}`} title="Nachforderung zurücknehmen?" toggle="Nachforderung zurücknehmen"
        action="/dispo/nachforderung-zuruecknehmen" submit="Rücknahme bestätigen"
        detail={<><p><strong>{request.name}</strong> · {person.name}</p><p>Die Aufgabe verschwindet aus dem Personalportal. Vorhandene Nachweise bleiben erhalten.</p></>}>
        <Hidden name="person" value={person.id}/><Hidden name="name" value={request.name}/><Hidden name="revision" value={request.revision}/>
        <Hidden name="formContext" value={formContext}/>
      </Confirmation>}/>
    {person.status === 'active' && !suspended && <details open={failure?.type === 'request'}><summary>Nachweis anfordern</summary>
      <Form action="/dispo/nachforderung"><Hidden name="person" value={person.id}/>
        <Hidden name="formContext" value={formContext}/>
        <Field title="Bezeichnung (wie im Personalnachweis)" error={nameError}>{control => <input {...control} name="name"
          maxLength={100} required autoFocus={Boolean(nameError)} defaultValue={valueOf(values,'name')}/>}</Field>
        <Field title="Anforderung für das Personalportal" error={noteError}>{control => <textarea {...control} name="note"
          maxLength={1000} required autoFocus={Boolean(noteError)} defaultValue={valueOf(values,'note')}/>}</Field>
        <Submit>Nachweis anfordern</Submit></Form></details>}
    {person.status !== 'active' ? <Form action="/dispo/freigabe"><Hidden name="person" value={person.id}/>
      <Hidden name="revision" value={person.application_revision}/><Hidden name="formContext" value={formContext}/>
      <Field title="Rückmeldung an die Person (optional)">{control => <textarea {...control} name="note" maxLength={1000} defaultValue={person.review_note}/>}</Field>
      <Field title="Entscheidung">{control => <select {...control} name="status" defaultValue={person.status}><option value="pending">In Prüfung belassen</option>
        <option value="active">In den Pool aufnehmen</option><option value="rejected">Ablehnen</option></select>}</Field>
      <Submit>Entscheidung speichern</Submit></Form>
      : <Confirmation id={`access-${person.id}`} title={accessTitle} toggle={accessTitle.slice(0,-1)} action="/dispo/kontozugang"
        submit={suspended ? 'Zugang freigeben' : 'Sperre bestätigen'} danger={!suspended}
        detail={<><p><strong>{person.name}</strong></p><p>{suspended ? 'Die Person kann sich wieder anmelden. Frühere Sitzungen bleiben ungültig.'
          : 'Die Person wird abgemeldet. Bestätigte Schichten bleiben reserviert, bis die Dispo sie prüft.'}</p></>}>
        <Hidden name="person" value={person.id}/><Hidden name="revision" value={person.access_revision}/>
        <Hidden name="action" value={suspended ? 'resume' : 'suspend'}/><Hidden name="formContext" value={formContext}/>
      </Confirmation>}
  </details></li>;
}

function Correction({ event, shifts, timezone, formContext, failure }: {
  event: CrewEvent; shifts: Shift[]; timezone: string; formContext: string; failure?: Failure;
}) {
  const form = failure?.form;
  const locationError = failure?.field === 'location' ? failure.message : undefined;
  const instructionsError = failure?.field === 'instructions' ? failure.message : undefined;
  return <details open={Boolean(failure)}><summary>Ort und Hinweise korrigieren</summary>
    <Alert message={locationError || instructionsError ? undefined : failure?.message}/>
    {shifts.length ? <><p>Die Änderung betrifft diese Schichten</p><ul>{shifts.map(shift => <li key={shift.id}>{shift.title} · {date(shift.starts,timezone)}</li>)}</ul></>
      : <p>Derzeit sind keine bevorstehenden Schichten betroffen.</p>}
    <p>Begonnene, vergangene und zurückgenommene Schichten behalten ihre bisherigen Angaben.</p>
    <Form action="/dispo/einsatz-korrigieren"><Hidden name="event" value={event.id}/><Hidden name="revision" value={event.revision}/>
      <Hidden name="formContext" value={formContext}/>
      <Field title="Korrigierter Ort" error={locationError}>{control => <input {...control} name="location" required
        maxLength={180} autoFocus={Boolean(locationError)} defaultValue={valueOf(form,'location',event.location)}/>}</Field>
      <Field title="Korrigierter Treffpunkt und Hinweise" error={instructionsError}>{control => <textarea {...control} name="instructions"
        maxLength={2000} autoFocus={Boolean(instructionsError)} defaultValue={valueOf(form,'instructions',event.instructions)}/>}</Field>
      <Submit>Angaben aktualisieren</Submit></Form></details>;
}

function Invitation({ shift, staff, formContext }: { shift: Shift; staff: InvitationStaff[]; formContext: string }) {
  const id = `invite-${shift.id}`;
  return <><div className="secondary"><button type="button" data-open-dialog={id}>Poolmitglied einladen</button></div>
    <dialog id={id} aria-labelledby={`${id}-title`}><h3 id={`${id}-title`}>Poolmitglied einladen</h3>
      <Form action="/dispo/einladen"><Hidden name="shift" value={shift.id}/><Hidden name="formContext" value={formContext}/>
        <Hidden name="revision" value={shift.placement_revision}/>
        <Field title="Poolmitglied">{control => <select {...control} name="person" autoFocus>
        {staff.map(person => <option key={person.id} value={person.id}>{person.name} · {person.email}</option>)}</select>}</Field>
        <div className="dialog-actions"><button className="quiet" type="submit" formMethod="dialog">Abbrechen</button><Submit>Einladung im Portal bereitstellen</Submit></div>
      </Form></dialog></>;
}

function ShiftReply({ shift, response, personLabel, shiftLabel, upcoming, needsQualification, missing, formContext, conflictBase, actualTime }: {
  shift: Shift; response: NamedReply; personLabel: string; shiftLabel: string; actualTime?: ReactNode;
  upcoming: boolean; needsQualification: boolean; missing: string[]; formContext: string; conflictBase?: string;
}) {
  const answers = JSON.parse(response.answers) as string[];
  const questions = JSON.parse(shift.questions) as string[];
  const releaseId = `release-${shift.id}-${response.person}`;
  const target = `${personLabel} · ${shiftLabel}`;
  const canConfirm = response.status === 'interested' && upcoming && !response.access_suspended && !missing.length && shift.filled < shift.slots;
  return <li><strong>{personLabel}</strong>{' '}<Status state={response.released_by_dispo ? 'released' : response.status}/>
    {response.status === 'assigned' && upcoming && Boolean(response.access_suspended) && <p>Zugang gesperrt. Besetzung prüfen.</p>}
    {response.status === 'interested' && upcoming && Boolean(response.access_suspended) &&
      <p>Zugang gesperrt. Eine Einteilung ist derzeit nicht möglich.{' '}
        <a href={`/dispo?profil=${response.person}#person-${response.person}`}>Personalprofil öffnen</a></p>}
    {response.status === 'interested' && upcoming && shift.visibility !== 'draft' && response.availability.trim() &&
      <p className="preserve"><strong>Typische Verfügbarkeit</strong><br/>{response.availability}</p>}
    {upcoming && response.unavailable_days.length > 0 &&
      <p>Nicht verfügbar am {response.unavailable_days.map(unavailableDayLabel).join(', ')}</p>}
    {response.status === 'assigned' && needsQualification && missing.length > 0 && <p>Besetzung prüfen. Fehlende geprüfte Nachweise: {missing.join(', ')}</p>}
    {actualTime}
    {answers.length > 0 && <dl>{answers.map((answer, i) => <ResponseAnswer key={i} question={questions[i]} answer={answer}/>)}</dl>}
    {response.status === 'interested' && missing.length > 0 && <p>Fehlende Nachweise: {missing.join(', ')}</p>}
    {response.status === 'interested' && upcoming && response.conflicting_shift !== null &&
      <AssignmentConflict hint={`assignment-conflict-${shift.id}-${response.person}`} href={conflictBase === undefined ? planningShiftPath(response.conflicting_shift) : `${conflictBase}#shift-${response.conflicting_shift}`}
        showAction={canConfirm} label={`Besetzung bestätigen: ${target}`}/>}
    {canConfirm && response.conflicting_shift === null &&
      <Form action="/dispo/einteilen"><ReplyFields shift={shift} response={response} formContext={formContext}/>
        <Hidden name="placementRevision" value={shift.placement_revision}/>
        <Submit label={`Besetzung bestätigen: ${target}`}>Besetzung bestätigen</Submit></Form>}
    {upcoming && response.status === 'assigned' && <Confirmation id={releaseId} toggle="Platz freigeben" title="Platz freigeben?"
      toggleLabel={`Platz freigeben: ${target}`} descriptionId={`${releaseId}-ziel`}
      action="/dispo/platz-freigeben" submit="Platzfreigabe bestätigen"
      detail={<div id={`${releaseId}-ziel`}><p><strong>{personLabel}</strong><br/>{shiftLabel}</p>
        <p>Dieser Platz wird wieder frei. Für die eingeteilte Person entfällt die erwartete Vergütung für die Schicht.</p></div>}>
      <ReplyFields shift={shift} response={response} formContext={formContext}/></Confirmation>}
  </li>;
}

function AssignmentConflict({ hint, href, showAction, label }: { hint: string; href: string; showAction: boolean; label: string }) {
  return <><p id={hint}>{assignmentOverlapNotice}{' '}<a href={href}>Zur überschneidenden Schicht</a></p>
    {showAction && <button type="button" aria-label={label} aria-disabled="true" aria-describedby={hint}>Besetzung bestätigen</button>}</>;
}

function ResponseAnswer({ question, answer }: {question: string; answer: string}) { return <><dt>{question}</dt><dd>{answer}</dd></>; }
function ReplyFields({ shift, response, formContext }: {shift: Shift; response: Reply; formContext: string}) {
  return <><Hidden name="shift" value={shift.id}/><Hidden name="person" value={response.person}/>
    <Hidden name="revision" value={response.revision}/><Hidden name="formContext" value={formContext}/></>;
}

function shiftLabel(shift: Shift, timezone: string, title = shift.title) {
  return `${shift.event_title} · ${title} · ${date(shift.starts, timezone)}`;
}

function DraftQuestions({ stored }: { stored: string }) {
  const questions = JSON.parse(stored) as string[];
  if (!questions.length) return null;
  return <details><summary>Pflichtfragen</summary>
    <ol>{questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
  </details>;
}

async function planningShift(db: Query, shift: PlanningShift, staff: InvitationStaff[], timezone: string, formContext: string, repeated: boolean, failure?: Failure, conflictBase?: string) {
  const { replies: responses, invited } = shift;
  const upcoming = shift.starts_in_future && !shift.cancelled_at && !failure?.shiftStarted;
  const needsQualification = shift.ends_in_future && !shift.cancelled_at;
  const running = shift.visibility !== 'draft' && needsQualification && !shift.starts_in_future;
  const eligible = staff.filter(person => person.status === 'active' && !person.access_suspended);
  const invitedIds = new Set(invited.map(person => person.id));
  const available = eligible.filter(person => !invitedIds.has(person.id));
  const requirements = JSON.parse(shift.requirements) as Requirement[];
  const title = repeated ? `${shift.title} (Schicht #${shift.id})` : shift.title;
  const label = shiftLabel(shift, timezone, title);
  const replied = new Set(responses.map(response => response.person));
  const invitedLabel = (person: PlanningShift['invited'][number]) => invited.some(other => other.id !== person.id && visibleText(other.name) === visibleText(person.name))
    ? `${person.name} (${person.email})` : person.name;
  const unanswered = invited.filter(person => !person.declined && !replied.has(person.id)).map(person => ({
    ...person, label: invitedLabel(person),
  }));
  const replyName = (response: NamedReply) => responses.some(other =>
    other.person !== response.person && visibleText(other.name) === visibleText(response.name))
    ? `${response.name} (${response.email})` : response.name;
  const personLabels = new Map(responses.map(response => [response.person, replyName(response)]));
  const showActualTime = !shift.ends_in_future && !shift.cancelled_at && shift.visibility !== 'draft';
  const replies = await Promise.all(responses.map(async response => <ShiftReply key={response.person} shift={shift} response={response}
    personLabel={personLabels.get(response.person) ?? response.name} shiftLabel={label} upcoming={upcoming} needsQualification={needsQualification} formContext={formContext}
    actualTime={showActualTime && response.status === 'assigned' && !response.released_by_dispo &&
      <ActualShiftTimeForm shift={shift.id} person={response.person} personLabel={replyName(response)} actual={response}
        timezone={timezone} formContext={formContext} failure={failure?.person === response.person ? failure.actualTime : undefined}/>}
    conflictBase={conflictBase} missing={await missingQualifications(db,shift,response.person,'assign',timezone)}/>));
  const editableDraft = shift.visibility === 'draft' && upcoming;
  const editableCapacity = shift.visibility !== 'draft' && upcoming;
  const capacityFailure = failure?.type === 'capacity' ? failure : undefined;
  const capacityError = editableCapacity && capacityFailure?.field === 'slots'
    && valueOf(capacityFailure.form, 'revision') === String(shift.placement_revision) ? capacityFailure.message : undefined;
  const audienceError = editableDraft && failure?.audienceError ? failure.message : undefined;
  if (failure?.type === 'draft-edit' && failure.form && valueOf(failure.form, 'revision') !== String(shift.placement_revision)) {
    failure = { type: 'draft-edit', message: 'Der Schichtentwurf hat sich geändert. Prüfe den aktuellen Stand.' };
  }
  const draftFieldError = failure?.type === 'draft-edit' && (failure.field || failure.timeErrors);
  const alert = draftFieldError && !editableDraft ? 'Der Schichtentwurf kann nicht mehr bearbeitet werden. Prüfe den aktuellen Stand.' : failure?.message;
  const cancelLabel = repeated ? shiftLabel(shift, timezone) : label;
  return <div className="shift" id={`shift-${shift.id}`} tabIndex={-1} key={shift.id}><h3>{title}</h3>
    <Alert message={audienceError || capacityError || (draftFieldError && editableDraft) ? undefined : alert} focus={Boolean(capacityFailure)}/>
    <p><Status state={shift.cancelled_at ? 'cancelled' : shift.visibility}/>{running && <> <Status state="running"/></>}</p>
    <ShiftFacts shift={shift} timezone={timezone}/>
    {shift.cancelled_at && <p className="facts"><strong>Frühere Belegung</strong> · {shift.filled} von {shift.slots} Plätzen</p>}
    {shift.predecessor && <p><a className="planning-link" href={planningShiftPath(shift.predecessor)}>Vorgängerschicht #{shift.predecessor}</a></p>}
    {shift.successor && <p><a className="planning-link" href={planningShiftPath(shift.successor)}>Nachfolgeschicht #{shift.successor}</a></p>}
    {requirements.length > 0 && <p>{requirements.map(r => r.name + (r.timing === 'apply' ? ' (vor Bewerbung)' : ' (vor Einteilung)')).join(' · ')}</p>}
    <p><a href={`/dispo?einsatz=${shift.event}&schichtvorlage=${shift.id}#schicht-anlegen-${shift.event}`}
      aria-label={`${label} als Vorlage verwenden`}>Als Vorlage verwenden</a></p>
    {shift.visibility === 'draft' && !shift.cancelled_at && <DraftQuestions stored={shift.questions}/>}
    {editableDraft && <EditDraft shift={shift} timezone={timezone} formContext={formContext}
      failure={failure?.type === 'draft-edit' ? failure : undefined}/>}
    {editableCapacity && <EditShiftCapacity shift={shift} formContext={formContext}
      open={Boolean(capacityFailure)} error={capacityError} form={capacityError ? capacityFailure?.form : undefined}/>}
    {editableDraft && <Form action="/dispo/sichtbarkeit"><Hidden name="shift" value={shift.id}/>
      <Hidden name="revision" value={shift.placement_revision}/><Hidden name="formContext" value={formContext}/>
      <Field title="Veröffentlichen für" hint="Eine Einladungsschicht erscheint erst für einzeln eingeladene Personen."
        error={audienceError}>{control => <select {...control} name="audience" defaultValue="" aria-required="true" autoFocus={Boolean(audienceError)}>
          <option value="">Empfängerkreis auswählen</option><option value="pool">Aktiver Pool</option>
          <option value="invite">Nur eingeladene Personen</option>
        </select>}</Field>
      <Submit>Veröffentlichung prüfen</Submit></Form>}
    {shift.visibility === 'invite' && invited.length > 0 && <p>Eingeladen: {invited.map(person =>
      person.declined ? `${invitedLabel(person)} (Einladung abgelehnt)` : invitedLabel(person)).join(', ')}</p>}
    {upcoming && shift.visibility === 'invite' && <InvitationWithdrawals people={unanswered} shift={shift.id} shiftLabel={label} formContext={formContext}/>}
    {upcoming && shift.visibility !== 'draft' && <p><a href={`/dispo/nachfolgetermin?schicht=${shift.id}`}
      aria-label={`Nachfolgetermin vorbereiten: ${label}`}>Nachfolgetermin vorbereiten</a></p>}
    {upcoming && <CancelPlanningShift shift={shift} label={cancelLabel} timezone={timezone} context={formContext}/>}
    {upcoming && shift.visibility === 'invite' && (available.length > 0 ? <Invitation shift={shift} staff={available} formContext={formContext}/>
      : <Empty>{eligible.length ? 'Alle einladbaren Poolmitglieder sind bereits eingeladen.'
        : 'Zurzeit kann kein Poolmitglied eingeladen werden.'}</Empty>)}
    {upcoming && shift.visibility !== 'draft' && shift.filled >= shift.slots && responses.some(response => response.status === 'interested') &&
      <p>Es liegen Interessen vor. Alle Plätze sind besetzt.</p>}
    {replies.length ? <ul className="items">{replies}</ul> : <Empty>Noch keine Bewerbungen.</Empty>}
    {shift.visibility !== 'draft' && <PlacementDecisions entries={shift.decisions} labels={personLabels} timezone={timezone}/>}</div>;
}

function EventReference({ event, formContext, failure }: { event: CrewEvent; formContext: string; failure?: Failure }) {
  const invalid = failure?.field === 'reference';
  return <details id={`event-reference-${event.id}`} open={Boolean(failure)} tabIndex={-1}>
    <summary>Externe Referenz bearbeiten</summary><Alert message={invalid ? undefined : failure?.message}/>
    <Form action="/dispo/einsatz-referenz">
      <Hidden name="event" value={event.id}/><Hidden name="formContext" value={formContext}/>
      <Hidden name="revision" value={valueOf(failure?.form, 'revision', String(event.revision))}/>
      <Field title="Externe Referenz (optional)" inputId={`reference-input-${event.id}`} error={invalid ? failure.message : undefined}>{control =>
        <input {...control} name="reference" maxLength={250} autoFocus={invalid} defaultValue={valueOf(failure?.form, 'reference', event.reference)}/>}</Field>
      <Submit>Referenz speichern</Submit>
    </Form>
  </details>;
}

type DeskOptions = { enabled: boolean; draft?: DeskDraft };

function NewEvent({ open, formContext, failure, desk, existing }: {
  open: boolean; formContext: string; failure?: Failure; desk?: DeskOptions; existing: CrewEvent[];
}) {
  const form = failure?.form;
  const error = (key: string) => failure?.field === key ? failure.message : undefined;
  return <details id="neuer-einsatz" open={open} tabIndex={failure ? -1 : undefined}><summary>Einsatz anlegen</summary>
    <Alert message={failure?.field ? undefined : failure?.message} focus={!form || Boolean(form.has('deskLink'))}/>
    <Form action="/dispo/einsatz">
      {desk?.enabled && <DeskProjectInput form={form} error={error('deskLink')}/>}
      {desk?.draft && <DeskProjectSource draft={desk.draft} existing={existing}/>}
      <Hidden name="creationRequest" value={eventCreationRequest(form) ?? crypto.randomUUID()}/>
      <Hidden name="formContext" value={formContext}/>
      <div className="form-grid">
      <Field title="Einsatzname" error={error('title')}>{control => <input {...control} name="title" required maxLength={120}
        autoFocus={Boolean(error('title'))} defaultValue={valueOf(form,'title')}/>}</Field>
      <Field title="Ort" error={error('location')}>{control => <input {...control} name="location" required maxLength={180}
        autoFocus={Boolean(error('location'))} defaultValue={valueOf(form,'location')}/>}</Field></div>
      <Field title="Externe Referenz (optional)" error={error('reference')}>{control => <input {...control} name="reference" maxLength={250}
        autoFocus={Boolean(error('reference'))} defaultValue={valueOf(form,'reference')}/>}</Field>
      <Field title="Treffpunkt und Hinweise für eingeteiltes Personal" error={error('instructions')}>{control => <textarea {...control} name="instructions"
        maxLength={2000} autoFocus={Boolean(error('instructions'))} defaultValue={valueOf(form,'instructions')}/>}</Field>
      <Submit>Einsatz anlegen</Submit></Form></details>;
}

export async function adminHome(db: Query, user: Person, timezone: string, formContext: string, shiftSecret: string, failure?: Failure, openPerson?: number, filters?: URLSearchParams, desk?: DeskOptions, readingTime?: Date) {
  const now = readingTime?.toISOString() ?? await readDatabaseTime(db);
  const staffFilters = readStaffFilters(filters);
  const { query, status, proofPending, qualification } = staffFilters;
  const today = localCalendarDate(new Date(now), timezone);
  const requestedFilter = staffFilterQuery(staffFilters);
  const qualificationError = qualification && requestedFilter.length > staffFilterLimit
    ? 'Die Suchangabe ist zu lang. Kürze die Suchangabe.'
    : qualification.includes('\0') ? 'Prüfe die Qualifikationsbezeichnung.' : undefined;
  const qualificationKey = qualificationError ? null : qualificationName(qualification);
  // Ein kopierter Altschlüssel bleibt auch bei abweichender heutiger Normalisierung suchbar.
  const originalKey = qualificationError ? null : qualification;
  const filterProofs = proofPending || qualificationKey !== '';
  const listFilter = qualificationError ? staffFilterQuery({ ...staffFilters, qualification: '' }) : requestedFilter;
  const [staff,events,templates] = await Promise.all([
    rows<Staff>(db, `SELECT id,name,email,status,availability,access_suspended,access_revision,review_note,application_revision,
      CASE WHEN ($1 OR $2::text<>'') AND (NOT $1 OR EXISTS (
        SELECT 1 FROM qualification_requests request WHERE request.person=people.id AND request.state='submitted'
      )) AND ($2='' OR EXISTS (
        SELECT 1 FROM qualifications q WHERE q.person=people.id AND q.name IN ($2,$4) AND q.verified=1
          AND (q.valid_until='' OR q.valid_until >= $3)
      )) THEN (SELECT row_to_json(snapshot) FROM (SELECT ${proofSnapshotColumns('people.id', true)}) snapshot) END AS proofs
      FROM people WHERE role='staff' ORDER BY status='pending' DESC,name`,
      [proofPending, qualificationKey, today, originalKey]),
    planningEvents(db, now, timezone), planningTemplates(db, filters),
  ]);
  const shifts = events.flatMap(event => event.shifts);
  const needle = query.toLocaleLowerCase('de-DE');
  const matchingStaff = staff.filter(person => (!status || person.status === status && (status !== 'active' || !person.access_suspended)) &&
    (!filterProofs || person.proofs !== null) &&
    (!needle || [person.name, person.email].some(value => value.toLocaleLowerCase('de-DE').includes(needle))));
  const reviewTarget = filters?.get('nachweis') ?? undefined;
  const onlyFree = !failure && filters?.get('plaetze') === 'frei';
  const conflictBase = onlyFree ? planningPath(listFilter) : '';
  const reviewFilter = reviewStaffFilter(filters?.get('personalfilter'));
  const people = await Promise.all(matchingStaff.map(person => staffReview(db,person,formContext,today,{
    failure: failure?.person === person.id ? failure : undefined, selected: person.id === openPerson,
    reviewTarget: person.id === openPerson ? reviewTarget : undefined,
    staffFilter: person.id === openPerson && reviewTarget ? reviewFilter || listFilter : listFilter,
  })));
  const missingProfile = reviewTarget && openPerson && !matchingStaff.some(person => person.id === openPerson);
  const ambiguous = ambiguousShiftIds(shifts, shift => shiftLabel(shift, timezone));
  const eventViews = await Promise.all(events.map(async event => {
    const selected = event.shifts;
    const active = onlyFree ? selected.filter(hasFreePlaces) : selected;
    const template = templateState(event, events, templates, filters);
    if (onlyFree && !active.length && !template.prepared) return null;
    const activeViews = await Promise.all(active.map(shift => planningShift(db,shift,staff,timezone,formContext,
      ambiguous.has(shift.id), failure?.shift === shift.id ? failure : undefined, conflictBase)));
    return <article id={`event-${event.id}`} tabIndex={failure?.event === event.id ? -1 : undefined} key={event.id}>
      <h3>{event.title}</h3><p className="muted">{event.location}{event.reference && ' · '+event.reference}</p>
      {event.desk_project && <p><a href={event.desk_origin + '/#projects/' + event.desk_project}>Desk-Projekt öffnen</a></p>}
      <Correction event={event} shifts={selected.filter(shift => !shift.cancelled_at && shift.starts_in_future)} timezone={timezone} formContext={formContext}
        failure={failure?.type === 'correction' && failure.event === event.id ? failure : undefined}/>
      <EventReference event={event} formContext={formContext} failure={failure?.type === 'reference' && failure.event === event.id ? failure : undefined}/>
      <ShiftForm event={event} timezone={timezone} attempt={newShiftAttempt(shiftSecret, event.id, user.auth_id, template.template)}
        formContext={formContext} state={template} hasOtherTemplates={events.some(other => other.id !== event.id && other.has_shifts)}
        failure={failure?.type === 'shift' && failure.event === event.id ? failure : undefined}/>{activeViews}
      {!onlyFree && event.has_history && <p><a className="planning-link" href={planningHistoryPath(event.id)}>Frühere und zurückgenommene Schichten</a></p>}</article>;
  }));
  const newEventFailure = failure?.type === 'event' ? failure : undefined;
  return page({ user, formContext, title: 'Disposition', adminSectionPath: onlyFree || qualification ? '' : undefined, children: <><p className="eyebrow">Disposition</p><h1>Personal und Einsätze</h1>
    {failure?.event && (failure.type === 'reference'
      ? <p><a href={`#${failure.field === 'reference' ? 'reference-input' : 'event-reference'}-${failure.event}`}>Zur externen Referenz mit der Fehlermeldung</a></p>
      : <p><a href={`#event-${failure.event}`}>{failure.type === 'correction' ? 'Zur Korrektur' : 'Zum Schichtformular'} mit der Fehlermeldung</a></p>)}
    {failure?.shift && <p><a href={shifts.some(shift => shift.id === failure.shift) ? `#shift-${failure.shift}` : planningShiftPath(failure.shift)}>Zur Schicht mit der Fehlermeldung</a></p>}
    {failure?.person && <p><a href={`#person-${failure.person}`}>Zum Personalprofil mit der Fehlermeldung</a></p>}
    {newEventFailure && <p><a href="#neuer-einsatz">Zum Einsatzformular mit der Fehlermeldung</a></p>}
    <div className="overview"><div><span className="muted">Bewerbungen in Prüfung</span><strong>{staff.filter(p => p.status === 'pending').length}</strong></div>
      <div><span className="muted">Aktive Poolmitglieder</span><strong>{staff.filter(p => p.status === 'active' && !p.access_suspended).length}</strong></div></div>
    <Box title="Personal" id="personal">{(staff.length > 0 || proofPending || qualification) &&
      <StaffFilters {...staffFilters} onlyFree={onlyFree} qualificationError={qualificationError}/>}
      {missingProfile && <p tabIndex={-1} data-entry-focus>Das Personalprofil ist nicht mehr verfügbar.</p>}
      {people.length ? <ul className="items">{people}</ul> : <Empty>{proofPending ? 'Keine Personen mit Nachweis in Prüfung passen zu den Filtern.'
        : staff.length ? 'Keine Personen passen zu den Filtern.' : 'Sobald sich jemand registriert, erscheint die Bewerbung hier.'}</Empty>}</Box>
    <Box title="Einsätze" id="einsaetze"><NewEvent open={!events.length || Boolean(newEventFailure)} formContext={formContext}
      failure={newEventFailure} desk={desk} existing={events.filter(event => desk?.draft
        && event.desk_origin === desk.draft.origin && event.desk_project === desk.draft.id)}/>
      {(events.length > 0 || onlyFree) && <FreePlaceFilter staffQuery={listFilter} onlyFree={onlyFree}/>}
      {onlyFree && !shifts.some(hasFreePlaces) && <Empty>Keine künftige veröffentlichte Schicht mit freien Plätzen passt zur Auswahl.</Empty>}
      {eventViews}</Box></> });
}

export async function adminShiftPage(db: Query, user: Person, timezone: string, formContext: string,
  scope: { event?: number; shift?: number; history?: boolean; cancellation?: boolean }, failure?: Failure, readingTime?: Date) {
  const [event] = await planningEvents(db, readingTime?.toISOString() ?? await readDatabaseTime(db), timezone, scope);
  if (!event) return;
  const { shifts } = event;
  if (scope.cancellation) {
    const [target] = shifts;
    if (!target?.starts_in_future || target.cancelled_at) return;
    return cancelPlanningShiftPage(user, target, shiftLabel(target, timezone), timezone, formContext);
  }
  const inviting = shifts.some(shift => shift.visibility === 'invite' && shift.starts_in_future && !shift.cancelled_at);
  const staff = inviting ? await rows<InvitationStaff>(db,
    "SELECT id,name,email,status,access_suspended FROM people WHERE role='staff' AND status='active' ORDER BY name,id") : [];
  const repeated = ambiguousShiftIds(shifts, shift => shiftLabel(shift, timezone));
  const cards = await Promise.all(shifts.map(shift => planningShift(db, shift, staff, timezone, formContext, repeated.has(shift.id), failure)));
  const title = scope.shift ? 'Schicht' : 'Frühere und zurückgenommene Schichten';
  return page({ user, formContext, title, children: <>
    <h1>{title}</h1>
    <p><a className="planning-link" href={`/dispo#event-${event.id}`}>Zum Einsatz</a></p>
    {scope.shift && event.has_history && <p><a className="planning-link" href={planningHistoryPath(event.id)}>Frühere und zurückgenommene Schichten</a></p>}
    {failure && <p><a href={`#shift-${scope.shift}`}>Zur Schicht mit der Fehlermeldung</a></p>}
    <Box title={event.title}><p className="muted">{event.location}</p>
      {cards.length ? cards : <Empty>Für diesen Einsatz gibt es noch keinen Schichtverlauf.</Empty>}</Box>
  </> });
}
