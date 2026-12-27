import { FormFieldError, qualificationName } from './inputs';
import type { Requirement } from './planning';

export const qualificationNameLimit = 100;
const limitMessage = 'Bezeichnung und normalisierte Form dürfen höchstens 100 Zeichen lang sein.';

export function newQualificationName(value: FormDataEntryValue | null, field = 'name', line?: number) {
  const raw = typeof value === 'string' ? value : '';
  const key = qualificationName(raw);
  if (!raw || !key || raw.includes('\0') || raw.length > qualificationNameLimit || key.length > qualificationNameLimit) {
    if (line !== undefined) throw new QualificationLineError(field, line, limitMessage);
    throw new FormFieldError(key ? limitMessage : 'Gib eine Qualifikationsbezeichnung ein.', field);
  }
  return key;
}

export function isLegacyQualification(name: string) {
  return name.length > qualificationNameLimit || qualificationName(name) !== name;
}

export class QualificationLineError extends FormFieldError {
  constructor(field: string, readonly line: number, message: string) { super(`Zeile ${line}. ${message}`, field); }
}

export function draftRequirements(form: FormData, stored?: string, copying = false) {
  const original = JSON.parse(stored ?? '[]') as Requirement[];
  const result = new Map<string, Requirement>();
  for (const timing of ['apply', 'assign'] as const) {
    const input = form.get(timing) ?? '';
    if (typeof input !== 'string') throw new FormFieldError('Prüfe die Qualifikationen.', timing);
    const lines = input.split(/\r?\n/).map((name, index) => ({ name, line: index + 1 })).filter(entry => entry.name.trim());
    if (lines.length > 10) throw new QualificationLineError(timing, lines[10].line, 'Bis zu zehn Qualifikationen je Feld sind möglich.');
    for (const entry of lines) {
      const existing = original.some(requirement => requirement.name === entry.name && (copying || requirement.timing === timing));
      const legacy = existing && isLegacyQualification(entry.name);
      if (legacy && copying) throw new QualificationLineError(timing, entry.line, 'Korrigiere diese ältere Qualifikationsbezeichnung für den neuen Entwurf.');
      const name = legacy ? entry.name : newQualificationName(entry.name, timing, entry.line);
      if (!result.has(name)) result.set(name, { name, timing });
    }
  }
  return JSON.stringify([...result.values()]);
}

export function requirePublishableQualifications(stored: string) {
  const requirements = JSON.parse(stored) as Requirement[];
  for (const timing of ['apply', 'assign'] as const) {
    const lines = requirements.filter(requirement => requirement.timing === timing);
    const invalid = lines.findIndex(requirement => isLegacyQualification(requirement.name));
    if (invalid >= 0) throw new QualificationLineError(timing, invalid + 1, 'Korrigiere diese ältere Qualifikationsbezeichnung vor der Veröffentlichung.');
  }
}
