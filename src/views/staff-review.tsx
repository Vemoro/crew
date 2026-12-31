import type { Person } from '../server/auth';
import { qualificationRequestKey } from '../server/qualifications';
import { staffProfileLocation } from '../server/staff-filters';
import type { Failure } from './admin';
import { planningPath } from './admin-filters';
import type { ProofSnapshot } from './staff';
import { Alert, Confirmation, Field, Form, Hidden, Qualifications, Requests, Status, Submit, valueOf } from './ui';

type ProfileDetails = ProofSnapshot & Pick<Person,'availability'|'access_revision'|'review_note'> & { application_revision: number };
export type Staff = Pick<Person,'id'|'name'|'email'|'status'|'access_suspended'>
  & { proof_matches: boolean | null; proofs: ProfileDetails | null };

export function staffReview(person: Staff, formContext: string, today: string, options: {
  failure?: Failure; selected: boolean; reviewTarget?: string; staffFilter: string; ambiguousName: boolean; focus: boolean; confirmation?: string | null;
}) {
  const { failure, selected, reviewTarget, staffFilter, ambiguousName, focus, confirmation } = options;
  const personLabel = ambiguousName ? `${person.name} (${person.email})` : person.name;
  const suspended = Boolean(person.access_suspended);
  const status = suspended ? <span className="status danger">Zugang gesperrt</span> : <Status state={person.status}/>;
  const profileParams = new URLSearchParams(staffFilter);
  profileParams.set('profil',String(person.id));
  if (!selected || !person.proofs) return <li id={`person-${person.id}`} tabIndex={-1} key={person.id}>
    <a className="planning-link" href={`/dispo?${profileParams}#person-${person.id}`}>{personLabel}</a>{' '}{status}
  </li>;
  const { qualifications, requests, availability, access_revision, review_note, application_revision } = person.proofs;
  const values = failure?.form;
  const canRequest = person.status === 'active' && !suspended;
  const canReview = person.status !== 'active';
  const nameError = canRequest && failure?.type === 'request' && failure.field === 'name' ? failure.message : undefined;
  const noteError = canRequest && failure?.type === 'request' && failure.field === 'note' ? failure.message : undefined;
  const applicationNoteError = canReview && failure?.type === 'application' && failure.field === 'note' ? failure.message : undefined;
  const filterField = <Hidden name="personalfilter" value={staffFilter}/>;
  const accessTitle = suspended ? 'Zugang wieder freigeben?' : 'Zugang sperren?';
  const focusQualification = reviewTarget ? qualifications.find(entry => String(entry.id) === reviewTarget)?.id : undefined;
  const accessKey = `zugang-${access_revision}`;
  const requestKey = (request: ProofSnapshot['requests'][number]) => `nachforderung-${qualificationRequestKey(formContext,request)}-${request.revision}`;
  const reviewKey = (proof: ProofSnapshot['qualifications'][number]) => `nachweis-${proof.id}-${proof.revision}`;
  const withdrawable = (request: ProofSnapshot['requests'][number]) => request.state === 'open' || request.state === 'replacement_required';
  const staleConfirmation = Boolean(confirmation && (canReview || confirmation !== accessKey) &&
    !requests.some(request => withdrawable(request) && requestKey(request) === confirmation) &&
    !qualifications.some(proof => proof.verified && reviewKey(proof) === confirmation));
  const message = failure?.message ?? (staleConfirmation ? 'Die Rückfrage ist nicht mehr aktuell. Prüfe den aktuellen Stand des Profils.' : undefined);
  const confirm = (key: string) => {
    const params = new URLSearchParams({ profil:String(person.id), bestaetigen:key });
    if (staffFilter) params.set('personalfilter',staffFilter);
    return { params, cancel: confirmation === key ? staffProfileLocation(person.id,staffFilter) : undefined };
  };
  return <li id={`person-${person.id}`} tabIndex={-1} key={person.id} data-entry-focus={Boolean((reviewTarget || focus) && !focusQualification && !confirmation) || undefined}>
    <details open><summary>{personLabel}{' '}{status}</summary>
    <p><a href={`${planningPath(staffFilter)}#personal`}>Zur Personalliste</a></p>
    <Alert message={nameError || noteError || applicationNoteError ? undefined : message} focus={Boolean(message)}/><p>{person.email}</p>
    <p className="preserve">{availability || 'Keine typische Verfügbarkeit hinterlegt.'}</p>
    {suspended && failure?.type === 'application' && <p>Gespeicherte Bewerbungsentscheidung <Status state={person.status}/></p>}
    {review_note && <p className="preserve"><strong>Gespeicherte Rückmeldung</strong><br/>{review_note}</p>}
    <Qualifications entries={qualifications} today={today} reviewContext={formContext} focusId={focusQualification}
      reviewConfirmation={proof => confirm(reviewKey(proof))}
      staffFilter={staffFilter} personLabel={ambiguousName ? personLabel : undefined}/><Requests entries={requests} actions={(request,index) => withdrawable(request) &&
      <Confirmation id={`request-withdraw-${person.id}-${index}`} title="Nachforderung zurücknehmen?" toggle="Nachforderung zurücknehmen"
        action="/dispo/nachforderung-zuruecknehmen" submit="Rücknahme bestätigen"
        fallback={confirm(requestKey(request))}
        toggleLabel={ambiguousName ? `Nachforderung zurücknehmen: ${request.name} · ${personLabel}` : undefined}
        detail={<><p><strong>{request.name}</strong> · {personLabel}</p><p>Die Aufgabe verschwindet aus dem Personalportal. Vorhandene Nachweise bleiben erhalten.</p></>}>
        <Hidden name="person" value={person.id}/><Hidden name="name" value={request.name}/><Hidden name="revision" value={request.revision}/>
        <Hidden name="formContext" value={formContext}/>{filterField}
      </Confirmation>}/>
    {canRequest && <details open={failure?.type === 'request'}>
      <summary>{ambiguousName ? `Nachweis anfordern: ${personLabel}` : 'Nachweis anfordern'}</summary>
      <Form action="/dispo/nachforderung"><Hidden name="person" value={person.id}/>
        <Hidden name="formContext" value={formContext}/>{filterField}
        <Field title="Bezeichnung (wie im Personalnachweis)" error={nameError}>{control => <input {...control} name="name"
          maxLength={100} required autoFocus={Boolean(nameError)} defaultValue={valueOf(values,'name')}/>}</Field>
        <Field title="Anforderung für das Personalportal" error={noteError}>{control => <textarea {...control} name="note"
          maxLength={1000} required autoFocus={Boolean(noteError)} defaultValue={valueOf(values,'note')}/>}</Field>
        <Field title="PDF erforderlich">{control => <input {...control} type="checkbox" name="pdfRequired" value="yes"
          defaultChecked={values?.get('pdfRequired') === 'yes'}/>}</Field>
        <Submit label={ambiguousName ? `Nachweis anfordern: ${personLabel}` : undefined}>Nachweis anfordern</Submit></Form></details>}
    {canReview ? <Form action="/dispo/freigabe"><Hidden name="person" value={person.id}/>
      <Hidden name="revision" value={application_revision}/><Hidden name="formContext" value={formContext}/>{filterField}
      <Field title="Rückmeldung an die Person (optional)" error={applicationNoteError}>{control => <textarea {...control} name="note" maxLength={1000}
        autoFocus={Boolean(applicationNoteError)} defaultValue={valueOf(values,'note',review_note)}/>}</Field>
      <Field title="Entscheidung">{control => <select {...control} name="status" defaultValue={valueOf(values,'status',person.status)}><option value="pending">In Prüfung belassen</option>
        <option value="active">In den Pool aufnehmen</option><option value="rejected">Ablehnen</option></select>}</Field>
      <Submit label={ambiguousName ? `Entscheidung speichern: ${personLabel}` : undefined}>Entscheidung speichern</Submit></Form>
      : <Confirmation id={`access-${person.id}`} title={accessTitle} toggle={accessTitle.slice(0,-1)} action="/dispo/kontozugang"
        fallback={confirm(accessKey)}
        toggleLabel={ambiguousName ? `${accessTitle.slice(0,-1)}: ${personLabel}` : undefined}
        submit={suspended ? 'Zugang freigeben' : 'Sperre bestätigen'} danger={!suspended}
        detail={<><p><strong>{personLabel}</strong></p><p>{suspended ? 'Die Person kann sich wieder anmelden. Frühere Sitzungen bleiben ungültig.'
          : 'Die Person wird abgemeldet. Bestätigte Schichten bleiben reserviert, bis die Dispo sie prüft.'}</p></>}>
        <Hidden name="person" value={person.id}/><Hidden name="revision" value={access_revision}/>
        <Hidden name="action" value={suspended ? 'resume' : 'suspend'}/><Hidden name="formContext" value={formContext}/>{filterField}
      </Confirmation>}
  </details></li>;
}
