import { shiftCapacityPath, type Shift } from '../server/planning';
import { Field, Form, Hidden, Submit, valueOf } from './ui';

export function EditShiftCapacity({ shift, formContext, open, error, form }: {
  shift: Shift; formContext: string; open: boolean; error?: string; form?: FormData;
}) {
  const free = Math.max(0, shift.slots - shift.filled);
  return <details open={open}>
    <summary>Platzanzahl korrigieren</summary>
    <p>{shift.filled} belegt · {free} frei</p>
    <Form action={shiftCapacityPath}>
      <Hidden name="shift" value={shift.id}/><Hidden name="revision" value={shift.placement_revision}/>
      <Hidden name="formContext" value={formContext}/>
      <Field title="Platzanzahl" error={error}>{control => <input {...control} name="slots" type="number" required
        min={Math.max(1, shift.filled)} max={999} defaultValue={valueOf(form, 'slots', String(shift.slots))}
        autoFocus={Boolean(error)}/>}</Field>
      <Submit>Platzanzahl speichern</Submit>
    </Form>
  </details>;
}
