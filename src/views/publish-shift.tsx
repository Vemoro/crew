import type { Person } from '../server/auth';
import { Form, Hidden, page, Submit } from './ui';

export function publishShiftPreview(user: Person, shift: number, revision: number, draft: { title: string; event_title: string }, audience: 'pool' | 'invite', formContext: string) {
  return page({ user, formContext, title: 'Schicht veröffentlichen', children: <section className="narrow" aria-labelledby="publish-title">
    <h1 id="publish-title">Schicht veröffentlichen?</h1>
    <p>„{draft.title}“ im Einsatz „{draft.event_title}“ wird veröffentlicht.</p>
    <p>{audience === 'pool' ? 'Die Schicht ist anschließend für den aktiven Pool sichtbar.'
      : 'Die Schicht wird erst für einzeln eingeladene Personen sichtbar.'}</p>
    <div className="dialog-actions">
      <form method="get" action={`/dispo#shift-${shift}`}><button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button></form>
      <Form action="/dispo/sichtbarkeit"><Hidden name="shift" value={shift}/><Hidden name="publishAudience" value={audience}/>
        <Hidden name="revision" value={revision}/>
        <Hidden name="formContext" value={formContext}/>
        <Submit>Schicht veröffentlichen</Submit></Form>
    </div>
  </section> });
}
