import { createHmac } from 'node:crypto';
import { password as bunPassword } from 'bun';
import { APIError } from 'better-auth/api';
import { getSessionCookie } from 'better-auth/cookies';
import type { Pool, PoolClient } from 'pg';
import { createAuth, createPerson, createTransactionAuth, crewCookiePrefix, replacePassword, verifyCredential, type Person } from './auth';
import { first, writeTransaction, type Query } from './db';
import { demoEmail, demoIdentity, demoStartPath } from './demo-preview';
import { field, formSessionContext, requireFormSession } from './forms';
import { InputError, PasswordChangeInputError, normalizeEmail, requireInput, verifyPasswordLength } from './inputs';
import { clientAddress, type webConfig } from './web-config';

function createLimit() {
  const attempts = new Map<string, { count: number; until: number }>();
  function check(ip: string, email: string) {
    const now = Date.now();
    for (const [key, entry] of attempts) {
      if (entry.until <= now) attempts.delete(key);
    }
    const keys = [`ip:${ip}`, `account:${email}`];
    requireInput(attempts.size < 4096, 'Bitte versuche es später erneut.');
    for (const [index, key] of keys.entries()) {
      requireInput((attempts.get(key)?.count ?? 0) < (index === 0 ? 50 : 8), 'Zu viele Versuche. Bitte versuche es später erneut.');
    }
    return keys;
  }
  function record(ip: string, email: string) {
    const keys = check(ip, email);
    const now = Date.now();
    for (const key of keys) {
      const entry = attempts.get(key) ?? { until: now + 900_000, count: 0 };
      entry.count += 1;
      attempts.set(key, entry);
    }
    return () => attempts.delete(keys[1]);
  }
  return { check, record };
}

export async function sessionOwner(db: Query, sessionId?: string) {
  if (!sessionId) return undefined;
  return first<Person>(db, `SELECT p.* FROM auth_sessions s JOIN people p ON p.auth_id=s."userId"
    WHERE s.id=$1 AND s."expiresAt">statement_timestamp() AND p.access_suspended=0`, [sessionId]);
}

const loginError = 'E-Mail-Adresse oder Passwort stimmt nicht.';
const registerError = 'Registrierung nicht möglich. Wenn du bereits ein Konto hast, melde dich an.';

function loginDestination(person: Person, shift?: number) {
  if (person.role === 'admin') return '/dispo';
  return person.status === 'active' && shift ? `/schichten/${shift}` : '/';
}

