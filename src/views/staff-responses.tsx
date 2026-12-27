import type { Person } from '../server/auth';
import type { ReactNode } from 'react';
import type { PortalShift, Shift } from '../server/planning';
import { Alert, date, Empty, page, ShiftFacts, Status, type StatusName } from './ui';

export const personalHistoryPath = '/rueckmeldungen/verlauf';

export const portalShiftStatus = (shift: PortalShift): StatusName => shift.cancelled_at ? 'cancelled'
  : shift.declined ? 'declined' : shift.released_by_dispo ? 'released' : shift.reply_status ?? 'interested';

export function ReplyStatus({ shift }: { shift: PortalShift }) {
  return <p><Status state={portalShiftStatus(shift)}/>
    {shift.cancelled_at && shift.declined && <> <Status state="declined"/></>}</p>;
}

export function personalHistoryView(user: Person, timezone: string, formContext: string, shifts: PortalShift[],
  { next, continued, restarted }: { next?: string; continued?: boolean; restarted?: boolean } = {}) {
  const title = 'Vergangene Rückmeldungen';
  return page({ user, formContext, title, children: <>
    <h1 id="personal-history-title">{title}</h1>
    <p><a className="planning-link" href="/#bewerbungen">Zu meinen Rückmeldungen</a></p>
    {restarted && <Alert message="Dieser Verlaufslink ist abgelaufen oder ungültig. Du siehst die neuesten Rückmeldungen."/>}
    <section aria-labelledby="personal-history-title"><ShiftList shifts={shifts} timezone={timezone} heading="h2"
      empty={continued ? 'Hier gibt es keine weiteren Rückmeldungen.' : 'Du hast keine vergangenen Rückmeldungen.'}
      render={shift => <><ReplyStatus shift={shift}/>{shift.cancelled_at &&
        <ResponseShiftLink shift={shift} status="cancelled" timezone={timezone}/>}</>}/>
      {(next || continued) && <nav aria-label="Verlaufsseiten">
        {continued && <p><a className="planning-link" href={personalHistoryPath}>Neueste Rückmeldungen</a></p>}
        {next && <p><a className="planning-link" href={personalHistoryPath+'?weiter='+next}>Ältere Rückmeldungen</a></p>}
      </nav>}
    </section>
  </> });
}

export function ShiftList<Item extends Shift>({ shifts, render, timezone, empty, heading: Heading = 'h3' }: {
  shifts: Item[]; render: (shift: Item) => ReactNode; timezone: string; empty: string; heading?: 'h2' | 'h3';
}) {
  return shifts.length ? <ul className="items">{shifts.map(shift => <li key={shift.id}><Heading>{shift.event_title} · {shift.title}</Heading>
    <ShiftFacts shift={shift} timezone={timezone}/>{render(shift)}</li>)}</ul> : <Empty>{empty}</Empty>;
}

export function offerLabel(shift: Shift, timezone: string) {
  return `${shift.event_title} · ${shift.title} · ${date(shift.starts, timezone)} bis ${date(shift.ends, timezone)}`;
}

export function ResponseShiftLink({ shift, status, timezone }: {
  shift: PortalShift; status: StatusName; timezone: string;
}) {
  const href = `/schichten/${shift.id}`;
  if (status === 'cancelled' && shift.visibility !== 'draft') {
    return <p><a href={href}>Rücknahme ansehen</a></p>;
  }
  if (shift.offered && status === 'withdrawn') {
    return <p><a href={href} aria-label={`Schicht erneut ansehen: ${offerLabel(shift, timezone)}`}>Schicht erneut ansehen</a></p>;
  }
  if ((shift.offered && ['interested', 'assigned'].includes(status)) || (status === 'declined' && shift.starts_in_future)) {
    return <p><a href={href}>Schicht ansehen</a></p>;
  }
  return null;
}
