import type { AssignmentConflict } from '../server/planning';
import { shiftPeriod } from './ui';

export function AssignmentConflicts({ shifts, timezone, href }: {
  shifts: AssignmentConflict[]; timezone: string; href: string;
}) {
  if (!shifts.length) return null;
  return <div>
    <p><strong>Du bist zeitgleich bereits eingeteilt.</strong></p>
    <ul>{shifts.map(shift => <li key={shift.id}>{shift.event_title} · {shift.title}
      <br/>{shiftPeriod(shift, timezone)}</li>)}</ul>
    <p><a href={href}>Meine Einteilungen ansehen</a></p>
  </div>;
}
