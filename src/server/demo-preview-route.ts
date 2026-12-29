import type { Pool } from 'pg';
import { demoAllows, demoCheckPath, demoIdentity, demoProxyHeader } from './demo-preview';
import { canonicalAddress, type webConfig } from './web-config';
import { InputError } from './inputs';
import { demoEntryView } from '../views/demo-entry';

type Respond = (body: string | null, status: number, headers?: Record<string, string>) => Response;

export async function serveDemoAccess(pool: Pool, config: ReturnType<typeof webConfig>, secret: string, respond: Respond,
  request: Request, path: string, peer?: string) {
  const { demo, origin, trustedProxy } = config;
  if (!demo && !request.headers.has(demoProxyHeader)) return;
  if (!demo || canonicalAddress(peer) !== trustedProxy) return respond(null, 404);
  if (path === demoCheckPath && request.method === 'GET') {
    const bound = await demoIdentity(pool, secret, origin, demo.generation);
    return bound ? respond(null, 204, { 'X-Crew-Demo-Generation': demo.generation }) : respond(null, 503);
  }
  if (!demoAllows(request.method, path)) return respond(null, 404);
}

export function demoFailure(respond: Respond, error: unknown, shift?: number, staleSession?: string) {
  const message = error instanceof InputError ? error.message : 'Die Vorschau ist gerade nicht verfügbar.';
  return respond(demoEntryView(shift, staleSession, message), error instanceof InputError ? 422 : 503);
}