function authenticationHeaders(request: Request) {
  const headers = new Headers();
  for (const name of ['cookie', 'origin']) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

export function createAccountActions(pool: Pool, authPool: Pool, { origin, trustedProxy, demo }: ReturnType<typeof webConfig>) {
  const secret = process.env.CREW_AUTH_SECRET ?? '';
  const auth = createAuth(authPool, origin, secret);
  const loginLimit = createLimit();
  const passwordLimit = createLimit();
  const currentSession = async (request: Request) => {
    if (!request.headers.get('cookie')) return undefined;
    return (await auth.api.getSession({ headers: authenticationHeaders(request) }))?.session.id;
  };

  function staleSessionProof(request: Request) {
    const cookie = getSessionCookie(request, { cookiePrefix: crewCookiePrefix });
    return cookie ? createHmac('sha256', secret).update('crew:stale-session:').update(cookie).digest('base64url') : undefined;
  }

  async function signIn(db: PoolClient, request: Request, email: string, password: string, prior: string | undefined, form: FormData, shift?: number, previewIp?: string) {
    const proof = !prior && staleSessionProof(request);
    if (prior || proof) {
      requireInput(prior ? await sessionOwner(db, prior) : form.get('staleSession') === proof,
        'Die bisherige Sitzung wurde inzwischen beendet. Öffne Crew erneut.');
    }
    if (previewIp !== undefined) requireInput(demo && await demoIdentity(db, secret, origin, demo.generation, true),
      'Die Vorschau ist nicht verfügbar.');
    const clearPreviewLimit = previewIp === undefined ? undefined : loginLimit.record(previewIp, email);
    const person = await first<Person & { auth_email: string }>(db, `SELECT p.*,u.email AS auth_email
      FROM people p JOIN auth_users u ON u.id=p.auth_id WHERE p.email=$1`, [email]);
    try {
      if (person?.access_suspended) {
        const credential = await first<{ password: string }>(db, `SELECT password FROM auth_accounts WHERE "userId"=$1 AND "providerId"='credential'`, [person.auth_id]);
        if (credential?.password) await verifyCredential(password, credential.password);
        throw new InputError(loginError);
      }
      // Crew owns the contact address. Better Auth signs in a stable internal address so its validation cannot reject existing Crew contacts.
      const authenticationEmail = person?.auth_email ?? '00000000-0000-0000-0000-000000000000@crew.invalid';
      const result = await createTransactionAuth(db, origin, secret).api.signInEmail({ body: { email: authenticationEmail, password },
        headers: authenticationHeaders(request), returnHeaders: true });
      requireInput(person, loginError);
      await db.query('DELETE FROM auth_sessions WHERE "expiresAt"<=now() OR id=$1', [prior ?? null]);
      clearPreviewLimit?.();
      return { destination: loginDestination(person, shift), cookies: result.headers.getSetCookie() };
    } catch (error) {
      if (error instanceof APIError && [400, 401, 403].includes(error.statusCode)) throw new InputError(loginError);
      throw error;
    }
  }

  async function submit(request: Request, path: string, form: FormData, prior: string | undefined, peer?: string, shift?: number) {
    if (path === '/abmelden') return signOut(request, form, prior);
    if (path === '/konto/passwort') {
      requireInput(prior, 'Bitte melde dich an.');
      await changePassword(pool, prior, form, clientAddress(request.headers, peer, trustedProxy), passwordLimit, loginLimit);
      return { destination: '/anmelden', cookies: [] };
    }
    const preview = path === demoStartPath && demo;
    if (path === demoStartPath) requireInput(preview, 'Die Vorschau ist nicht verfügbar.');
    const email = preview ? demoEmail : normalizeEmail(field(form, 'email', 254));
    const password = preview ? preview.password : form.get('password');
    requireInput(typeof password === 'string' && password.length <= 128, 'Anmeldedaten prüfen.');
    const ip = clientAddress(request.headers, peer, trustedProxy);
    if (preview) return writeTransaction(pool, db => signIn(db, request, email, password, prior, form, shift, ip));
    const clear = loginLimit.record(ip, email);
    if (path === '/registrieren') {
      verifyPasswordLength(password);
      const name = field(form, 'name', 100);
      const availability = field(form, 'availability', 1000, false);
      const hash = await bunPassword.hash(password);
      await writeTransaction(pool, async db => {
        requireInput(!await first(db, 'SELECT 1 FROM people WHERE email=$1', [email]), registerError);
        await createPerson(db, email, name, hash, 'staff', availability);
      });
    }
    try {
      const result = await writeTransaction(pool, db => signIn(db, request, email, password, prior, form,
        path === '/anmelden' ? shift : undefined));
      clear();
      return result;
    } catch (error) {
      if (path !== '/registrieren') throw error;
      console.error('Crew-Erstanmeldung fehlgeschlagen.', error instanceof Error ? error.name : typeof error);
      return { applicationSaved: true as const };
    }
  }

  async function signOut(request: Request, form: FormData, sessionId?: string) {
    return writeTransaction(pool, async db => {
      if (!sessionId || !await sessionOwner(db, sessionId)) return { destination: '/anmelden', cookies: [] };
      requireFormSession(form, formSessionContext(sessionId),
        'Dieses Menü gehört zu einer früheren Sitzung. Öffne die aktuelle Übersicht, um dich abzumelden.');
      const result = await auth.api.signOut({ headers: authenticationHeaders(request), returnHeaders: true });
      await db.query('DELETE FROM auth_sessions WHERE id=$1', [sessionId]);
      return { destination: '/', cookies: result.headers.getSetCookie() };
    });
  }

  return { currentSession, staleSessionProof, submit };
}

async function changePassword(pool: Pool, session: string, form: FormData, ip: string,
  passwordLimit: ReturnType<typeof createLimit>, loginLimit: ReturnType<typeof createLimit>) {
  const clear = await writeTransaction(pool, async db => {
    const current = await sessionOwner(db, session);
    requireInput(current, 'Bitte melde dich an.');
    requireFormSession(form, formSessionContext(session), 'Das Formular gehört zu einer früheren Sitzung. Gib das Passwort im aktuellen Formular ein.');
    const previous = form.get('current');
    const next = form.get('next');
    if (typeof previous !== 'string' || !previous || previous.length > 128) {
      throw new PasswordChangeInputError('current', 'Gib das bisherige Passwort ein.');
    }
    if (typeof next !== 'string') throw new PasswordChangeInputError('next', 'Gib ein neues Passwort ein.');
    try {
      verifyPasswordLength(next);
    } catch (error) {
      if (error instanceof InputError) throw new PasswordChangeInputError('next', error.message);
      throw error;
    }
    if (next !== form.get('confirmation')) throw new PasswordChangeInputError('confirmation', 'Die neuen Passwörter stimmen nicht überein.');
    const resetLimit = passwordLimit.record(ip, current.auth_id);
    const credential = await first<{ password: string }>(db, `SELECT password FROM auth_accounts
      WHERE "userId"=$1 AND "providerId"='credential'`, [current.auth_id]);
    if (!credential?.password || !await verifyCredential(previous, credential.password)) {
      throw new PasswordChangeInputError('current', 'Das bisherige Passwort stimmt nicht.');
    }
    if (next === previous) throw new PasswordChangeInputError('next', 'Das neue Passwort muss sich vom bisherigen unterscheiden.');
    loginLimit.check(ip, current.email);
    await replacePassword(db, current.auth_id, next);
    // Recheck before commit in case a sign-in used the remaining capacity while the password was being written.
    loginLimit.check(ip, current.email);
    return resetLimit;
  });
  clear();
}
