import { planningShiftPath } from '../planning-links';
import type { Person } from '../server/auth';
import type { Shift } from '../server/planning';
import { date, Form, Hidden, page, Submit } from './ui';

export type PublishDraft = Pick<Shift, 'title' | 'event_title' | 'starts' | 'ends'>;

export function publishShiftPreview(user: Person, shift: number, revision: number, draft: PublishDraft,
  audience: 'pool' | 'invite', formContext: string, timezone: string) {
  return page({ user, formContext, title: 'Schicht veröffentlichen', children: <section className="narrow" aria-labelledby="publish-title">
    <h1 id="publish-title">Schicht veröffentlichen?</h1>
    <p>„{draft.title}“ im Einsatz „{draft.event_title}“ wird veröffentlicht.</p>
    <p>{date(draft.starts, timezone)} bis {date(draft.ends, timezone)}</p>
    <p>{audience === 'pool' ? 'Die Schicht ist anschließend für den aktiven Pool sichtbar.'
      : 'Die Schicht wird erst für einzeln eingeladene Personen sichtbar.'}</p>
    <div className="dialog-actions">
      <form method="get" action={planningShiftPath(shift)}><button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button></form>
      <Form action="/dispo/sichtbarkeit"><Hidden name="shift" value={shift}/><Hidden name="publishAudience" value={audience}/>
        <Hidden name="revision" value={revision}/>
        <Hidden name="formContext" value={formContext}/>
        <Submit>Schicht veröffentlichen</Submit></Form>
    </div>
  </section> });
}
