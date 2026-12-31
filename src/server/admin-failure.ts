import type { Pool } from 'pg';
import { adminHome, adminShiftPage, type Failure } from '../views/admin';
import type { Person } from './auth';
import { readDeskDraft } from './desk-projects';
import { reviewStaffFilter } from './staff-filters';
import { actualTimePath } from './actual-shift-time';
import { first } from './db';
import { eventCreationRequest, recordId } from './forms';
import { FormFieldError, FormSessionError, type InputError, ShiftStartedError, VisibilityInputError } from './inputs';
import { shiftCapacityPath } from './planning';
import { QualificationLineError } from './qualification-names';
import { ShiftTimeInputError } from './shift-time';

export async function adminFailure(pool: Pool, path: string, form: FormData, error: InputError): Promise<Failure | undefined> {
  const { message } = error;
  const event = recordId(form.get('event'));
  const shift = recordId(form.get('shift'));
  const person = recordId(form.get('person'));
  if (path === '/dispo/einsatz') return { type: 'event', message,
    form: error instanceof FormSessionError ? undefined : form, field: error instanceof FormFieldError ? error.field : undefined };
  if (event && path === '/dispo/einsatz-referenz' && await first(pool, 'SELECT 1 FROM events WHERE id=$1', [event])) {
    const invalidReference = error instanceof FormFieldError && error.field === 'reference';
    return { type: 'reference', event, message, form: invalidReference ? form : undefined, field: invalidReference ? error.field : undefined };
  }
  if (event && ['/dispo/schicht', '/dispo/einsatz-korrigieren'].includes(path) && await first(pool, 'SELECT 1 FROM events WHERE id=$1', [event])) {
    return { type: path.endsWith('korrigieren') ? 'correction' : 'shift', event, message,
      form: error instanceof FormSessionError ? undefined : form, field: error instanceof FormFieldError ? error.field : undefined,
      timeErrors: error instanceof ShiftTimeInputError ? error.fields : undefined, line: error instanceof QualificationLineError ? error.line : undefined };
  }
  if (shift && path === actualTimePath) return { type: 'actual-time', shift, person, message,
    actualTime: error instanceof ShiftTimeInputError ? { form, errors: error.fields } : undefined };
  if (shift && (path === '/dispo/schicht-bearbeiten' || path === '/dispo/sichtbarkeit' && error instanceof QualificationLineError)
    && await first(pool, 'SELECT 1 FROM shifts WHERE id=$1', [shift])) {
    const formError = path === '/dispo/schicht-bearbeiten' && (error instanceof FormFieldError || error instanceof ShiftTimeInputError);
    return { type: 'draft-edit', shift, message, form: formError ? form : undefined,
      field: error instanceof FormFieldError ? error.field : undefined,
      timeErrors: error instanceof ShiftTimeInputError ? error.fields : undefined, line: error instanceof QualificationLineError ? error.line : undefined };
  }
  if (shift && ['/dispo/schicht-zuruecknehmen','/dispo/platz-freigeben','/dispo/einteilen','/dispo/einladen',
    '/dispo/einladung-zuruecknehmen','/dispo/sichtbarkeit',shiftCapacityPath].includes(path)
    && await first(pool, 'SELECT 1 FROM shifts WHERE id=$1', [shift])) {
    const capacity = path === shiftCapacityPath;
    return { shift, message, type: capacity ? 'capacity' : undefined,
      field: capacity && error instanceof FormFieldError ? error.field : undefined,
      form: capacity && error instanceof FormFieldError ? form : undefined,
      audienceError: error instanceof VisibilityInputError, shiftStarted: error instanceof ShiftStartedError };
  }
  if (person && ['/dispo/kontozugang','/dispo/nachforderung','/dispo/nachforderung-zuruecknehmen','/dispo/freigabe'].includes(path)
    && await first(pool, "SELECT 1 FROM people WHERE id=$1 AND role='staff'", [person])) {
    if (path === '/dispo/freigabe') return { type: 'application', person, message,
      form: error instanceof FormFieldError ? form : undefined, field: error instanceof FormFieldError ? error.field : undefined };
    if (path === '/dispo/kontozugang') return { type: 'account-access', person, message };
    if (path === '/dispo/nachforderung-zuruecknehmen') return { type: 'request-withdrawal', person, message };
    return path === '/dispo/nachforderung'
      ? { type: 'request', person, message, form: error instanceof FormSessionError ? undefined : form,
        field: error instanceof FormFieldError ? error.field : undefined } : { person, message };
  }
  const qualification = recordId(form.get('qualification'));
  if (qualification && ['/dispo/nachweis','/dispo/nachweis-zuruecknehmen'].includes(path)) {
    const owner = await first<{ person: number }>(pool, 'SELECT person FROM qualifications WHERE id=$1', [qualification]);
    if (owner) return { person: owner.person, qualification, message };
  }
}

export async function renderPlanningFailure(pool: Pool, user: Person | undefined, path: string, form: FormData | undefined,
  error: InputError, timezone: string, context: string, secret: string, enabled: boolean) {
  if (user?.role !== 'admin' || !form) return;
  const details = await adminFailure(pool, path === '/dispo/desk-projekt' ? '/dispo/einsatz' : path, form, error);
  if (!details) return;
  if (details.shift) {
    const target = await adminShiftPage(pool, user, timezone, context, { shift: details.shift }, details);
    if (target) return target;
  }
  if (path === '/dispo/desk-projekt') details.form?.delete('creationRequest');
  const attempt = eventCreationRequest(form);
  const draft = path === '/dispo/einsatz' && attempt ? readDeskDraft(form, attempt, context, secret) : undefined;
  const staffFilter = details.person && reviewStaffFilter(form.get('personalfilter'));
  return adminHome(pool, user, timezone, context, secret, details, undefined,
    staffFilter ? new URLSearchParams({ personalfilter: staffFilter }) : undefined, { enabled, draft });
}
