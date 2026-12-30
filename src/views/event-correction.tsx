import type { CrewEvent, Shift } from '../server/planning';
import type { Failure } from './admin';
import { Alert, date, Field, Form, Hidden, Submit, valueOf } from './ui';

export function EventCorrection({ event, shifts, timezone, formContext, failure }: {
  event: CrewEvent; shifts: Shift[]; timezone: string; formContext: string; failure?: Failure;
}) {
  const form = failure?.form;
  const titleError = failure?.field === 'title' ? failure.message : undefined;
  const locationError = failure?.field === 'location' ? failure.message : undefined;
  const instructionsError = failure?.field === 'instructions' ? failure.message : undefined;
  return <details open={Boolean(failure)}><summary>Einsatzangaben korrigieren</summary>
    <Alert message={titleError || locationError || instructionsError ? undefined : failure?.message}/>
    {shifts.length ? <><p>Die Änderung betrifft diese Schichten</p><ul>{shifts.map(shift => <li key={shift.id}>{shift.title} · {date(shift.starts,timezone)}</li>)}</ul></>
      : <p>Derzeit sind keine bevorstehenden Schichten betroffen.</p>}
    <p>Begonnene, vergangene und zurückgenommene Schichten behalten ihre bisherigen Angaben.</p>
    <Form action="/dispo/einsatz-korrigieren"><Hidden name="event" value={event.id}/><Hidden name="revision" value={event.revision}/>
      <Hidden name="formContext" value={formContext}/>
      <Field title="Korrigierter Einsatzname" error={titleError}>{control => <input {...control} name="title" required
        maxLength={120} autoFocus={Boolean(titleError)} defaultValue={valueOf(form,'title',event.title)}/>}</Field>
      <Field title="Korrigierter Ort" error={locationError}>{control => <input {...control} name="location" required
        maxLength={180} autoFocus={Boolean(locationError)} defaultValue={valueOf(form,'location',event.location)}/>}</Field>
      <Field title="Korrigierter Treffpunkt und Hinweise" error={instructionsError}>{control => <textarea {...control} name="instructions"
        maxLength={2000} autoFocus={Boolean(instructionsError)} defaultValue={valueOf(form,'instructions',event.instructions)}/>}</Field>
      <Submit>Angaben aktualisieren</Submit></Form></details>;
}
