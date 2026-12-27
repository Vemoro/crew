import { actualTimeAnchor, actualTimePath, type ActualShiftTime } from '../server/actual-shift-time';
import { storedLocalTime, type ShiftTimeErrors } from '../server/shift-time';
import { ShiftTimeField } from './shift-time';
import { date, Form, Hidden, Submit, valueOf } from './ui';

export type ActualTimeFailure = { form: FormData; errors: ShiftTimeErrors };

function currentForm(start: string, end: string, timezone: string) {
  const form = new FormData();
  const starts = storedLocalTime(start, timezone);
  const ends = storedLocalTime(end, timezone);
  form.set('starts', starts.minute);
  form.set('startsChoice', starts.choice ?? '');
  form.set('ends', ends.minute);
  form.set('endsChoice', ends.choice ?? '');
  return form;
}

export function ActualShiftTimeForm({ shift, person, personLabel, actual, timezone, formContext, failure }: {
  shift: number; person: number; personLabel: string; actual: ActualShiftTime; timezone: string;
  formContext: string; failure?: ActualTimeFailure;
}) {
  const { actual_started: start, actual_ended: end, actual_revision: revision } = actual;
  const form = failure?.form ?? (start && end ? currentForm(start, end, timezone) : undefined);
  const errors = failure?.errors;
  return <div id={actualTimeAnchor(shift, person)} tabIndex={-1}>
    <p>{start && end ? <>Ist-Zeit: {date(start, timezone)} bis {date(end, timezone)}</> : 'Keine Ist-Zeit erfasst.'}</p>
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
  </div>;
}
