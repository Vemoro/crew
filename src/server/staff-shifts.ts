import { first, rows, type Query } from './db';
import { shiftEventTitle, shiftsFrom, type PortalShift, type Shift } from './planning';

const replies = `r.status AS reply_status,r.revision AS reply_revision,r.released_by_dispo,
  r.shift IS NULL AND i.declined_at IS NOT NULL AS declined`;
// Keep these lookups tied to the selected shift so PostgreSQL cannot hash the person's entire history.
const ownReplies = (includeAnswers = false) => `LEFT JOIN LATERAL (
    SELECT shift,status,revision,released_by_dispo${includeAnswers ? ',answers' : ''} FROM responses WHERE shift=s.id AND person=$1 OFFSET 0
  ) r ON true LEFT JOIN LATERAL (
    SELECT shift,declined_at FROM invitations WHERE shift=s.id AND person=$1 OFFSET 0
  ) i ON true`;
const closedInvitation = `r.shift IS NULL AND i.shift IS NOT NULL AND (s.cancelled_at IS NOT NULL OR i.declined_at IS NOT NULL)`;

export function portalShifts(db: Query, person: number, now: string) {
  return rows<PortalShift>(db, `WITH active_shifts AS MATERIALIZED (
    SELECT * FROM shifts WHERE ends::timestamptz>$2::timestamptz
  ), selected_shifts AS MATERIALIZED (
    SELECT s.*,${replies},phase.starts_in_future,true AS ends_in_future,membership.offered,
      membership.closed_invitation,
      s.visibility='pool' OR (s.visibility='invite' AND i.shift IS NOT NULL AND i.declined_at IS NULL) AS assignment_detail_visible
    FROM active_shifts s ${ownReplies()}
    CROSS JOIN LATERAL (SELECT s.starts::timestamptz>$2::timestamptz AS starts_in_future) phase
    CROSS JOIN LATERAL (SELECT
      phase.starts_in_future AND s.cancelled_at IS NULL AND (s.visibility='pool' OR
        (s.visibility='invite' AND i.shift IS NOT NULL AND i.declined_at IS NULL)) AS offered,
      ${closedInvitation} AS closed_invitation) membership
    WHERE r.shift IS NOT NULL OR membership.offered OR membership.closed_invitation
  ) SELECT * FROM (${shiftsFrom('selected_shifts')}) portal ORDER BY starts::timestamptz,id`, [person,now]);
}

export function personalCancellationShift(db: Query, shift: number, person: number, session: string) {
  return first<Pick<Shift, 'id' | 'event_title' | 'title' | 'starts' | 'ends'> & { revision: number }>(db, `SELECT
    s.id,s.title,s.starts,s.ends,${shiftEventTitle},r.revision
    FROM auth_sessions a JOIN people p ON p.auth_id=a."userId"
    JOIN responses r ON r.person=p.id JOIN shifts s ON s.id=r.shift JOIN events e ON e.id=s.event
    WHERE a.id=$3 AND a."expiresAt">statement_timestamp()
      AND p.id=$2 AND p.role='staff' AND p.status='active' AND p.access_suspended=0
      AND s.id=$1 AND s.cancelled_at IS NULL AND s.starts::timestamptz>statement_timestamp()
      AND r.status='assigned' AND r.released_by_dispo=0`, [shift,person,session]);
}

const historicalReplies = (person: string) => `SELECT r.shift FROM responses r JOIN shifts s ON s.id=r.shift
  WHERE r.person=${person} AND s.ends::timestamptz<=$2::timestamptz`;
const historicalInvitations = (person: string) => `SELECT i.shift FROM invitations i JOIN shifts s ON s.id=i.shift
  WHERE i.person=${person} AND s.ends::timestamptz<=$2::timestamptz AND (s.cancelled_at IS NOT NULL OR i.declined_at IS NOT NULL)`;

export async function hasPortalHistory(db: Query, person: number, now: string) {
  return Boolean(await first(db, `SELECT 1 FROM (${historicalReplies('$1')} UNION ALL ${historicalInvitations('$1')}) own LIMIT 1`, [person,now]));
}

export type HistoryPosition = { starts: string; id: number };
export type HistoricalPortalShift = PortalShift & { cursor_start: string; reply_answers: string | null };

export const historyPageSize = 20;

export async function personalHistoryForSession(db: Query, person: number, session: string, asOf: string, after?: HistoryPosition) {
  const page = await first<{ allowed: boolean; entries: HistoricalPortalShift[] }>(db, `WITH viewer AS MATERIALIZED (
    SELECT p.id FROM auth_sessions a JOIN people p ON p.auth_id=a."userId"
      WHERE a.id=$6 AND p.id=$1 AND a."expiresAt">statement_timestamp()
        AND p.role='staff' AND p.status='active' AND p.access_suspended=0),
    history_page AS MATERIALIZED (
      SELECT s.* FROM (${historicalReplies('(SELECT id FROM viewer)')}
        UNION ${historicalInvitations('(SELECT id FROM viewer)')}) own JOIN shifts s ON s.id=own.shift
      WHERE ($3::timestamptz IS NULL OR s.starts::timestamptz<$3 OR (s.starts::timestamptz=$3 AND s.id>$4))
      ORDER BY s.starts::timestamptz DESC,s.id LIMIT $5
  ), selected_shifts AS MATERIALIZED (
    SELECT s.*,${replies},r.answers AS reply_answers,false AS starts_in_future,false AS ends_in_future,false AS offered,
      ${closedInvitation} AS closed_invitation,false AS assignment_detail_visible,
      to_char(s.starts::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_start
    FROM history_page s ${ownReplies(true)}
  ) SELECT EXISTS (SELECT 1 FROM viewer) AS allowed,
    coalesce(json_agg(history ORDER BY starts::timestamptz DESC,id),'[]'::json) AS entries
    FROM (${shiftsFrom('selected_shifts')}) history`, [person,asOf,after?.starts ?? null,after?.id ?? null,historyPageSize+1,session]);
  return page?.allowed ? page.entries : undefined;
}
