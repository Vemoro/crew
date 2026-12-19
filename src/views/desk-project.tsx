import type { DeskDraft } from '../server/desk-projects';
import type { CrewEvent } from '../server/planning';
import { Field, Form, Hidden, Submit, valueOf } from './ui';

export function DeskProjectInput({ formContext, form, error }: { formContext: string; form?: FormData; error?: string }) {
  return <Form action="/dispo/desk-projekt">
    <Hidden name="formContext" value={formContext}/>
    <Field title="Desk-Projektlink" error={error}>{control => <input {...control} name="deskLink" type="url" required autoFocus={Boolean(error)}
      maxLength={600} defaultValue={valueOf(form,'deskLink')}/>}</Field>
    <Submit>Projekt aus Desk abrufen</Submit>
  </Form>;
}

export function DeskProjectSource({ draft, existing }: { draft: DeskDraft; existing: CrewEvent[] }) {
  return <>
    <p tabIndex={-1} data-entry-focus>Desk-Projekt <strong>{draft.name}</strong> · {draft.origin}</p>
    {draft.name.length > 120 && <p>Der Desk-Projektname ist länger als 120 Zeichen. Gib einen kürzeren Einsatznamen ein.</p>}
    {existing.length > 0 && <p>Bereits verknüpft mit {existing.map(event => <span key={event.id}>
      <a href={'/dispo#event-' + event.id}>{event.title}</a>{' '}
    </span>)}</p>}
    <Hidden name="deskOrigin" value={draft.origin}/>
    <Hidden name="deskProject" value={draft.id}/>
    <Hidden name="deskTitle" value={draft.name}/>
    <Hidden name="deskProof" value={draft.proof}/>
  </>;
}
