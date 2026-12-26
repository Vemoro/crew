import { rows, type Query } from './db';
import { assignmentOverlapQuery, shiftQuery, type CrewEvent, type OverviewShift, type Reply } from './planning';

type InvitedPerson = { id: number; name: string; email: string; invitation: string; declined: boolean };
export type NamedReply = Reply & { name: string; email: string; availability: string; access_suspended: number;
  conflicting_shift: number | null; unavailable_days: string[] };
export type PlanningShift = OverviewShift & { replies: NamedReply[]; invited: InvitedPerson[] };
type PlanningEvent = CrewEvent & { desk_origin?: string; desk_project?: string; shifts: PlanningShift[] };

export function planningEvents(db: Query, now: string, timezone: string) {
  return rows<PlanningEvent>(db, `WITH planned AS (
    SELECT slot.*,slot.starts::timestamptz>$1::timestamptz AS starts_in_future,
      slot.ends::timestamptz>$1::timestamptz AS ends_in_future,coalesce((
    SELECT json_agg(reply ORDER BY CASE reply.status WHEN 'assigned' THEN 0 WHEN 'interested' THEN 1 ELSE 2 END,reply.name)
    FROM (SELECT r.*,p.name,p.email,p.availability,p.access_suspended,
      CASE WHEN r.status='interested' THEN
        (SELECT planned.id ${assignmentOverlapQuery('slot.ends', 'slot.starts')} AND booked.person=r.person ORDER BY planned.starts,planned.id LIMIT 1)
      END AS conflicting_shift,
      CASE WHEN slot.cancelled_at IS NULL AND slot.visibility IN ('pool','invite')
        AND slot.starts::timestamptz>$1::timestamptz AND r.status IN ('interested','assigned') THEN ARRAY(
        SELECT to_char(u.day,'YYYY-MM-DD') FROM unavailable_days u WHERE u.person=r.person
          AND u.day BETWEEN (slot.starts::timestamptz AT TIME ZONE $2::text)::date
            AND ((slot.ends::timestamptz - interval '1 microsecond') AT TIME ZONE $2::text)::date
        ORDER BY u.day
      ) ELSE ARRAY[]::text[] END AS unavailable_days
      FROM responses r JOIN people p ON p.id=r.person WHERE r.shift=slot.id) reply
    ),'[]'::json) AS replies,coalesce((
    SELECT json_agg(invited ORDER BY invited.name,invited.id)
    FROM (SELECT p.id,p.name,p.email,i.attempt AS invitation,i.declined_at IS NOT NULL AS declined
      FROM invitations i JOIN people p ON p.id=i.person WHERE i.shift=slot.id) invited
    ),'[]'::json) AS invited FROM (${shiftQuery}) slot
    ), shifts_by_event AS (
      SELECT event,json_agg(planned ORDER BY starts) AS shifts FROM planned GROUP BY event
    )
    SELECT e.*,d.origin AS desk_origin,d.project AS desk_project,coalesce(s.shifts,'[]'::json) AS shifts
    FROM events e LEFT JOIN event_desk_projects d ON d.event=e.id
    LEFT JOIN shifts_by_event s ON s.event=e.id ORDER BY e.id DESC`, [now, timezone]);
}
