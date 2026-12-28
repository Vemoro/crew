import { planningShiftPath } from '../planning-links';
import type { Person } from '../server/auth';
import type { Shift } from '../server/planning';
import { Confirmation, date, Form, Hidden, page } from './ui';

const action = '/dispo/schicht-zuruecknehmen';

function CancellationFields({ shift, context }: { shift: Shift; context: string }) {
  return <><Hidden name="shift" value={shift.id}/><Hidden name="revision" value={shift.placement_revision}/>
    <Hidden name="formContext" value={context}/></>;
}

function Consequences({ shift, label, timezone }: { shift: Shift; label: string; timezone: string }) {
  return <>
    <p><strong>{label}</strong> bis {date(shift.ends, timezone)}{' · '}Schicht #{shift.id}</p>
    <p>{shift.filled} von {shift.slots} Plätzen besetzt</p>
    <p>Die Schicht ist anschließend für weitere Bewerbungen und Einteilungen geschlossen. Die erwartete Vergütung entfällt im Portal.</p>
  </>;
}

export function CancelPlanningShift({ shift, label, timezone, context }: { shift: Shift; label: string; timezone: string; context: string }) {
  const id = `cancel-dispo-${shift.id}`;
  return <Confirmation id={id} toggle="Schicht zurücknehmen" title="Schicht zurücknehmen?"
    toggleLabel={`Schicht zurücknehmen: ${label} · Schicht #${shift.id}`} descriptionId={`${id}-folge`}
    action={action} submit="Rücknahme bestätigen" fallback={`/dispo/schichten/${shift.id}/ruecknahme`}
    detail={<div id={`${id}-folge`}><Consequences shift={shift} label={label} timezone={timezone}/></div>}>
    <CancellationFields shift={shift} context={context}/>
  </Confirmation>;
}

export function cancelPlanningShiftPage(user: Person, shift: Shift, label: string, timezone: string, context: string) {
  const title = 'Schicht zurücknehmen?';
  return page({ user, formContext: context, title, children: <section className="narrow" aria-labelledby="cancel-shift-title">
    <h1 id="cancel-shift-title">{title}</h1>
    <Consequences shift={shift} label={label} timezone={timezone}/>
    <div className="dialog-actions">
      <form method="get" action={planningShiftPath(shift.id)}>
        <button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button>
      </form>
      <Form action={action}>
        <CancellationFields shift={shift} context={context}/>
        <button className="danger" type="submit">Rücknahme bestätigen</button>
      </Form>
    </div>
  </section> });
}
