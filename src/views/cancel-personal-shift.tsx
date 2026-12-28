import type { Person } from '../server/auth';
import type { Shift } from '../server/planning';
import { Confirmation, date, Form, Hidden, page, shiftPeriod } from './ui';

const title = 'Einsatz absagen?';
const action = '/absagen';
const submit = 'Absage bestätigen';
const overview = '/#einteilungen';

type CancellationShift = Pick<Shift, 'id' | 'event_title' | 'title' | 'starts' | 'ends'>;

function CancellationFields({ shift, revision, formContext }: { shift: number; revision: number; formContext: string }) {
  return <><Hidden name="shift" value={shift}/><Hidden name="status" value="assigned"/>
    <Hidden name="revision" value={revision}/><Hidden name="formContext" value={formContext}/></>;
}

function Consequences({ shift, timezone }: { shift: CancellationShift; timezone: string }) {
  return <><p><strong>{shift.event_title} · {shift.title}</strong><br/>{shiftPeriod(shift, timezone)} · Schicht #{shift.id}</p>
    <p>Dein Platz wird wieder frei. Die Schicht entfällt aus deiner erwarteten Vergütung.</p></>;
}

export function PersonalCancellation({ shift, revision, formContext, timezone }: {
  shift: CancellationShift; revision: number; formContext: string; timezone: string;
}) {
  const id = `cancel-${shift.id}`;
  const label = `${shift.event_title} · ${shift.title} · ${date(shift.starts, timezone)} · Schicht #${shift.id}`;
  return <Confirmation id={id} title={title} toggle="Einsatz absagen" action={action} submit={submit}
    toggleLabel={`Einsatz absagen: ${label}`} descriptionId={`${id}-folge`} fallback={`/schichten/${shift.id}/absage`}
    detail={<div id={`${id}-folge`}><Consequences shift={shift} timezone={timezone}/></div>}>
    <CancellationFields shift={shift.id} revision={revision} formContext={formContext}/>
  </Confirmation>;
}

export function personalCancellationPage(user: Person, shift: CancellationShift, revision: number, formContext: string, timezone: string) {
  return page({ user, formContext, title, children: <section className="narrow" aria-labelledby="absage-titel">
    <h1 id="absage-titel">{title}</h1>
    <Consequences shift={shift} timezone={timezone}/>
    <div className="dialog-actions">
      <form method="get" action={overview}>
        <button className="quiet" type="submit" data-confirmation-cancel autoFocus>Abbrechen</button>
      </form>
      <Form action={action}>
        <CancellationFields shift={shift.id} revision={revision} formContext={formContext}/>
        <button className="danger" type="submit">{submit}</button>
      </Form>
    </div>
  </section> });
}
