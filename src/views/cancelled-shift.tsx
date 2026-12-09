import type { Person } from '../server/auth';
import { first, type Query } from '../server/db';
import { date, page, Status } from './ui';

interface CancelledShift {
  event_title: string;
  title: string;
  starts: string;
  ends: string;
}

export async function cancelledShiftView(db: Query, user: Person, shift: number, timezone: string, formContext: string) {
  const entry = await first<CancelledShift>(db, `SELECT e.title AS event_title,s.title,s.starts,s.ends
    FROM shifts s JOIN events e ON e.id=s.event WHERE s.id=$1 AND s.cancelled_at IS NOT NULL AND (
      EXISTS (SELECT 1 FROM responses r WHERE r.shift=s.id AND r.person=$2)
      OR EXISTS (SELECT 1 FROM invitations i WHERE i.shift=s.id AND i.person=$2)
    )`, [shift, user.id]);
  if (!entry) return null;
  return page({ user, formContext, title: entry.title, children: <>
    <a href="/#bewerbungen">Zu meinen Rückmeldungen</a>
    <p className="eyebrow">{entry.event_title}</p>
    <h1>{entry.title}</h1>
    <p><Status state="cancelled"/></p>
    <p className="muted">{date(entry.starts, timezone)} bis {date(entry.ends, timezone)}</p>
  </> });
}
