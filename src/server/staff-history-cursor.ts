import { createHmac, timingSafeEqual } from 'node:crypto';
import type { HistoryPosition } from './staff-shifts';

type HistoryCursor = HistoryPosition & { asOf: string };
const lifetime = 30 * 60 * 1_000_000;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

function signature(payload: string, context: string, secret: string) {
  return createHmac('sha256', secret).update('crew:personal-history\0').update(context).update('\0').update(payload).digest('base64url');
}

export function personalHistoryMarker(cursor: HistoryCursor, context: string, secret: string) {
  const payload = Buffer.from(JSON.stringify(cursor)).toString('base64url');
  return payload + '.' + signature(payload, context, secret);
}

export function readPersonalHistoryMarker(value: string, now: string, context: string, secret: string): HistoryCursor | undefined {
  const match = /^([A-Za-z0-9_-]{1,180})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!match) return;
  const [,payload,proof] = match;
  if (!timingSafeEqual(Buffer.from(proof),Buffer.from(signature(payload, context, secret)))) return;
  try {
    const { asOf, starts, id } = JSON.parse(Buffer.from(payload,'base64url').toString()) as HistoryCursor;
    if (!timestamp.test(asOf) || !timestamp.test(starts) || !Number.isInteger(id) || id<1 || id>2147483647) return;
    const age = (Date.parse(now)-Date.parse(asOf))*1000 + Number(now.slice(-4,-1)) - Number(asOf.slice(-4,-1));
    if (!Number.isFinite(age) || age<0 || age>=lifetime || !Number.isFinite(Date.parse(starts))) return;
    return { asOf, starts, id };
  } catch { return; }
}
