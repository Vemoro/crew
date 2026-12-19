import { Confirmation, Hidden } from './ui';

export function InvitationWithdrawals({ people, shift, shiftLabel, formContext }: {
  people: Array<{ id: number; label: string; invitation: string }>;
  shift: number;
  shiftLabel: string;
  formContext: string;
}) {
  if (!people.length) return null;
  return <details><summary>Unbeantwortete Einladungen verwalten</summary><ul className="items">
    {people.map(person => <li key={person.id}><Confirmation id={`invitation-withdraw-${shift}-${person.id}`}
      title="Schichteinladung zurücknehmen?" toggle={`Einladung für ${person.label} zurücknehmen`}
      action="/dispo/einladung-zuruecknehmen" submit="Rücknahme bestätigen"
      detail={<><p><strong>{person.label}</strong> · {shiftLabel}</p>
        <p>Die Person kann diese Schicht erst nach einer erneuten Einladung wieder öffnen.</p></>}>
      <Hidden name="shift" value={shift}/><Hidden name="person" value={person.id}/>
      <Hidden name="invitation" value={person.invitation}/><Hidden name="formContext" value={formContext}/>
    </Confirmation></li>)}
  </ul></details>;
}
