import type { PlanningShift } from '../server/dispo-read';
import type { Reply } from '../server/planning';
import { Status } from './ui';

type Invitee = PlanningShift['invited'][number];

export function replyState(response: Reply) {
  return response.released_by_dispo ? 'released' : response.status;
}

export function InvitationStatuses({ shiftId, people, replies, label, upcoming }: {
  shiftId: number;
  people: Invitee[];
  replies: ReadonlyMap<number, Reply>;
  label: (person: Invitee) => string;
  upcoming: boolean;
}) {
  const heading = `invitation-statuses-${shiftId}`;
  return <><p id={heading}>Eingeladen:</p><ul className="invitation-statuses" aria-labelledby={heading}>
    {people.map(person => {
      const reply = replies.get(person.id);
      const state = person.declined ? 'declined' : reply ? replyState(reply) : 'unanswered';
      const name = label(person);
      return <li key={person.id}>{name}{' '}<Status state={state}/>
        {upcoming && Boolean(person.access_suspended) && <>{' '}<Status state="access_suspended"/>{' '}
          <a href={`/dispo?profil=${person.id}#person-${person.id}`} aria-label={`Personalprofil öffnen: ${name}`}>Personalprofil öffnen</a>
        </>}
      </li>;
    })}
  </ul></>;
}
