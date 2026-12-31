import type { CrewEvent, Requirement, Shift } from '../server/planning';
import type { TemplateShift } from '../server/dispo-read';
import { storedLocalTime, type ShiftTimeErrors } from '../server/shift-time';
import { ShiftTimeField } from './shift-time';
import { shiftTemplateLink, templateEventLabel, TemplateSelector, type templateState } from './shift-template';
import { Alert, Field, Form, Hidden, Submit, valueOf } from './ui';

export interface ShiftFormFailure {
  message: string;
  form?: FormData;
  field?: string;
  line?: number;
  timeErrors?: ShiftTimeErrors;
}

export function ShiftForm({ event, timezone, attempt, formContext, failure, state, hasOtherTemplates, filters }: {
  event: CrewEvent; timezone: string; attempt: string; formContext: string; failure?: ShiftFormFailure;
  state: ReturnType<typeof templateState>; hasOtherTemplates: boolean; filters: string;
}) {
  const { prepared, template, source, choices } = state;
  const form = failure?.form ?? (template ? copyDraftFields(template) : undefined);
  return <details open={Boolean(failure) || prepared}>
    <summary id={`schicht-anlegen-${event.id}`} data-entry-focus={prepared || undefined}>Schicht hinzufügen</summary>
    <p>Zieleinsatz: {templateEventLabel(event)}</p>
    <Alert message={failure?.field || failure?.timeErrors ? undefined : failure?.message} focus={!failure?.form}/>
    {template === null && <Alert message="Die Schichtvorlage ist in diesem Einsatz nicht verfügbar."/>}
    {template && <p>Vorlage „{template.title}“ übernommen. Gib Beginn und Ende des neuen Entwurfs ein.</p>}
    {source && <p>Herkunft: {templateEventLabel(source)} · Schicht {template?.id}</p>}
    {choices ? <TemplateSelector event={event} choices={choices} timezone={timezone} filters={filters}/> : <>
      {template && <p><a href={shiftTemplateLink(event.id,filters)}>Ohne Vorlage fortfahren</a></p>}
      {hasOtherTemplates && <p><a href={shiftTemplateLink(event.id,filters,{ vorlageWaehlen:'1' })}>
        Vorlage aus anderem Einsatz wählen</a></p>}
      <Form action="/dispo/schicht"><Hidden name="event" value={event.id}/>
      <Hidden name="shiftAttempt" value={valueOf(failure?.form, 'shiftAttempt', attempt)}/>
      <Hidden name="formContext" value={formContext}/>
      <ShiftFields timezone={timezone} form={form} failure={failure}/>
      <Submit>Schichtentwurf speichern</Submit></Form></>}</details>;
}

function ShiftFields({ timezone, form, failure }: { timezone: string; form?: FormData; failure?: ShiftFormFailure }) {
  const error = (field: string) => failure?.field === field ? failure.message : undefined;
  const timeErrors = failure?.timeErrors;
  return <>
      <Field title="Schichtname" error={error('title')}>{control => <input {...control} name="title" required maxLength={120}
        autoFocus={Boolean(error('title'))} defaultValue={valueOf(form,'title')}/>}</Field>
      <div className="form-grid">
        <ShiftTimeField name="starts" label="Beginn" choiceLabel="Vorkommen für den Beginn" timezone={timezone}
          form={form} error={timeErrors?.starts} focus={Boolean(timeErrors?.starts)}/>
        <ShiftTimeField name="ends" label="Ende" choiceLabel="Vorkommen für das Ende" timezone={timezone}
          form={form} error={timeErrors?.ends} focus={Boolean(!timeErrors?.starts && timeErrors?.ends)}/>
      </div>
      <p className="muted">Zeitzone: {timezone}</p><div className="form-grid">
        <Field title="Plätze" error={error('slots')}>{control => <input {...control} name="slots" type="number" min={1} max={999} required
          autoFocus={Boolean(error('slots'))} defaultValue={valueOf(form,'slots','1')}/>}</Field>
        <Field title="Vergütung pro Person in Euro" error={error('pay')}>{control => <input {...control} name="pay" inputMode="decimal"
          maxLength={10} required autoFocus={Boolean(error('pay'))} defaultValue={valueOf(form,'pay')}/>}</Field></div>
      <Field title="Vor Bewerbung nötig (eine Qualifikation pro Zeile)" error={error('apply')}>{control => <textarea {...control}
        name="apply" data-error-line={error('apply') ? failure?.line : undefined} maxLength={Math.max(2000, valueOf(form,'apply').length)} autoFocus={Boolean(error('apply'))} defaultValue={valueOf(form,'apply')}/>}</Field>
      <Field title="Vor Einteilung nötig (eine Qualifikation pro Zeile)" error={error('assign')}>{control => <textarea {...control}
        name="assign" data-error-line={error('assign') ? failure?.line : undefined} maxLength={Math.max(2000, valueOf(form,'assign').length)} autoFocus={Boolean(error('assign'))} defaultValue={valueOf(form,'assign')}/>}</Field>
      <Field title="Pflichtfragen (eine Frage pro Zeile)" hint="Bis zu zehn Fragen mit je 200 Zeichen." error={error('questions')}>
        {control => <textarea {...control} name="questions"
          autoFocus={Boolean(error('questions'))} defaultValue={valueOf(form,'questions')}/>}</Field>
    </>;
}

function copyDraftFields(shift: TemplateShift) {
  const form = new FormData();
  form.set('title', shift.title);
  form.set('slots', String(shift.slots));
  form.set('pay', (shift.cents / 100).toFixed(2).replace('.', ','));
  const requirements = JSON.parse(shift.requirements) as Requirement[];
  for (const timing of ['apply', 'assign'] as const) {
    form.set(timing, requirements.filter(requirement => requirement.timing === timing).map(requirement => requirement.name).join('\n'));
  }
  form.set('questions', (JSON.parse(shift.questions) as string[]).join('\n'));
  return form;
}

function storedDraftValues(shift: Shift, timezone: string) {
  const form = copyDraftFields(shift);
  for (const field of ['starts', 'ends'] as const) {
    const stored = storedLocalTime(shift[field], timezone);
    form.set(field, stored.minute);
    if (stored.choice) form.set(field + 'Choice', stored.choice);
  }
  return form;
}

export function EditDraft({ shift, timezone, formContext, failure }: { shift: Shift; timezone: string; formContext: string; failure?: ShiftFormFailure }) {
  return <details open={Boolean(failure)}><summary>Schichtentwurf bearbeiten</summary>
    <Form action="/dispo/schicht-bearbeiten"><Hidden name="shift" value={shift.id}/><Hidden name="revision" value={shift.placement_revision}/>
      <Hidden name="formContext" value={formContext}/>
      <ShiftFields timezone={timezone} form={failure?.form ?? storedDraftValues(shift, timezone)} failure={failure}/>
      <Submit>Änderungen speichern</Submit></Form></details>;
}
