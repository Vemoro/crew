import { unavailableDayPath, type UnavailableDay } from '../server/unavailable-days';
import { Empty, Field, Form, Hidden, Submit } from './ui';

export function unavailableDayLabel(day: string) {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(new Date(day + 'T00:00:00Z'));
}

export function UnavailableDays({ entries, today, revision, formContext, error }: {
  entries: UnavailableDay[]; today: string; revision: number; formContext: string; error?: string;
}) {
  return <section id="nicht-verfuegbar" tabIndex={-1}>
    <h3>Nicht verfügbare Tage</h3>
    <Form action={unavailableDayPath}>
      <Hidden name="formContext" value={formContext}/>
      <Hidden name="unavailableRevision" value={revision}/>
      <Field title="Datum" hint="Datum in der Zeitzone dieser Crew-Instanz." error={error}>
        {control => <input {...control} name="day" type="date" min={today} required autoFocus={Boolean(error)}/>}
      </Field>
      <Submit>Tag hinzufügen</Submit>
    </Form>
    {entries.length ? <ul className="items">{entries.map(entry => <li key={entry.id}>
      <time dateTime={entry.day}>{unavailableDayLabel(entry.day)}</time>
      <Form action={unavailableDayPath} secondary>
        <Hidden name="formContext" value={formContext}/><Hidden name="unavailableId" value={entry.id}/>
        <Submit label={`Nicht verfügbaren Tag ${unavailableDayLabel(entry.day)} entfernen`}>Tag entfernen</Submit>
      </Form>
    </li>)}</ul> : <Empty>Keine nicht verfügbaren Tage eingetragen.</Empty>}
  </section>;
}
