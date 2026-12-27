import type { Person } from './auth';
import { readDatabaseTime, type Query } from './db';
import { personalHistoryMarker, readPersonalHistoryMarker } from './staff-history-cursor';
import { historyPageSize, personalHistoryForSession } from './staff-shifts';
import { personalHistoryPath, personalHistoryView } from '../views/staff-responses';

type Respond = (body: string | null, status: number, headers?: Record<string, string>) => Response;

export async function servePersonalHistory(db: Query, user: Person | undefined,
  timezone: string, context: string, secret: string, session: string | undefined, query: URLSearchParams, respond: Respond) {
  if (user?.role !== 'staff' || user.status !== 'active' || !session) return;
  const now = await readDatabaseTime(db);
  const markers = query.getAll('weiter');
  const cursor = markers.length === 1 ? readPersonalHistoryMarker(markers[0],now,context,secret) : undefined;
  if (markers.length && !cursor) return respond(null,303,{ Location:personalHistoryPath+'?neu=1' });
  const asOf = cursor?.asOf ?? now;
  const shifts = await personalHistoryForSession(db,user.id,session,asOf,cursor);
  if (!shifts) return;
  const shown = shifts.slice(0,historyPageSize);
  const last = shown.at(-1);
  const next = last && shifts.length>historyPageSize
    ? personalHistoryMarker({asOf,starts:last.cursor_start,id:last.id},context,secret) : undefined;
  return respond(personalHistoryView(user,timezone,context,shown,{
    next, continued:Boolean(cursor), restarted:query.get('neu') === '1',
  }),200);
}
