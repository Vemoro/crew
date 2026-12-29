import { unavailableDayPath, type UnavailableProfile } from '../server/unavailable-days';
import { Empty, Field, Form, Hidden, Submit } from './ui';

export function unavailableDayLabel(day: string) {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(day + 'T00:00:00Z'));
}

export function UnavailableDays({ profile, today, timezone, formContext, readOnly = false, error }: {
  profile: UnavailableProfile; today: string; timezone: string; formContext: string; readOnly?: boolean; error?: { message: string; day?: string };
}) {
  return <section id="nicht-verfuegbar" tabIndex={-1}>
    <h3>Nicht verfügbare Tage</h3>
    {!readOnly && <Form action={unavailableDayPath}>
      <Hidden name="formContext" value={formContext}/>
      <Hidden name="unavailableRevision" value={profile.revision}/>
      <Field title="Datum" hint={`Datum in ${timezone}.`} error={error?.message}>
        {control => <input {...control} name="day" type="date" min={today} defaultValue={error?.day} required autoFocus={Boolean(error)}/>}
      </Field>
      <Submit>Tag hinzufügen</Submit>
    </Form>}
    {profile.entries.length ? <ul className="items">{profile.entries.map(entry => <li key={entry.id}>
      <time dateTime={entry.day}>{unavailableDayLabel(entry.day)}</time>
      {!readOnly && <Form action={unavailableDayPath} secondary>
        <Hidden name="formContext" value={formContext}/><Hidden name="unavailableId" value={entry.id}/>
        <Submit label={`Tag entfernen: ${unavailableDayLabel(entry.day)}`}>Tag entfernen</Submit>
      </Form>}
    </li>)}</ul> : <Empty>Keine nicht verfügbaren Tage eingetragen.</Empty>}
  </section>;
}
