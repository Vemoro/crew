import { createHash } from 'node:crypto';
import { EvidenceInputError, FormFieldError, FormSessionError, InputError, requireInput } from './inputs';

const maxBody = 2_200_000;

export function formSessionContext(session?: string) {
  return session ? createHash('sha256').update('crew-form-session\0').update(session).digest('hex') : '';
}

export function requireFormSession(form: FormData, context: string,
  message = 'Das Formular gehört zu einer früheren Sitzung. Bitte öffne dein aktuelles Profil und gib die Änderungen dort ein.') {
  if (!context || form.get('formContext') !== context) throw new FormSessionError(message);
}

export function field(form: FormData, key: string, max: number, required = true) {
  const value = form.get(key) ?? "";
  if (typeof value !== "string") throw new FormFieldError("Ungültige Eingabe.", key);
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
  const values = field(form, key, 2000, false).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (values.length > 10 || values.some(value => value.length > 200)) {
    throw new FormFieldError("Bis zu zehn Zeilen mit je 200 Zeichen sind möglich.", key);
  }
  return values;
}

export function expiration(form: FormData) {
  const raw = form.get('validUntil');
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (value === null || value === '') return '';
  const error = 'Gib ein gültiges Datum mit vierstelliger Jahreszahl ein oder lass das Feld leer.';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    throw new EvidenceInputError(error, 'validUntil');
  }
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
    throw new EvidenceInputError(error, 'validUntil');
  }
  return value;
}

export function localTime(value: string, key: 'starts' | 'ends') {
  const date = new Date(value);
  const format = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short" });
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(+date) ||
      format.format(date).replace(" ", "T") !== value) {
    throw new FormFieldError("Datum und Uhrzeit prüfen.", key);
  }
  return date.toISOString();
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
