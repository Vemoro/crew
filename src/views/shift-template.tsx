import type { CrewEvent } from '../server/planning';
import type { TemplateShift } from '../server/dispo-read';
import { date, Field, Hidden, statusLabel, Submit } from './ui';

export function templateState(event: CrewEvent, events: CrewEvent[], shifts: TemplateShift[], filters?: URLSearchParams) {
  const active = filters?.get('einsatz') === String(event.id);
  const same = active ? filters?.get('schichtvorlage') : null;
  const cross = active ? filters?.get('herkunftsschicht') : null;
  const selected = cross ?? same;
  const template = selected == null ? undefined : shifts.find(shift => cross != null
    ? shift.event !== event.id && selected === sourceValue(shift)
    : shift.event === event.id && selected === String(shift.id)) ?? null;
  return {
    prepared: active,
    template,
    source: template && cross != null ? events.find(item => item.id === template.event) : undefined,
    choices: active && filters?.get('vorlageWaehlen') === '1' ? events.flatMap(source => {
      if (source.id === event.id) return [];
      const available = shifts.filter(shift => shift.event === source.id);
      return available.length ? [{ source, available }] : [];
    }) : undefined,
  };
}

const sourceValue = (shift: TemplateShift) => `${shift.event}:${shift.id}`;
export const templateEventLabel = (event: CrewEvent) => `${event.title} · ${event.location} · Einsatz ${event.id}`;
export const emptyDraftLink = (event: CrewEvent) => `/dispo?einsatz=${event.id}#schicht-anlegen-${event.id}`;

export function TemplateSelector({ event, choices, timezone }: {
  event: CrewEvent; choices: NonNullable<ReturnType<typeof templateState>['choices']>; timezone: string;
}) {
  return <>
    {choices.length > 0 ? <form method="get" action={`/dispo#schicht-anlegen-${event.id}`}>
      <Hidden name="einsatz" value={event.id}/>
      <Field title="Herkunftsschicht" hint="Wähle die Vorlage nach Einsatz, Schichtname und Termin.">
        {control => <select {...control} name="herkunftsschicht" required defaultValue="">
          <option value="">Schicht wählen</option>
          {choices.map(({ source, available }) => <optgroup key={source.id} label={templateEventLabel(source)}>
            {available.map(shift => <option key={shift.id} value={sourceValue(shift)}>
              {`${shift.title} · ${date(shift.starts, timezone)} bis ${date(shift.ends, timezone)} · ${statusLabel(shift.cancelled_at ? 'cancelled' : shift.visibility)} · Schicht ${shift.id}`}
            </option>)}
          </optgroup>)}
        </select>}
      </Field>
      <Submit>Vorlage übernehmen</Submit>
    </form> : <p>In anderen Einsätzen stehen keine Schichtvorlagen zur Auswahl.</p>}
    <p><a href={emptyDraftLink(event)}>Ohne Vorlage fortfahren</a></p>
  </>;
}
