import type { Pool } from 'pg';
import { adminShiftPage } from '../views/admin';
import { cancelledShiftView } from '../views/cancelled-shift';
import { personalCancellationPage } from '../views/cancel-personal-shift';
import { shiftView } from '../views/staff';
import { readOfferFilters } from '../views/offer-filters';
import { page } from '../views/ui';
import type { Person } from './auth';
import { recordId } from './forms';
import { serveCalendar } from './shift-calendar';
import { personalCancellationShift } from './staff-shifts';

type Respond = (body: string | null, status: number, headers?: Record<string, string>) => Response;

export async function serveShift(db: Pool, path: string, user: Person | undefined, timezone: string,
  context: string, respond: Respond, query: URLSearchParams, session?: string, demo = false) {
  const detail = /^\/dispo\/schichten\/([^/]+)(\/ruecknahme)?$/.exec(path);
  const history = /^\/dispo\/verlauf\/([^/]+)$/.exec(path);
  if (detail || history) {
    if (user?.role !== 'admin') return;
    const event = recordId(history?.[1]);
    const shift = recordId(detail?.[1] ?? query.get('schicht'));
    if ((detail ? shift : event) && (!history || !query.has('schicht') || shift)) {
      const body = await adminShiftPage(db, user, timezone, context,
        { event, shift, history: Boolean(history), cancellation: Boolean(detail?.[2]) });
      if (body) return respond(body, 200);
    }
    return respond(page({ user, formContext: context, title: 'Schicht nicht verfügbar', children: unavailable }), 404);
  }
  const personal = /^\/schichten\/(\d+)(\/absage|\/kalender\.ics)?$/.exec(path);
  const shift = recordId(personal?.[1]);
  if (!shift) return;
  if (personal?.[2] === '/kalender.ics') {
    if (session && user?.role === 'staff' && user.status === 'active') return serveCalendar(db, shift, user.id, session, respond);
    return;
  }
  if (personal?.[2]) {
    if (!session || user?.role !== 'staff' || user.status !== 'active') return;
    const target = await personalCancellationShift(db, shift, user.id, session);
    if (target) return respond(personalCancellationPage(user, target, target.revision, context, timezone), 200);
    return;
  }
  if (!user) return respond(null, 303, { Location: `/anmelden?schicht=${shift}` });
  if (user.role === 'staff' && user.status === 'active') {
    const body = await shiftView(db, user, shift, timezone, context, { demo, filters: readOfferFilters(query) })
      ?? await cancelledShiftView(db, user, shift, timezone, context, demo);
    if (body) return respond(body, 200);
  }
}

const unavailable = <div className="narrow"><h1>Schicht nicht verfügbar</h1>
  <p>Der Einsatz, die Schicht oder die gewählte Aktion ist nicht verfügbar.</p>
  <p><a href="/dispo#einsaetze">Zur Einsatzübersicht</a></p></div>;
