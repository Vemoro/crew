import type { ReactNode } from 'react';
import type { advertisementState, AdvertisementSnapshot, reviewAdvertisementApproval } from '../server/advertisement-approvals';
import type { Person } from '../server/auth';
import { Box, Form, Hidden, Submit, date, page } from './ui';

export type ApprovalHistory = NonNullable<Awaited<ReturnType<typeof advertisementState>>>['history'];
type ApprovalReview = Awaited<ReturnType<typeof reviewAdvertisementApproval>>;

export function AdvertisementContent({ snapshot }: { snapshot: AdvertisementSnapshot }) {
  const { title, work, requirements, location, starts, ends, timezone, available, compensation } = snapshot;
  return <><h3>{title}</h3>
    <p className="preserve">{work}</p>
    {requirements && <p className="preserve">{requirements}</p>}
    <p>{location} · {date(starts, timezone)} bis {date(ends, timezone)}</p>
    <p>Freie Plätze: {available}</p>
    <p>{compensation}</p></>;
}

export function AdvertisementApprovalHistory({ history, timezone, openAttempt, transmission }: {
  history: ApprovalHistory; timezone: string; openAttempt?: FormDataEntryValue | null;
  transmission: (approval: ApprovalHistory[number]) => ReactNode;
}) {
  if (!history.length) return null;
  return <Box title="Freigaben zur Weitergabe"><ul className="items">
    {history.map((approval, index) => <li key={approval.attempt}><details open={openAttempt ? openAttempt === approval.attempt : index === 0}>
      <summary>{approval.channel} · {date(approval.approved_at, timezone)}
        {' · '}{approval.latest ? 'Letzte Freigabe' : 'Frühere Freigabe'}
        {approval.changed && ' · Überholt'}
        {!approval.eligible && ' · Nicht mehr zur Weitergabe geeignet'}</summary>
      <AdvertisementContent snapshot={approval.snapshot}/>
      {transmission(approval)}
    </details></li>)}
  </ul></Box>;
}

export function advertisementApprovalView(user: Person, shift: number, entry: ApprovalReview, context: string) {
  const action = `/dispo/anzeigenentwurf/${shift}`;
  return page({ user, formContext: context, title: 'Anzeigenfassung freigeben', children: <section className="narrow">
    <h1>Anzeigenfassung freigeben?</h1>
    <p>Kanal <strong>{entry.channel}</strong></p>
    <p>Crew speichert diese Fassung zur manuellen Weitergabe.</p>
    <Box title="Vorschau der Anzeigenfassung"><AdvertisementContent snapshot={entry.snapshot}/></Box>
    <div className="dialog-actions">
      <form method="get" action={action}><button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button></form>
      <Form action={action}><Hidden name="advertisementAction" value="approve"/><Hidden name="channel" value={entry.channel}/>
        <Hidden name="formContext" value={context}/><Hidden name="approvalProof" value={entry.proof}/>
        <Submit>Fassung freigeben</Submit>
      </Form>
    </div>
  </section> });
}
