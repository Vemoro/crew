import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { shiftView } from '../views/staff';
import { Alert, page } from '../views/ui';
import { sessionOwner } from './accounts';
import type { Person } from './auth';
import { writeTransaction } from './db';
import { formSessionContext, replyFormRevision } from './forms';
import { InterestAnswerCountError, InterestAnswerError, requireInput } from './inputs';
import { changedInterest, respond as saveInterest } from './planning';
import { activeAdvertisedShift, publicAdvertisementPath } from './public-advertisements';

const unavailable = 'Die Anzeige oder die ausgeschriebene Schicht ist nicht verfügbar.';
const obsolete = 'Das Formular gehört zu einer anderen Sitzung oder Anzeigenfassung. Öffne den ursprünglichen Link erneut.';
type ResponseFactory = (body: string | null, status: number, headers?: Record<string, string>) => Response;

function proof(secret: string, context: string, reference: string) {
  return createHmac('sha256', secret).update(`crew-advertisement-application\0${context}\0${reference}`).digest('hex');
}

function matchesProof(saved: FormDataEntryValue | null, expected: string) {
  return typeof saved === 'string' && /^[a-f0-9]{64}$/.test(saved)
    && timingSafeEqual(Buffer.from(saved, 'hex'), Buffer.from(expected, 'hex'));
}

function applicationNotice(reference: string, message: string, user?: Person, context?: string) {
  return page({ user, formContext: context, title: 'Schichtbewerbung', registrationOpen: false, children: <section className="narrow">
    <h1>Schichtbewerbung</h1><Alert message={message} focus/><p><a href={publicAdvertisementPath(reference)}>Zur Anzeige</a></p>
  </section> });
}

export async function showAdvertisementApplication(pool: Pool, reference: string, user: Person | undefined, timezone: string,
  secret: string, context: string, send: ResponseFactory, failure?: { form: FormData; message: string; answerIndex?: number; invalidCount: boolean }) {
  const entry = await activeAdvertisedShift(pool, reference);
  if (!entry) return send(applicationNotice(reference, unavailable, user, context), 404);
  if (!user) return send(null, 303, { Location: '/anmelden' });
  if (user.role === 'staff' && user.status !== 'active') return send(null, 303, { Location: '/' });
  const application = { action: `${publicAdvertisementPath(reference)}/bewerben`, proof: proof(secret, context, reference) };
  const body = user.role === 'staff' && context && await shiftView(pool, user, entry.shift, timezone, context, { application, failure });
  return body ? send(body, failure ? 422 : 200) : send(applicationNotice(reference, unavailable, user, context), 404);
}

export async function submitAdvertisementApplication(pool: Pool, reference: string, form: FormData, session: string,
  timezone: string, secret: string, send: ResponseFactory) {
  const context = formSessionContext(session);
  requireInput(matchesProof(form.get('formContext'), proof(secret, context, reference)), obsolete);
  try {
    await writeTransaction(pool, async db => {
      const current = await sessionOwner(db, session);
      requireInput(current?.role === 'staff' && current.status === 'active', 'Die Dispo muss deine Bewerbung zuerst freigeben.');
      const entry = await activeAdvertisedShift(db, reference);
      requireInput(entry, unavailable);
      requireInput(form.get('shift') === String(entry.shift), obsolete);
      const revision = replyFormRevision(form);
      requireInput(revision !== undefined, changedInterest);
      const answers = form.getAll('answer').map(value => typeof value === 'string' ? value.trim() : '');
      await saveInterest(db, entry.shift, current.id, revision, answers, timezone, form.get('invitation'), reference);
    });
    return send(null, 303, { Location: '/#bewerbungen' });
  } catch (error) {
    if (!(error instanceof InterestAnswerError || error instanceof InterestAnswerCountError)) throw error;
    return showAdvertisementApplication(pool, reference, await sessionOwner(pool, session), timezone, secret, context, send,
      { form, message: error.message, answerIndex: error instanceof InterestAnswerError ? error.index : undefined,
        invalidCount: error instanceof InterestAnswerCountError });
  }
}
