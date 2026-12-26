import type { AssignmentConflict } from '../server/planning';
import { date } from './ui';

export function AssignmentConflicts({ shifts, timezone, href }: {
  shifts: AssignmentConflict[]; timezone: string; href: string;
}) {
  if (!shifts.length) return null;
  return <div>
    <p><strong>Du bist zeitgleich bereits eingeteilt.</strong></p>
    <ul>{shifts.map(shift => <li key={shift.id}>{shift.event_title} · {shift.title}
      <br/>{date(shift.starts, timezone)} bis {date(shift.ends, timezone)}</li>)}</ul>
    <p><a href={href}>Meine Einteilungen ansehen</a></p>
  </div>;
}
