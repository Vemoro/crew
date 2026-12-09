import { publicAdvertisementView } from '../views/public-advertisement';
import { advertisementApprovals } from './advertisement-approvals';
import { advertisementDraft } from './advertisement-drafts';
import type { Query } from './db';
import { id } from './forms';
import { requireInput } from './inputs';
import { publicAdvertisementReference, publishPublicAdvertisement, readPublicAdvertisement, withdrawPublicAdvertisement } from './public-advertisements';

export async function submitPublicAdvertisement(db: Query, shift: number, timezone: string, form: FormData) {
  const action = form.get('advertisementAction');
  if (action === 'withdraw-public-link') {
    await withdrawPublicAdvertisement(db, shift, id(form, 'entry'));
    return true;
  }
  if (action === 'publish-public-link') {
    const entry = await advertisementDraft(db, shift);
    requireInput(entry?.eligible, 'Diese Schicht ist derzeit für eine Anzeige ungeeignet.');
    const history = await advertisementApprovals(db, shift, entry, timezone);
    const approval = history.find(candidate => candidate.attempt === form.get('approval'));
    const active = form.get('previousLinkActive');
    requireInput(active === 'true' || active === 'false', 'Öffne die Rückfrage erneut an der aktuellen Anzeigenfassung.');
    const previous = { id: form.get('previousLink') === '0' ? 0 : id(form, 'previousLink'), active: active === 'true' };
    await publishPublicAdvertisement(db, shift, approval, previous);
    return true;
  }
  return false;
}

export async function servePublicAdvertisement(db: Query, method: string, path: string,
  respond: (body: string | null, status: number, headers: Record<string, string>) => Response) {
  const headers = { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
  if (method !== 'GET' && method !== 'HEAD') return respond(null, 405, { ...headers, Allow: 'GET, HEAD' });
  const reference = publicAdvertisementReference(path);
  const entry = reference ? await readPublicAdvertisement(db, reference) : undefined;
  const status = entry?.snapshot ? 200 : entry ? 410 : 404;
  return respond(method === 'HEAD' ? null : publicAdvertisementView(entry), status, headers);
}
