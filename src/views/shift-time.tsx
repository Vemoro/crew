import { localTimeOptions } from '../server/shift-time';
import { Field, valueOf } from './ui';

export function ShiftTimeField({ name, label, choiceLabel, timezone, form, error, focus }: {
  name: 'starts' | 'ends'; label: string; choiceLabel: string; timezone: string; form?: FormData; error?: string; focus: boolean;
}) {
  const value = valueOf(form, name);
  const options = localTimeOptions(value.trim(), timezone);
  const repeated = options.length === 2;
  const choiceName = name + 'Choice';
  return <div>
    <Field title={label} error={repeated ? undefined : error}>{control => <input {...control} name={name}
      type="datetime-local" required defaultValue={value} autoFocus={focus && !repeated}/>}</Field>
    {repeated && <Field title={choiceLabel} error={error}>{control => <select {...control} name={choiceName}
      defaultValue={valueOf(form, choiceName)} required autoFocus={focus}>
      <option value="">Vorkommen auswählen</option>
      {options.map((choice, index) => <option key={choice.instant} value={choice.instant}>
        {index === 0 ? 'Erstes' : 'Zweites'} Vorkommen (UTC{choice.offset})
      </option>)}
    </select>}</Field>}
  </div>;
}
