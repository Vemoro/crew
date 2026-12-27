import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

function signature(secret: string, request: string, event: number, creator: string, template = '') {
  return createHmac('sha256', secret).update(`crew:shift:${request}:${event}:${creator}${template}`).digest();
}

export function newShiftAttempt(secret: string, event: number, creator: string, template?: { id: number; placement_revision: number } | null) {
  const request = randomUUID();
  const source = template ? `.${template.id}.${template.placement_revision}` : '.v2';
  return `${request}.${signature(secret, request, event, creator, source).toString('hex')}${source}`;
}

export function shiftAttempt(value: FormDataEntryValue | null | undefined, secret: string, event: number, creator: string) {
  if (typeof value !== 'string') return undefined;
  const match = /^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.([a-f0-9]{64})(\.v2|\.([1-9]\d{0,9})\.([1-9]\d{0,9}))?$/.exec(value);
  if (!match) return undefined;
  const [, request, proof, source, id, revision] = match;
  if (!timingSafeEqual(signature(secret, request, event, creator, source), Buffer.from(proof, 'hex'))) return;
  return { request, current: source !== undefined,
    template: id && revision ? { id: Number(id), revision: Number(revision) } : undefined };
}
