import { advertisementDraftView } from '../views/advertisement-draft';
import { advertisementDraft, changedAdvertisement, saveAdvertisementDraft } from './advertisement-drafts';
import type { Person } from './auth';
import type { Query } from './db';
import { requireFormSession } from './forms';
import { FormFieldError, type InputError } from './inputs';

function advertisementShift(path: string) {
  const match = /^\/dispo\/anzeigenentwurf\/(\d{1,10})$/.exec(path)?.[1];
  const shift = Number(match);
  return shift > 0 && shift <= 2147483647 ? shift : undefined;
}

export async function showAdvertisement(db: Query, user: Person | undefined, path: string, timezone: string, context: string,
  failure?: { error: InputError; form: FormData }) {
  const shift = advertisementShift(path);
  if (!shift || user?.role !== 'admin') return undefined;
  const entry = await advertisementDraft(db, shift);
  if (!entry || !entry.eligible && !entry.draft && !failure) return undefined;
  const error = failure?.error;
  const form = failure?.form;
  const feedback = error instanceof FormFieldError
    ? form?.get('revision') === String(entry.draft?.revision ?? 0)
      ? { message: error.message, field: error.field, form } : { message: changedAdvertisement }
    : error ? { message: error.message } : undefined;
  return advertisementDraftView(user, shift, entry, timezone, context, feedback);
}

export async function submitAdvertisement(db: Query, path: string, form: FormData, context: string) {
  const shift = advertisementShift(path);
  if (!shift) return undefined;
  requireFormSession(form, context, 'Der Anzeigenentwurf gehört zu einer früheren Sitzung. Öffne die aktuelle Fassung.');
  await saveAdvertisementDraft(db, shift, form);
  return `/dispo/anzeigenentwurf/${shift}`;
}
