import type { Pool } from 'pg';
import { shiftReplacementView } from '../views/shift-replacement';
import { sessionOwner } from './accounts';
import type { Person } from './auth';
import { writeTransaction } from './db';
import { formSessionContext, id, requireFormSession } from './forms';
import { InputError, requireInput } from './inputs';
import { QualificationLineError } from './qualification-names';
import { previewReplacement, readReplacementSource, saveReplacement } from './shift-replacement';
import { ShiftTimeInputError } from './shift-time';

const sessionError = 'Die Bestätigung gehört zu einer früheren Sitzung. Prüfe den aktuellen Termin und bestätige erneut.';

export async function getShiftReplacement(pool: Pool, user: Person, context: string, timezone: string, shift?: number) {
  const source = shift && await readReplacementSource(pool, shift);
  if (source) return shiftReplacementView(user, source, context, timezone);
}

export async function submitShiftReplacement(pool: Pool, session: string, form: FormData, timezone: string, secret: string) {
  const shift = id(form, 'shift');
  const context = formSessionContext(session);
  const admin = await sessionOwner(pool, session);
  requireInput(admin?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
  try {
    requireFormSession(form, context, sessionError);
    if (form.has('replacementProof')) {
      const successor = await writeTransaction(pool, async db => {
        const current = await sessionOwner(db, session);
        requireInput(current?.role === 'admin', 'Bitte melde dich erneut als Dispo an.');
        return saveReplacement(db, shift, form, timezone, secret, context);
      });
      return { location: `/dispo#shift-${successor}` };
    }
    const source = await readReplacementSource(pool, shift);
    requireInput(source, 'Schicht nicht gefunden.');
    const preview = await previewReplacement(pool, source, form, timezone, secret, context);
    return { body: shiftReplacementView(admin, source, context, timezone, form, preview), status: 200 };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const current = await sessionOwner(pool, session);
    if (current?.role !== 'admin') throw error;
    const source = await readReplacementSource(pool, shift);
    if (!source) throw error;
    const fields = error instanceof ShiftTimeInputError ? error.fields : undefined;
    const qualification = error instanceof QualificationLineError ? error : undefined;
    return { body: shiftReplacementView(current, source, context, timezone, form, undefined, { message: error.message, fields, qualification }),
      status: 422 };
  }
}
