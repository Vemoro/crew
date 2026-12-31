import type { Pool } from 'pg';
import { advertisementApprovalView } from '../views/advertisement-approval';
import { advertisementDraftView } from '../views/advertisement-draft';
import { sessionOwner } from './accounts';
import { advertisementState, reviewAdvertisementApproval, saveAdvertisementApproval } from './advertisement-approvals';
import { changedAdvertisement, saveAdvertisementDraft } from './advertisement-drafts';
import { portalAction, saveAdvertisementPortal } from './advertisement-portals';
import type { Person } from './auth';
import { writeTransaction, type Query } from './db';
import { formSessionContext, requireFormSession } from './forms';
import { FormFieldError, requireInput, type InputError } from './inputs';
import { submitPublicAdvertisement } from './public-advertisement-actions';

const staleAdvertisement = 'Das Anzeigenformular gehört zu einer früheren Sitzung. Öffne die aktuelle Fassung.';

function advertisementShift(path: string) {
  const match = /^\/dispo\/anzeigenentwurf\/(\d{1,10})$/.exec(path)?.[1];
  const shift = Number(match);
  return shift > 0 && shift <= 2147483647 ? shift : undefined;
}

export async function showAdvertisement(db: Query, user: Person | undefined, path: string, timezone: string, context: string,
  failure?: { error: InputError; form: FormData }) {
  const shift = advertisementShift(path);
  if (!shift || user?.role !== 'admin') return undefined;
  const state = await advertisementState(db, shift, timezone);
  if (!state || !state.entry.eligible && !state.entry.draft && !failure) return undefined;
  const { entry } = state;
  const error = failure?.error;
  const form = failure?.form;
  const action = form?.get('advertisementAction');
  const channel = form?.get('channel');
  const currentForm = form?.get('formContext') === context;
  const keepChannel = (action === 'review' || action === 'approve') && currentForm && typeof channel === 'string';
  const feedback = error instanceof FormFieldError
    ? error.field === 'channel' ? { message: error.message, field: error.field }
      : error.field === 'portalReference' && currentForm ? { message: error.message, field: error.field, form }
      : form?.get('revision') === String(entry.draft?.revision ?? 0)
        ? { message: error.message, field: error.field, form } : { message: changedAdvertisement }
    : error ? { message: error.message } : undefined;
  return advertisementDraftView(user, shift, state, timezone, context,
    feedback && { ...feedback, channel: keepChannel ? channel : undefined });
}

export async function reviewAdvertisement(pool: Pool, path: string, form: FormData, session: string, timezone: string, secret: string) {
  const shift = advertisementShift(path);
  if (!shift || form.get('advertisementAction') !== 'review') return undefined;
  const context = formSessionContext(session);
  return writeTransaction(pool, async db => {
    const user = await sessionOwner(db, session);
    requireInput(user?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
    requireFormSession(form, context, staleAdvertisement);
    const entry = await reviewAdvertisementApproval(db, shift, timezone, context, secret, form);
    return advertisementApprovalView(user, shift, entry, context);
  });
}

export async function submitAdvertisement(db: Query, path: string, form: FormData, context: string, timezone: string, secret: string) {
  const shift = advertisementShift(path);
  if (!shift) return undefined;
  requireFormSession(form, context, staleAdvertisement);
  const operation = portalAction(form);
  if (operation) await saveAdvertisementPortal(db, shift, operation, form);
  else if (form.get('advertisementAction') === 'approve') await saveAdvertisementApproval(db, shift, timezone, context, secret, form);
  else if (!await submitPublicAdvertisement(db, shift, timezone, form)) await saveAdvertisementDraft(db, shift, form);
  return `/dispo/anzeigenentwurf/${shift}`;
}
