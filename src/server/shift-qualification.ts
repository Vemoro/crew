import { createHash } from 'node:crypto';
import { first, type Query } from './db';
import { requireInput } from './inputs';
import { shiftAccess, shiftQuery, type Requirement, type Shift } from './planning';
import { isLegacyQualification } from './qualification-names';

export const shiftQualificationUnavailable = 'Diese Qualifikationsanforderung ist nicht mehr verfügbar.';

export type ShiftQualificationRef = { shift: number; line: number };
export type ShiftQualification = ShiftQualificationRef & { name: string; key: string };

export function shiftQualificationRef(shift: FormDataEntryValue | null, line: FormDataEntryValue | null): ShiftQualificationRef | undefined {
  const valid = (value: FormDataEntryValue | null) =>
    typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647;
  if (valid(shift) && valid(line)) return { shift: Number(shift), line: Number(line) };
}

export async function readShiftQualification(db: Query, person: number, ref: ShiftQualificationRef, context: string) {
  const shift = await first<Shift>(db, shiftQuery + `
    WHERE s.id=$1 AND (s.starts::timestamptz>statement_timestamp() OR
      (s.ends::timestamptz>statement_timestamp() AND EXISTS (
        SELECT 1 FROM responses r WHERE r.shift=s.id AND r.person=$2 AND r.status='assigned'
      )))`, [ref.shift, person]);
  const access = shift && await shiftAccess(db, shift, person);
  if (!shift || !access || access.declined) return;
  const requirement = (JSON.parse(shift.requirements) as Requirement[])[ref.line - 1];
  if (!requirement || !isLegacyQualification(requirement.name)) return;
  const key = createHash('sha256').update('crew-shift-qualification\0')
    .update(JSON.stringify([context, shift.id, ref.line, requirement.name, access.invitation ?? null])).digest('hex');
  return { ...ref, name: requirement.name, key };
}

export async function requireShiftQualification(db: Query, person: number, form: FormData) {
  const ref = shiftQualificationRef(form.get('qualificationShift'), form.get('qualificationLine'));
  const context = form.get('formContext');
  requireInput(ref && typeof context === 'string', shiftQualificationUnavailable);
  const reference = await readShiftQualification(db, person, ref, context);
  requireInput(reference && form.get('qualificationShiftKey') === reference.key, shiftQualificationUnavailable);
  if (form.has('qualification')) {
    const matching = await first(db, 'SELECT 1 FROM qualifications WHERE person=$1 AND id::text=$2 AND name=$3',
      [person, String(form.get('qualification')), reference.name]);
    requireInput(matching, shiftQualificationUnavailable);
  } else requireInput(form.get('name') === reference.name, shiftQualificationUnavailable);
  return reference.name;
}
