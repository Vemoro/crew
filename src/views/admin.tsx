import { newShiftAttempt } from '../server/shift-attempt';
import type { Person } from '../server/auth';
import { localCalendarDate } from '../server/calendar';
import { reviewStaffFilter, staffFilterLimit, staffFilterQuery } from '../server/staff-filters';
import { readDatabaseTime, rows, type Query } from '../server/db';
import { eventCreationRequest } from '../server/forms';
import { qualificationName } from '../server/inputs';
import type { DeskDraft } from '../server/desk-projects';
import { DeskProjectInput, DeskProjectSource } from './desk-project';
import { adminSectionsPath, EventFilter, hasFreePlaces, readAdminFilters, StaffFilters, type AdminFilters } from './admin-filters';
import { assignmentOverlapNotice, assignmentOverlapQuery, missingQualifications, shiftQuery,
  type CrewEvent, type OverviewShift, type Reply, type Requirement, type Shift } from '../server/planning';
import { EditDraft, ShiftForm, type ShiftFormFailure } from './shift-draft';
import { templateState } from './shift-template';
import { InvitationWithdrawals } from './invitation-withdrawals';
import { loadProofSnapshot, proofSnapshotColumns, type ProofSnapshot } from './staff';
import { Alert, Box, Confirmation, Empty, Form, Hidden, Field, Qualifications, Requests, ShiftFacts, Status,
  Submit, ambiguousShiftIds, date, page, valueOf, visibleText } from './ui';

export interface Failure extends ShiftFormFailure {
  type?: 'event' | 'correction' | 'reference' | 'shift' | 'draft-edit' | 'request' | 'application' | 'request-withdrawal' | 'account-access';
  event?: number; shift?: number; person?: number; audienceError?: boolean; shiftStarted?: boolean;
}
type Staff = Pick<Person,'id'|'name'|'email'|'status'|'availability'|'access_suspended'|'access_revision'|'review_note'>
  & { application_revision: number; proofs: ProofSnapshot | null };
type NamedReply = Reply & { name: string; email: string; availability: string; access_suspended: number; conflicting_shift: number | null };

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

function Invitation({ shift, staff, formContext }: { shift: Shift; staff: Staff[]; formContext: string }) {
  const id = `invite-${shift.id}`;
  return <><div className="secondary"><button type="button" data-open-dialog={id}>Poolmitglied einladen</button></div>
    <dialog id={id} aria-labelledby={`${id}-title`}><h3 id={`${id}-title`}>Poolmitglied einladen</h3>
      <Form action="/dispo/einladen"><Hidden name="shift" value={shift.id}/><Hidden name="formContext" value={formContext}/>
        <Hidden name="revision" value={shift.placement_revision}/>
        <div hidden data-invitation-search>
          <Field title="Name oder E-Mail-Adresse">{control => <input {...control} type="search" maxLength={254}
            aria-controls={`${id}-person`} />}</Field>
          <span className="muted" role="status"/>
        </div>
        <Field title="Poolmitglied" inputId={`${id}-person`}>{control => <select {...control} name="person" autoFocus>
        {staff.map(person => <option key={person.id} value={person.id}>{person.name} · {person.email}</option>)}</select>}</Field>
        <div className="dialog-actions"><button className="quiet" type="submit" formMethod="dialog" formNoValidate>Abbrechen</button><Submit>Einladung im Portal bereitstellen</Submit></div>
      </Form></dialog></>;
}

