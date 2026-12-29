import { createHmac } from 'node:crypto';
import { first, type Query } from './db';
import { verifyPasswordLength } from './inputs';

export const demoDatabase = 'crew_demo_preview';
export const demoEmail = 'mira@example.test';
export const demoStartPath = '/demo/start';
export const demoCheckPath = '/demo/check';
export const demoProxyHeader = 'x-crew-demo-preview';

export function demoConfig(env: NodeJS.ProcessEnv, origin: string, trustedProxy: string, registration: string, desk: boolean) {
  if (!env.CREW_DEMO_PREVIEW) return;
  const password = env.CREW_DEMO_PREVIEW_PASSWORD;
  const generation = env.CREW_DEMO_GENERATION ?? '';
  if (env.CREW_DEMO_PREVIEW !== 'enabled' || !origin.startsWith('https:') || !trustedProxy || registration !== 'paused'
    || desk || !password || !/^[a-f0-9]{32}$/.test(generation) || (env.CREW_AUTH_SECRET?.length ?? 0) < 32) {
    throw new Error('Die Crew-Vorschau benötigt HTTPS, einen festen Proxy und einen getrennten Demo-Bestand.');
  }
  verifyPasswordLength(password);
  return { password, generation };
}

export function previewBinding(secret: string, origin: string, generation: string, authId: string) {
  return createHmac('sha256', secret).update(JSON.stringify([demoDatabase, origin, generation, authId])).digest('hex');
}

export async function setupPreviewBinding(db: Query, secret: string, origin: string, generation: string, authId: string) {
  await db.query('CREATE TABLE crew_demo_preview_binding (auth_id uuid PRIMARY KEY REFERENCES people(auth_id) ON DELETE CASCADE, proof text NOT NULL)');
  await db.query('INSERT INTO crew_demo_preview_binding (auth_id, proof) VALUES ($1,$2)', [authId, previewBinding(secret, origin, generation, authId)]);
}

export async function demoIdentity(db: Query, secret: string, origin: string, generation: string, lock = false) {
  const identity = await first<{ valid: boolean }>(db, `SELECT current_database()=$1
    AND to_regclass('public.crew_demo_preview_binding') IS NOT NULL AS valid`, [demoDatabase]);
  if (!identity?.valid) return;
  const account = await first<{ auth_id: string; proof: string }>(db, `SELECT p.auth_id,b.proof
    FROM crew_demo_preview_binding b JOIN people p ON p.auth_id=b.auth_id
    WHERE p.email=$1 AND p.role='staff' AND p.status='active' AND p.access_suspended=0
    AND NOT EXISTS (SELECT 1 FROM people WHERE id<>p.id)${lock ? ' FOR SHARE OF p,b' : ''}`, [demoEmail]);
  if (account && account.proof === previewBinding(secret, origin, generation, account.auth_id)) return account.auth_id;
}

export function demoAllows(method: string, path: string) {
  if (method === 'POST') return path === demoStartPath || path === '/abmelden';
  return (method === 'GET' || method === 'HEAD') && (path === '/' || path === '/anmelden' || /^\/schichten\/[1-9]\d{0,9}$/.test(path));
}
