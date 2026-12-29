import type { Person } from '../server/auth';
import { first, type Query } from '../server/db';
import { shiftEventTitle } from '../server/planning';
import { page, shiftPeriod, Status } from './ui';

interface CancelledShift {
  event_title: string;
  title: string;
  starts: string;
  ends: string;
  successor: { id: number; starts: string; ends: string } | null;
}

export async function cancelledShiftView(db: Query, user: Person, shift: number, timezone: string, formContext: string, demo = false) {
  const entry = await first<CancelledShift>(db, `SELECT ${shiftEventTitle},s.title,s.starts,s.ends,
    (SELECT json_build_object('id',n.id,'starts',n.starts,'ends',n.ends) FROM shifts n
      WHERE n.predecessor=s.id AND n.cancelled_at IS NULL AND n.starts::timestamptz>statement_timestamp()
        AND (n.visibility='pool' OR (n.visibility='invite' AND EXISTS (
          SELECT 1 FROM invitations i WHERE i.shift=n.id AND i.person=p.id AND i.declined_at IS NULL
        )))) AS successor
    FROM shifts s JOIN events e ON e.id=s.event
    JOIN people p ON p.id=$2 AND p.role='staff' AND p.status='active' AND p.access_suspended=0
    WHERE s.id=$1 AND s.cancelled_at IS NOT NULL AND s.visibility IN ('pool','invite') AND (
      EXISTS (SELECT 1 FROM responses r WHERE r.shift=s.id AND r.person=p.id)
      OR EXISTS (SELECT 1 FROM invitations i WHERE i.shift=s.id AND i.person=p.id)
    )`, [shift,user.id]);
  if (!entry) return null;
  return page({ user, formContext, demo, title: entry.title, children: <>
    <a href="/#bewerbungen">Zu meinen Rückmeldungen</a>
    <p className="eyebrow">{entry.event_title}</p>
    <h1>{entry.title}</h1>
    <p><Status state="cancelled"/></p>
    <p className="muted">{shiftPeriod(entry, timezone)}</p>
    {entry.successor && <p>Neuer Termin: {shiftPeriod(entry.successor, timezone)}{' '}
      <a href={`/schichten/${entry.successor.id}`}>Nachfolgeschicht ansehen</a></p>}
  </> });
}
