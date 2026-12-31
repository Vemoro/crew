export class InputError extends Error {}
export class PlanningRepeatError extends InputError {
  constructor(readonly target: 'event' | 'shift', readonly id: number, detail: string) {
    super(`${target === 'event' ? 'Der Einsatz' : 'Die Schicht'} wurde bereits angelegt. Die Wiederholung übernimmt keine Änderungen. ${detail}`);
  }
}
export class ShiftStartedError extends InputError {
  constructor() { super('Die Schicht hat bereits begonnen.'); }
}
export class PasswordChangeInputError extends InputError {
  constructor(readonly field: 'current' | 'next' | 'confirmation', message: string) { super(message); }
}
export class AvailabilityConflictError extends InputError {
  constructor(readonly value: string) { super('Die Verfügbarkeit wurde inzwischen geändert. Prüfe deinen Entwurf und den gespeicherten Stand.'); }
}
export class FormSessionError extends InputError {}
export class ShiftAttemptError extends FormSessionError {}
export class FormFieldError extends InputError {
  constructor(message: string, readonly field: string) { super(message); }
}
export class QualificationEditError extends InputError {}
export class VisibilityInputError extends InputError {}
export class EvidenceInputError extends InputError {
  constructor(message: string, readonly field: 'evidence' | 'validUntil' = 'evidence') { super(message); }
}

export function publishAudience(value: FormDataEntryValue | null) {
  if (value !== 'pool' && value !== 'invite') {
    throw new VisibilityInputError('Wähle aus, wer die Schicht sehen soll.');
  }
  return value;
}

export const maxInterestAnswerLength = 2000;

export class InterestAnswerError extends InputError {
  constructor(message: string, readonly index: number) { super(message); }
}
export class InterestAnswerCountError extends InputError {}

export function requireInput(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InputError(message);
}

export function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase();
  requireInput(email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'E-Mail-Adresse prüfen.');
  return email;
}

export function verifyPasswordLength(password: string) {
  requireInput(password.length >= 12 && password.length <= 128, 'Das Passwort braucht 12 bis 128 Zeichen.');
  requireInput(!/[\r\n]/.test(password), 'Das Passwort darf keine Zeilenumbrüche enthalten.');
}

export function qualificationName(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('de').normalize('NFKC').trim().replace(/\s+/g, ' ');
}
