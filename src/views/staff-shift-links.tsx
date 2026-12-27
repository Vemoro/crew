import type { Shift } from '../server/planning';
import { date } from './ui';

export function staffShiftLabel(shift: Shift, timezone: string) {
  return `${shift.event_title} · ${shift.title} · ${date(shift.starts, timezone)} bis ${date(shift.ends, timezone)}`;
}

export function AssignedShiftLinks({ shift, timezone, repeated }: { shift: Shift; timezone: string; repeated: boolean }) {
  const identifier = `Schicht #${shift.id}`;
  const context = staffShiftLabel(shift, timezone) + (repeated ? ` · ${identifier}` : '');
  const path = `/schichten/${shift.id}`;
  return <>
    {repeated && <p className="muted">{identifier}</p>}
    <p><a href={path} aria-label={`Schicht ansehen: ${context}`}>Schicht ansehen</a></p>
    {shift.visibility !== 'draft' && <p><a href={`${path}/kalender.ics`}
      aria-label={`Kalenderdatei herunterladen: ${context}`}>Kalenderdatei herunterladen</a></p>}
  </>;
}
