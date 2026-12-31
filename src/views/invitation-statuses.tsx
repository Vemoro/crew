import type { PlanningShift } from '../server/dispo-read';
import type { Reply } from '../server/planning';
import { statusLabel } from './ui';

type Invitee = PlanningShift['invited'][number];

export function replyState(response: Reply) {
  return response.released_by_dispo ? 'released' : response.status;
}

export function InvitationStatuses({ shiftId, people, replies, label }: {
  shiftId: number;
  people: Invitee[];
  replies: ReadonlyMap<number, Reply>;
  label: (person: Invitee) => string;
}) {
  const heading = `invitation-statuses-${shiftId}`;
  return <><p id={heading}>Eingeladen:</p><ul className="invitation-statuses" aria-labelledby={heading}>
    {people.map(person => {
      const reply = replies.get(person.id);
      const state = person.declined ? 'declined' : reply && replyState(reply);
      return <li key={person.id}>{label(person)} · {state ? statusLabel(state) : 'Keine Rückmeldung'}</li>;
    })}
  </ul></>;
}
