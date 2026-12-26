import type { Person } from '../server/auth';
import { deskEventPath, type DeskDraft, type DeskEvent } from '../server/desk-projects';
import { FormFieldError, type InputError } from '../server/inputs';
import { DeskProjectFields } from './desk-project';
import { Alert, Confirmation, Field, Form, Hidden, Submit, page, valueOf } from './ui';

type DeskEventViewState = { draft?: DeskDraft; error?: InputError; form?: FormData };

function EventDeskFields({ event, formContext, action }: { event: DeskEvent; formContext: string; action: string }) {
  return <><Hidden name="event" value={event.id}/><Hidden name="revision" value={event.revision}/>
    <Hidden name="formContext" value={formContext}/><Hidden name="deskAction" value={action}/></>;
}

export function eventDeskView(user: Person, event: DeskEvent, formContext: string, enabled: boolean, state: DeskEventViewState = {}) {
  const { draft, error, form } = state;
  const fieldError = error instanceof FormFieldError && error.field === 'deskLink' ? error.message : undefined;
  const editing = `${deskEventPath}?einsatz=${event.id}`;
  return page({ user, formContext, title: 'Desk-Projektbezug', children:
    <section className="narrow" aria-labelledby="desk-event-title">
      <h1 id="desk-event-title" tabIndex={-1} data-entry-focus={!draft && !error || undefined}>Desk-Projektbezug</h1>
      <p className="muted">{event.title}</p>
      <Alert message={fieldError ? undefined : error?.message} focus/>
      {event.desk_project ? <p><a href={event.desk_origin + '/#projects/' + event.desk_project}>Aktuelles Desk-Projekt öffnen</a>
        <br/><span className="muted">{event.desk_origin} · <span>{event.desk_project}</span></span></p>
        : <p>Für diesen Einsatz ist kein Desk-Projekt hinterlegt.</p>}
      {draft ? <>
        <h2 tabIndex={-1} data-entry-focus>Neuen Bezug prüfen</h2>
        <p><a href={draft.origin + '/#projects/' + draft.id}>{draft.name}</a>
          <br/><span className="muted">{draft.origin} · <span>{draft.id}</span></span></p>
        <Form action={deskEventPath}>
          <EventDeskFields event={event} formContext={formContext} action="save"/><DeskProjectFields draft={draft}/>
          <p><a href={editing}>Abbrechen</a></p><Submit>Bezug speichern</Submit>
        </Form>
      </> : <>
        {enabled ? <Form action={deskEventPath}>
          <EventDeskFields event={event} formContext={formContext} action="preview"/>
          <Field title="Desk-Projektlink" error={fieldError}>{control =>
            <input {...control} name="deskLink" inputMode="url" maxLength={600} autoFocus={Boolean(fieldError)}
              defaultValue={valueOf(form, 'deskLink')}/>}</Field>
          <Submit>Projekt aus Desk abrufen</Submit>
        </Form> : <p>Der Desk-Abruf ist derzeit nicht eingerichtet.</p>}
        {event.desk_project && <Confirmation id="unlink-desk-event" title="Desk-Projektbezug lösen?"
          toggle="Bezug lösen" submit="Bezug lösen bestätigen" action={deskEventPath}
          detail={<p>Die Verknüpfung für „{event.title}“ wird entfernt. Der Einsatz und seine Schichten bleiben erhalten.</p>}>
          <EventDeskFields event={event} formContext={formContext} action="unlink"/>
        </Confirmation>}
      </>}
      <p><a href={`/dispo#event-${event.id}`}>Zum Einsatz</a></p>
    </section>,
  });
}
