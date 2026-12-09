import { actualTimePath, type ActualShiftTime } from '../server/actual-shift-time';
import { localTimeInput, repeatedTimeOffset, type ShiftTimeErrors } from '../server/shift-time';
import { ShiftTimeField } from './shift-time';
import { date, Form, Hidden, Submit, valueOf } from './ui';

export type ActualTimeFailure = { person: number; form: FormData; errors: ShiftTimeErrors };

function currentForm(start: string, end: string, timezone: string) {
  const form = new FormData();
  form.set('starts', localTimeInput(start, timezone));
  form.set('startsChoice', start);
  form.set('ends', localTimeInput(end, timezone));
  form.set('endsChoice', end);
  return form;
}

function displayedTime(value: string, timezone: string) {
  const offset = repeatedTimeOffset(value, timezone);
  return date(value, timezone) + (offset ? ` (UTC${offset})` : '');
}

export function ActualShiftTimeForm({ shift, person, personLabel, actual, timezone, formContext, failure }: {
  shift: number; person: number; personLabel: string; actual: ActualShiftTime; timezone: string;
  formContext: string; failure?: ActualTimeFailure;
}) {
  const { actual_started: start, actual_ended: end, actual_revision: revision } = actual;
  const form = failure?.form ?? (start && end ? currentForm(start, end, timezone) : undefined);
  const errors = failure?.errors;
  return <section id={`istzeit-${shift}-${person}`} tabIndex={-1}>
    {start && end
      ? <p>Ist-Zeit: {displayedTime(start, timezone)} bis {displayedTime(end, timezone)}</p>
      : <p>Keine Ist-Zeit erfasst.</p>}
    <details open={Boolean(failure)}>
      <summary aria-label={`Ist-Zeiten bearbeiten: ${personLabel}`}>Ist-Zeiten bearbeiten</summary>
      <Form action={actualTimePath}>
        <Hidden name="formContext" value={formContext}/><Hidden name="shift" value={shift}/>
        <Hidden name="person" value={person}/><Hidden name="actualRevision" value={valueOf(failure?.form, 'actualRevision', String(revision))}/>
        <p>Zeitzone: {timezone}</p>
        <div className="form-grid">
          <ShiftTimeField name="starts" label="Tatsächlicher Beginn" choiceLabel="Vorkommen des tatsächlichen Beginns"
            timezone={timezone} form={form} error={errors?.starts} focus={Boolean(errors?.starts)}/>
          <ShiftTimeField name="ends" label="Tatsächliches Ende" choiceLabel="Vorkommen des tatsächlichen Endes"
            timezone={timezone} form={form} error={errors?.ends} focus={Boolean(!errors?.starts && errors?.ends)}/>
        </div>
        <Submit>Ist-Zeiten speichern</Submit>
      </Form>
    </details>
  </section>;
}
