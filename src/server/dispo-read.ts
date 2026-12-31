import type { ActualShiftTime } from './actual-shift-time';
import { rows, type Query } from './db';
import { assignmentOverlapWindow, shiftsFrom, type CrewEvent, type OverviewShift, type Reply, type Shift } from './planning';

export type NamedReply = Reply & ActualShiftTime & {
  name: string; email: string; availability: string; access_suspended: number; conflicting_shift: number | null; unavailable_days: string[];
};
type InvitedPerson = { id: number; name: string; email: string; access_suspended: number; invitation: string; declined: boolean };
export type PlacementDecision = { id: number; person: number; decision: 'assigned' | 'released'; name: string; occurred_at: string };
export type PlanningShift = OverviewShift & {
  replies: NamedReply[]; invited: InvitedPerson[]; decisions: PlacementDecision[]; predecessor: number | null; successor: number | null;
  has_advertisement: boolean;
};
type PlanningEvent = CrewEvent & { desk_origin?: string; desk_project?: string; has_history: boolean; has_shifts: boolean; shifts: PlanningShift[] };
type Scope = { event?: number; shift?: number; history?: boolean };

export function planningEvents(db: Query, now: string, timezone: string, { event, shift, history = false }: Scope = {}) {
  return rows<PlanningEvent>(db, `WITH selected_shifts AS MATERIALIZED (
    SELECT s.* FROM shifts s WHERE ($2::integer IS NULL OR s.event=$2)
      AND ($3::integer IS NULL OR s.id=$3)
      AND CASE WHEN $4::boolean THEN s.cancelled_at IS NOT NULL OR s.ends::timestamptz<=$1::timestamptz
        ELSE $3 IS NOT NULL OR (s.cancelled_at IS NULL AND s.ends::timestamptz>$1::timestamptz) END
    ), overlap_windows AS MATERIALIZED (
      SELECT id,starts,ends,cancelled_at FROM shifts WHERE cancelled_at IS NULL AND ends::timestamptz>$1::timestamptz
    ), planned AS (
    SELECT slot.*,next.id AS successor,slot.starts::timestamptz>$1::timestamptz AS starts_in_future,
      EXISTS (SELECT 1 FROM advertisement_drafts WHERE shift=slot.id) AS has_advertisement,
      slot.ends::timestamptz>$1::timestamptz AS ends_in_future,coalesce((
    SELECT json_agg(reply ORDER BY CASE reply.status WHEN 'assigned' THEN 0 WHEN 'interested' THEN 1 ELSE 2 END,reply.name)
    FROM (SELECT r.*,p.name,p.email,p.availability,p.access_suspended,
      a.started AS actual_started,a.ended AS actual_ended,coalesce(a.revision,1) AS actual_revision,
      CASE WHEN r.status='interested' AND slot.cancelled_at IS NULL AND slot.starts::timestamptz>$1::timestamptz THEN
        (SELECT planned.id FROM overlap_windows planned WHERE CASE WHEN
          planned.id<>slot.id AND ${assignmentOverlapWindow('slot.ends','slot.starts')}
          THEN (SELECT booked.status FROM responses booked WHERE booked.shift=planned.id AND booked.person=r.person)='assigned'
          ELSE false END ORDER BY planned.starts,planned.id LIMIT 1)
      END AS conflicting_shift,
      CASE WHEN slot.cancelled_at IS NULL AND slot.visibility IN ('pool','invite')
        AND slot.starts::timestamptz>$1::timestamptz AND r.status IN ('interested','assigned') THEN ARRAY(
        SELECT to_char(u.day,'YYYY-MM-DD') FROM unavailable_days u WHERE u.person=r.person
          AND u.day BETWEEN (slot.starts::timestamptz AT TIME ZONE $5::text)::date
            AND ((slot.ends::timestamptz - interval '1 microsecond') AT TIME ZONE $5::text)::date
        ORDER BY u.day
      ) ELSE ARRAY[]::text[] END AS unavailable_days
      FROM responses r JOIN people p ON p.id=r.person
      LEFT JOIN actual_shift_times a ON a.shift=r.shift AND a.person=r.person WHERE r.shift=slot.id) reply
    ),'[]'::json) AS replies,coalesce((
    SELECT json_agg(invited ORDER BY invited.name,invited.id)
    FROM (SELECT p.id,p.name,p.email,p.access_suspended,i.attempt AS invitation,i.declined_at IS NOT NULL AS declined
      FROM invitations i JOIN people p ON p.id=i.person WHERE i.shift=slot.id) invited
    ),'[]'::json) AS invited,coalesce((
      SELECT json_agg(entry ORDER BY entry.id)
      FROM (SELECT d.id,d.person,d.decision,d.occurred_at,p.name FROM placement_decisions d
        JOIN people p ON p.id=d.person WHERE d.shift=slot.id) entry
    ),'[]'::json) AS decisions FROM (${shiftsFrom('selected_shifts')}) slot LEFT JOIN shifts next ON next.predecessor=slot.id
    ), shifts_by_event AS (
      SELECT event,json_agg(planned ORDER BY starts::timestamptz,id) AS shifts FROM planned GROUP BY event
    ), shift_metadata AS (
      SELECT event,bool_or(cancelled_at IS NOT NULL OR ends::timestamptz<=$1::timestamptz) AS has_history
      FROM shifts WHERE ($2 IS NULL OR event=$2) AND ($3 IS NULL OR event IN (SELECT event FROM shifts_by_event)) GROUP BY event
    )
    SELECT e.*,d.origin AS desk_origin,d.project AS desk_project,coalesce(s.shifts,'[]'::json) AS shifts,
      coalesce(meta.has_history,false) AS has_history,meta.event IS NOT NULL AS has_shifts
    FROM events e LEFT JOIN event_desk_projects d ON d.event=e.id
    LEFT JOIN shifts_by_event s ON s.event=e.id LEFT JOIN shift_metadata meta ON meta.event=e.id
    WHERE ($2 IS NULL OR e.id=$2) AND ($3 IS NULL OR s.event IS NOT NULL) ORDER BY e.id DESC`,
    [now,event ?? null,shift ?? null,history,timezone]);
}

export type TemplateShift = Pick<Shift,
  'id' | 'event' | 'title' | 'starts' | 'ends' | 'visibility' | 'cancelled_at' | 'slots' | 'cents' | 'requirements' | 'questions' | 'placement_revision'>;

export function planningTemplates(db: Query, filters?: URLSearchParams) {
  const match = /^(?:[1-9]\d*:)?([1-9]\d*)$/.exec(filters?.get('herkunftsschicht') ?? filters?.get('schichtvorlage') ?? '');
  const candidate = match ? Number(match[1]) : 0;
  const selected = candidate <= 2147483647 ? candidate : 0;
  const choices = filters?.get('vorlageWaehlen') === '1';
  if (!choices && !selected) return [];
  return rows<TemplateShift>(db, `SELECT id,event,title,starts,ends,visibility,cancelled_at,slots,cents,placement_revision,
    CASE WHEN id=$1 THEN requirements ELSE '[]' END AS requirements,
    CASE WHEN id=$1 THEN questions ELSE '[]' END AS questions
    FROM shifts WHERE ($2::boolean OR id=$1) ORDER BY starts,id`, [selected,choices]);
}
