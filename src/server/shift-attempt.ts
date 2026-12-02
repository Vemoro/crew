import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

function signature(secret: string, request: string, event: number, creator: string) {
  return createHmac('sha256', secret).update(`crew:shift:${request}:${event}:${creator}`).digest();
}

export function newShiftAttempt(secret: string, event: number, creator: string) {
  const request = randomUUID();
  return `${request}.${signature(secret, request, event, creator).toString('hex')}`;
}

export function shiftAttempt(value: FormDataEntryValue | null | undefined, secret: string, event: number, creator: string) {
  if (typeof value !== 'string') return undefined;
  const match = /^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.([a-f0-9]{64})$/.exec(value);
  if (!match) return undefined;
  const [, request, proof] = match;
  return timingSafeEqual(signature(secret, request, event, creator), Buffer.from(proof, 'hex')) ? request : undefined;
}
