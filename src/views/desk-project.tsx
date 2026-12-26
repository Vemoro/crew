import type { DeskDraft } from '../server/desk-projects';
import type { CrewEvent } from '../server/planning';
import { Field, Hidden, valueOf } from './ui';

export function DeskProjectInput({ form, error }: { form?: FormData; error?: string }) {
  return <>
    <Field title="Desk-Projektlink" error={error}>{control => <input {...control} name="deskLink" inputMode="url" autoFocus={Boolean(error)}
      maxLength={600} defaultValue={valueOf(form,'deskLink')}/>}</Field>
    <div><button className="quiet" type="submit" formAction="/dispo/desk-projekt" formNoValidate>Projekt aus Desk abrufen</button></div>
    <noscript><p className="muted">Zum Speichern wähle „Einsatz anlegen“.</p></noscript>
  </>;
}

export function DeskProjectSource({ draft, existing }: { draft: DeskDraft; existing: CrewEvent[] }) {
  return <>
    <p tabIndex={-1} data-entry-focus>Desk-Projekt <strong>{draft.name}</strong> · {draft.origin}</p>
    {draft.name.length > 120 && <p>Der Desk-Projektname ist länger als 120 Zeichen. Gib einen kürzeren Einsatznamen ein.</p>}
    {existing.length > 0 && <p>Bereits verknüpft mit {existing.map(event => <span key={event.id}>
      <a href={'/dispo#event-' + event.id}>{event.title}</a>{' '}
    </span>)}</p>}
    <DeskProjectFields draft={draft}/>
  </>;
}

export function DeskProjectFields({ draft }: { draft: DeskDraft }) {
  return <>
    <Hidden name="deskOrigin" value={draft.origin}/>
    <Hidden name="deskProject" value={draft.id}/>
    <Hidden name="deskTitle" value={draft.name}/>
    <Hidden name="deskProof" value={draft.proof}/>
  </>;
}