function ShiftReply({ shift, response, personLabel, shiftLabel, upcoming, needsQualification, missing, formContext, conflictBase }: {
  shift: Shift; response: NamedReply; personLabel: string; shiftLabel: string;
  upcoming: boolean; needsQualification: boolean; missing: string[]; formContext: string; conflictBase: string;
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
    {response.status === 'assigned' && needsQualification && missing.length > 0 && <p>Besetzung prüfen. Fehlende geprüfte Nachweise: {missing.join(', ')}</p>}
    {answers.length > 0 && <dl>{answers.map((answer, i) => <ResponseAnswer key={i} question={questions[i]} answer={answer}/>)}</dl>}
    {response.status === 'interested' && missing.length > 0 && <p>Fehlende Nachweise: {missing.join(', ')}</p>}
    {response.status === 'interested' && upcoming && response.conflicting_shift !== null &&
      <AssignmentConflict hint={`assignment-conflict-${shift.id}-${response.person}`} href={`${conflictBase}#shift-${response.conflicting_shift}`}
        showAction={canConfirm} label={`Besetzung bestätigen: ${target}`}/>}
    {canConfirm && response.conflicting_shift === null &&
      <Form action="/dispo/einteilen"><ReplyFields shift={shift} response={response} formContext={formContext}/>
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

type InvitedPerson = { id: number; name: string; email: string; invitation: string; declined: boolean };
type PlanningShift = OverviewShift & { replies: NamedReply[]; invited: InvitedPerson[] };
type PlanningEvent = CrewEvent & { desk_origin?: string; desk_project?: string; shifts: PlanningShift[] };

function planningEvents(db: Query, now: string) {
  return rows<PlanningEvent>(db, `WITH planned AS (
    SELECT slot.*,slot.starts::timestamptz>$1::timestamptz AS starts_in_future,
      slot.ends::timestamptz>$1::timestamptz AS ends_in_future,coalesce((
    SELECT json_agg(reply ORDER BY CASE reply.status WHEN 'assigned' THEN 0 WHEN 'interested' THEN 1 ELSE 2 END,reply.name)
    FROM (SELECT r.*,p.name,p.email,p.availability,p.access_suspended,
      CASE WHEN r.status='interested' THEN
        (SELECT planned.id ${assignmentOverlapQuery('slot.ends', 'slot.starts')} AND booked.person=r.person ORDER BY planned.starts,planned.id LIMIT 1)
      END AS conflicting_shift
      FROM responses r JOIN people p ON p.id=r.person WHERE r.shift=slot.id) reply
    ),'[]'::json) AS replies,coalesce((
    SELECT json_agg(invited ORDER BY invited.name,invited.id)
    FROM (SELECT p.id,p.name,p.email,i.attempt AS invitation,i.declined_at IS NOT NULL AS declined
      FROM invitations i JOIN people p ON p.id=i.person WHERE i.shift=slot.id) invited
    ),'[]'::json) AS invited FROM (${shiftQuery}) slot
    ), shifts_by_event AS (
      SELECT event,json_agg(planned ORDER BY starts) AS shifts FROM planned GROUP BY event
    )
    SELECT e.*,d.origin AS desk_origin,d.project AS desk_project,coalesce(s.shifts,'[]'::json) AS shifts
    FROM events e LEFT JOIN event_desk_projects d ON d.event=e.id
    LEFT JOIN shifts_by_event s ON s.event=e.id ORDER BY e.id DESC`, [now]);
}

async function planningShift(db: Query, shift: PlanningShift, staff: Staff[], timezone: string, formContext: string, filters: AdminFilters, repeated: boolean, failure?: Failure) {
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
  const invitedLabel = (person: InvitedPerson) => invited.some(other => other.id !== person.id && visibleText(other.name) === visibleText(person.name))
    ? `${person.name} (${person.email})` : person.name;
  const unanswered = invited.filter(person => !person.declined && !replied.has(person.id)).map(person => ({
    ...person, label: invitedLabel(person),
  }));
  const replyName = (response: NamedReply) => responses.some(other =>
    other.person !== response.person && visibleText(other.name) === visibleText(response.name))
    ? `${response.name} (${response.email})` : response.name;
  const conflictBase = filters.onlyFree || filters.eventQuery ? adminSectionsPath({ ...filters, eventQuery: '', onlyFree: false }) : '';
  const replies = await Promise.all(responses.map(async response => <ShiftReply key={response.person} shift={shift} response={response}
    personLabel={replyName(response)} shiftLabel={label} upcoming={upcoming} needsQualification={needsQualification} formContext={formContext}
    conflictBase={conflictBase}
    missing={await missingQualifications(db,shift,response.person,'assign',timezone)}/>));
  const editableDraft = shift.visibility === 'draft' && upcoming;
  const audienceError = editableDraft && failure?.audienceError ? failure.message : undefined;
  if (failure?.type === 'draft-edit' && failure.form && valueOf(failure.form, 'revision') !== String(shift.placement_revision)) {
    failure = { type: 'draft-edit', message: 'Der Schichtentwurf hat sich geändert. Prüfe den aktuellen Stand.' };
  }
  const draftFieldError = failure?.type === 'draft-edit' && (failure.field || failure.timeErrors);
  const alert = draftFieldError && !editableDraft ? 'Der Schichtentwurf kann nicht mehr bearbeitet werden. Prüfe den aktuellen Stand.' : failure?.message;
  const cancelId = `cancel-dispo-${shift.id}`;
  const cancelLabel = repeated ? shiftLabel(shift, timezone) : label;
  return <div className="shift" id={`shift-${shift.id}`} tabIndex={-1} key={shift.id}><h3>{title}</h3>
    <Alert message={audienceError || (draftFieldError && editableDraft) ? undefined : alert}/>
    <p><Status state={shift.cancelled_at ? 'cancelled' : shift.visibility}/>{running && <> <Status state="running"/></>}</p>
    <ShiftFacts shift={shift} timezone={timezone}/>
    {requirements.length > 0 && <p>{requirements.map(r => r.name + (r.timing === 'apply' ? ' (vor Bewerbung)' : ' (vor Einteilung)')).join(' · ')}</p>}
    <p><a href={`${adminSectionsPath(filters, [['einsatz', String(shift.event)], ['schichtvorlage', String(shift.id)]])}#schicht-anlegen-${shift.event}`}
      aria-label={`${label} als Vorlage verwenden`}>Als Vorlage verwenden</a></p>
    {shift.visibility === 'draft' && !shift.cancelled_at && <DraftQuestions stored={shift.questions}/>}
    {editableDraft && <EditDraft shift={shift} timezone={timezone} formContext={formContext}
      failure={failure?.type === 'draft-edit' ? failure : undefined}/>}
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
    {upcoming && <Confirmation id={cancelId} toggle="Schicht zurücknehmen" title="Schicht zurücknehmen?"
      toggleLabel={`Schicht zurücknehmen: ${cancelLabel} · Schicht #${shift.id}`} descriptionId={`${cancelId}-folge`}
      action="/dispo/schicht-zuruecknehmen" submit="Rücknahme bestätigen"
      detail={<div id={`${cancelId}-folge`}>
        <p><strong>{cancelLabel}</strong> bis {date(shift.ends, timezone)}{' · '}Schicht #{shift.id}</p>
        <p>{shift.filled} von {shift.slots} Plätzen besetzt</p>
        <p>Die Schicht ist anschließend für weitere Bewerbungen und Einteilungen geschlossen. Die erwartete Vergütung entfällt im Portal.</p>
      </div>}>
      <Hidden name="shift" value={shift.id}/><Hidden name="revision" value={shift.placement_revision}/>
      <Hidden name="formContext" value={formContext}/></Confirmation>}
    {upcoming && shift.visibility === 'invite' && (available.length > 0 ? <Invitation shift={shift} staff={available} formContext={formContext}/>
      : <Empty>{eligible.length ? 'Alle einladbaren Poolmitglieder sind bereits eingeladen.'
        : 'Zurzeit kann kein Poolmitglied eingeladen werden.'}</Empty>)}
    {upcoming && shift.visibility !== 'draft' && shift.filled >= shift.slots && responses.some(response => response.status === 'interested') &&
      <p>Es liegen Interessen vor. Alle Plätze sind besetzt.</p>}
    {replies.length ? <ul className="items">{replies}</ul> : <Empty>Noch keine Bewerbungen.</Empty>}</div>;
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
  const criteria = readAdminFilters(filters);
  if (failure) criteria.onlyFree = false;
  const { query, status, proofPending, qualification, eventQuery, onlyFree } = criteria;
  const now = readingTime?.toISOString() ?? await readDatabaseTime(db);
  const today = localCalendarDate(new Date(now), timezone);
  const listFilter = staffFilterQuery(criteria);
  const qualificationError = qualification && listFilter.length > staffFilterLimit ? 'Die Suchangabe ist zu lang. Kürze die Suchangabe.' : undefined;
  const qualificationKey = qualificationError || qualification.includes('\0') ? null : qualificationName(qualification);
  // Ein kopierter Altschlüssel bleibt auch bei abweichender heutiger Normalisierung suchbar.
  const originalKey = qualificationKey === null ? null : qualification;
  const filterProofs = proofPending || qualificationKey !== '';
  const [staff,events] = await Promise.all([
    rows<Staff>(db, `SELECT id,name,email,status,availability,access_suspended,access_revision,review_note,application_revision,
      CASE WHEN ($1 OR $2::text<>'') AND (NOT $1 OR EXISTS (
        SELECT 1 FROM qualification_requests request WHERE request.person=people.id AND request.state='submitted'
      )) AND ($2='' OR EXISTS (
        SELECT 1 FROM qualifications q WHERE q.person=people.id AND q.name IN ($2,$4) AND q.verified=1
          AND (q.valid_until='' OR q.valid_until >= $3)
      )) THEN (SELECT row_to_json(snapshot) FROM (SELECT ${proofSnapshotColumns('people.id', true)}) snapshot) END AS proofs
      FROM people WHERE role='staff' ORDER BY status='pending' DESC,name`,
      [proofPending, qualificationKey, today, originalKey]),
    planningEvents(db, now),
  ]);
  const shifts = events.flatMap(event => event.shifts);
  const needle = query.toLocaleLowerCase('de-DE');
  const matchingStaff = staff.filter(person => (!status || person.status === status && (status !== 'active' || !person.access_suspended)) &&
    (!filterProofs || person.proofs !== null) &&
    (!needle || [person.name, person.email].some(value => value.toLocaleLowerCase('de-DE').includes(needle))));
  const reviewTarget = filters?.get('nachweis') ?? undefined;
  const reviewFilter = reviewStaffFilter(filters?.get('personalfilter'));
  const people = await Promise.all(matchingStaff.map(person => staffReview(db,person,formContext,today,{
    failure: failure?.person === person.id ? failure : undefined, selected: person.id === openPerson,
    reviewTarget: person.id === openPerson ? reviewTarget : undefined,
    staffFilter: person.id === openPerson && reviewTarget ? reviewFilter || listFilter : listFilter,
  })));
  const missingProfile = reviewTarget && openPerson && !matchingStaff.some(person => person.id === openPerson);
  const ambiguous = ambiguousShiftIds(shifts, shift => shiftLabel(shift, timezone));
  const eventNeedle = eventQuery.toLocaleLowerCase('de-DE').normalize('NFC');
  const matchingEvents = events.filter(event => !eventNeedle || [event.title, event.location, event.reference]
    .some(value => value.toLocaleLowerCase('de-DE').normalize('NFC').includes(eventNeedle)));
  const eventViews = await Promise.all(matchingEvents.map(async event => {
    const selected = onlyFree ? event.shifts.filter(hasFreePlaces) : event.shifts;
    const template = templateState(event, events, shifts, filters);
    if (onlyFree && !selected.length && !template.prepared) return null;
    const active = onlyFree ? selected : selected.filter(shift => !shift.cancelled_at && shift.ends_in_future);
    const history = onlyFree ? [] : selected.filter(shift => shift.cancelled_at || !shift.ends_in_future);
    const renderShift = (shift: PlanningShift) => planningShift(db,shift,staff,timezone,formContext,criteria,
      ambiguous.has(shift.id),
      failure?.shift === shift.id ? failure : undefined);
    const [activeViews, historyViews] = await Promise.all([Promise.all(active.map(renderShift)), Promise.all(history.map(renderShift))]);
    return <article id={`event-${event.id}`} tabIndex={failure?.event === event.id ? -1 : undefined} key={event.id}>
      <h3>{event.title}</h3><p className="muted">{event.location}{event.reference && ' · '+event.reference}</p>
      {event.desk_project && <p><a href={event.desk_origin + '/#projects/' + event.desk_project}>Desk-Projekt öffnen</a></p>}
      <Correction event={event} shifts={event.shifts.filter(shift => !shift.cancelled_at && shift.starts_in_future)} timezone={timezone} formContext={formContext}
        failure={failure?.type === 'correction' && failure.event === event.id ? failure : undefined}/>
      <EventReference event={event} formContext={formContext} failure={failure?.type === 'reference' && failure.event === event.id ? failure : undefined}/>
      <ShiftForm event={event} timezone={timezone} attempt={newShiftAttempt(shiftSecret, event.id, user.auth_id, template.template)}
        formContext={formContext} filters={criteria} state={template} hasOtherTemplates={event.shifts.length < shifts.length}
        failure={failure?.type === 'shift' && failure.event === event.id ? failure : undefined}/>{activeViews}
      {historyViews.length > 0 && <details data-shift-history="true" open={history.some(shift => shift.id === failure?.shift)}>
        <summary>Frühere und zurückgenommene Schichten</summary>{historyViews}</details>}</article>;
  }));
  const newEventFailure = failure?.type === 'event' ? failure : undefined;
  return page({ user, formContext, adminSectionBase: adminSectionsPath(criteria), title: 'Disposition', children: <><p className="eyebrow">Disposition</p><h1>Personal und Einsätze</h1>
    {failure?.event && (failure.type === 'reference'
      ? <p><a href={`#${failure.field === 'reference' ? 'reference-input' : 'event-reference'}-${failure.event}`}>Zur externen Referenz mit der Fehlermeldung</a></p>
      : <p><a href={`#event-${failure.event}`}>{failure.type === 'correction' ? 'Zur Korrektur' : 'Zum Schichtformular'} mit der Fehlermeldung</a></p>)}
    {failure?.shift && <p><a href={`#shift-${failure.shift}`}>Zur Schicht mit der Fehlermeldung</a></p>}
    {failure?.person && <p><a href={`#person-${failure.person}`}>Zum Personalprofil mit der Fehlermeldung</a></p>}
    {newEventFailure && <p><a href="#neuer-einsatz">Zum Einsatzformular mit der Fehlermeldung</a></p>}
    <div className="overview"><div><span className="muted">Bewerbungen in Prüfung</span><strong>{staff.filter(p => p.status === 'pending').length}</strong></div>
      <div><span className="muted">Aktive Poolmitglieder</span><strong>{staff.filter(p => p.status === 'active' && !p.access_suspended).length}</strong></div></div>
    <Box title="Personal" id="personal">{(staff.length > 0 || query || status || proofPending || qualification) &&
      <StaffFilters {...criteria} qualificationError={qualificationError}/>}
      {missingProfile && <p tabIndex={-1} data-entry-focus>Das Personalprofil ist nicht mehr verfügbar.</p>}
      {people.length ? <ul className="items">{people}</ul> : <Empty>{proofPending ? 'Keine Personen mit Nachweis in Prüfung passen zu den Filtern.'
        : staff.length ? 'Keine Personen passen zu den Filtern.' : 'Sobald sich jemand registriert, erscheint die Bewerbung hier.'}</Empty>}</Box>
    <Box title="Einsätze" id="einsaetze"><NewEvent open={!events.length || Boolean(newEventFailure)} formContext={formContext}
      failure={newEventFailure} desk={desk} existing={events.filter(event => desk?.draft
        && event.desk_origin === desk.draft.origin && event.desk_project === desk.draft.id)}/>
      {(events.length > 0 || eventQuery || onlyFree) && <EventFilter {...criteria}/>}
      {onlyFree && !matchingEvents.some(event => event.shifts.some(hasFreePlaces)) &&
        <Empty>Keine künftige veröffentlichte Schicht mit freien Plätzen passt zur Auswahl.</Empty>}
      {!onlyFree && eventQuery && matchingEvents.length === 0 && <Empty>Keine Einsätze passen zur Suche.</Empty>}
      {eventViews}</Box></> });
}
