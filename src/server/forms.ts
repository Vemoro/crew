import { createHash } from 'node:crypto';
import { isCalendarDate } from './calendar';
import { EvidenceInputError, FormFieldError, FormSessionError, InputError, requireInput } from './inputs';

const maxBody = 2_200_000;
const maxListLines = 10;
const maxListLineLength = 200;
const maxListContentLength = maxListLines * maxListLineLength;

export function formSessionContext(session?: string) {
  return session ? createHash('sha256').update('crew-form-session\0').update(session).digest('hex') : '';
}

export function requireFormSession(form: FormData, context: string,
  message = 'Das Formular gehört zu einer früheren Sitzung. Bitte öffne dein aktuelles Profil und gib die Änderungen dort ein.') {
  if (!context || form.get('formContext') !== context) throw new FormSessionError(message);
}

export function replyFormRevision(form: FormData) {
  const value = form.get('replyRevision');
  if (typeof value !== 'string' || !/^\d{1,10}$/.test(value) || Number(value) > 2147483647) return undefined;
  return Number(value);
}

export function field(form: FormData, key: string, max: number, required = true) {
  return checkedField(form.get(key) ?? "", key, max, required);
}

export function normalizeLineEndings(value: string) {
  return value.replace(/\r\n?/g, '\n');
}

export function multilineField(form: FormData, key: string, max: number, required = true) {
  const value = form.get(key) ?? "";
  return checkedField(typeof value === 'string' ? normalizeLineEndings(value) : value, key, max, required);
}

function checkedField(value: FormDataEntryValue, key: string, max: number, required: boolean) {
  if (typeof value !== "string" || value.includes('\0')) throw new FormFieldError("Ungültige Eingabe.", key);
  const trimmed = value.trim();
  if (trimmed.length > max || (required && !trimmed)) {
    throw new FormFieldError(`Bitte prüfe die Eingabe. Erlaubt sind bis zu ${max} Zeichen.`, key);
  }
  return trimmed;
}

export function id(form: FormData, key: string) {
  const value = Number(form.get(key));
  requireInput(Number.isSafeInteger(value) && value > 0 && value <= 2147483647, "Ungültiger Eintrag.");
  return value;
}

export function eventCreationRequest(form?: FormData) {
  const value = form?.get('creationRequest');
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
    ? value : undefined;
}

export function lines(form: FormData, key: string) {
  // Pflichtfragen werden nach dem Aufteilen begrenzt. Für das Rohformat gilt die Formulargrößengrenze.
  const max = key === 'questions' ? maxBody : maxListContentLength;
  const values = field(form, key, max, false).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (values.length > maxListLines || values.some(value => value.length > maxListLineLength)) {
    throw new FormFieldError("Bis zu zehn Zeilen mit je 200 Zeichen sind möglich.", key);
  }
  return values;
}

export function expiration(form: FormData) {
  const raw = form.get('validUntil');
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value === null || value === '') return '';
  const error = 'Gib ein gültiges Datum mit vierstelliger Jahreszahl ein oder lass das Feld leer.';
  if (typeof value !== 'string' || !isCalendarDate(value)) throw new EvidenceInputError(error, 'validUntil');
  return value;
}

export async function readForm(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  requireInput(type.startsWith("application/x-www-form-urlencoded") || type.startsWith("multipart/form-data;"), "Ungültiges Formular.");
  requireInput(Number(req.headers.get("content-length") || 0) <= maxBody, "Die Datei ist zu groß.");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = req.body?.getReader();
  if (reader) {
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.length;
        requireInput(bytes <= maxBody, "Die Datei ist zu groß.");
        chunks.push(part.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
  try {
    return await new Response(Buffer.concat(chunks), { headers: { "Content-Type": type } }).formData();
  } catch {
    throw new InputError("Das Formular konnte nicht gelesen werden.");
  }
}

export function recordId(value: unknown) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id <= 2147483647 ? id : undefined;
}
