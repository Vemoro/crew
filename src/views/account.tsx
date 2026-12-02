import type { Person } from '../server/auth';
import { PasswordChangeInputError, type InputError } from '../server/inputs';
import { Alert, Field, Form, Hidden, Submit, page } from './ui';

export function passwordView(user: Person, context: string, error?: InputError) {
  const fieldError = error instanceof PasswordChangeInputError ? error : undefined;
  const title = 'Passwort ändern';
  return page({ user, formContext: context, title, children: <div className="narrow"><h1>{title}</h1>
    <p>Nach der Änderung meldet Crew alle Sitzungen dieses Kontos ab. Melde dich anschließend mit dem neuen Passwort an.</p>
    {fieldError && <p><a href={`#password-${fieldError.field}`}>Zum Feld mit der Fehlermeldung</a></p>}
    <Alert message={fieldError ? undefined : error?.message}/>
    <Form action="/konto/passwort">
      <Hidden name="formContext" value={context}/>
      <Field title="Bisheriges Passwort" inputId="password-current" error={fieldError?.field === 'current' ? fieldError.message : undefined}>
        {control => <input {...control} name="current" type="password" autoComplete="current-password" maxLength={128}
          autoFocus={fieldError?.field === 'current'} required/>}
      </Field>
      <Field title="Neues Passwort" inputId="password-next" hint="Mindestens 12 Zeichen." error={fieldError?.field === 'next' ? fieldError.message : undefined}>
        {control => <input {...control} name="next" type="password" autoComplete="new-password" minLength={12} maxLength={128}
          autoFocus={fieldError?.field === 'next'} required/>}
      </Field>
      <Field title="Neues Passwort bestätigen" inputId="password-confirmation" error={fieldError?.field === 'confirmation' ? fieldError.message : undefined}>
        {control => <input {...control} name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128}
          autoFocus={fieldError?.field === 'confirmation'} required/>}
      </Field>
      <Submit>{title}</Submit>
    </Form>
  </div> });
}
