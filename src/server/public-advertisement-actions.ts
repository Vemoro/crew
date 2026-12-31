import { publicAdvertisementView } from '../views/public-advertisement';
import { advertisementState } from './advertisement-approvals';
import type { Query } from './db';
import { id } from './forms';
import { requireInput } from './inputs';
import { publicAdvertisementPath, publicAdvertisementReference, publishPublicAdvertisement, readPublicAdvertisement, withdrawPublicAdvertisement } from './public-advertisements';

export async function submitPublicAdvertisement(db: Query, shift: number, timezone: string, form: FormData) {
  const action = form.get('advertisementAction');
  if (action === 'withdraw-public-link') {
    await withdrawPublicAdvertisement(db, shift, id(form, 'entry'));
    return true;
  }
  if (action === 'publish-public-link') {
    await db.query('SELECT id FROM shifts WHERE id=$1 FOR UPDATE', [shift]);
    const state = await advertisementState(db, shift, timezone);
    requireInput(state?.entry.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
    const approval = state.history.find(candidate => candidate.attempt === form.get('approval'));
    const active = form.get('previousLinkActive');
    requireInput(active === 'true' || active === 'false', 'Öffne die Rückfrage erneut an der aktuellen Anzeigenfassung.');
    const previous = { id: form.get('previousLink') === '0' ? 0 : id(form, 'previousLink'), active: active === 'true' };
    await publishPublicAdvertisement(db, shift, approval, previous);
    return true;
  }
  return false;
}

export function advertisementApplicationReference(path: string) {
  return path.endsWith('/bewerben') ? publicAdvertisementReference(path.slice(0, -'/bewerben'.length)) : undefined;
}

export async function servePublicAdvertisement(db: Query, method: string, path: string,
  respond: (body: string | null, status: number, headers: Record<string, string>) => Response, registrationOpen?: boolean) {
  const headers = { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
  if (method !== 'GET' && method !== 'HEAD') return respond(null, 405, { ...headers, Allow: 'GET, HEAD' });
  const reference = publicAdvertisementReference(path);
  const entry = reference ? await readPublicAdvertisement(db, reference) : undefined;
  const status = entry?.snapshot ? 200 : entry ? 410 : 404;
  return respond(method === 'HEAD' ? null : publicAdvertisementView(entry, reference && registrationOpen !== undefined
    ? { action: `${publicAdvertisementPath(reference)}/bewerben`, registrationOpen } : undefined), status, headers);
}
