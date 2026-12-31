import type { advertisementDraft } from '../server/advertisement-drafts';
import { planningShiftPath } from '../planning-links';
import type { Person } from '../server/auth';
import { Alert, Box, Field, Form, Hidden, Submit, date, page, valueOf } from './ui';

type DraftView = NonNullable<Awaited<ReturnType<typeof advertisementDraft>>>;

const fields = [
  { name: 'title', label: 'Anzeigentitel', max: 120 },
  { name: 'work', label: 'Rolle und Aufgaben', max: 2000, multiline: true },
  { name: 'requirements', label: 'Anforderungen (optional)', max: 1000, multiline: true, optional: true },
  { name: 'location', label: 'Öffentlicher Ort', max: 180 },
  { name: 'compensation', label: 'Vergütung', max: 200 },
] as const;

function AdvertisementField({ field, value, error }: { field: typeof fields[number]; value: string; error?: string }) {
  if ('multiline' in field) return <Field title={field.label} error={error}>{control =>
    <textarea {...control} name={field.name} maxLength={field.max} aria-required={!('optional' in field) || undefined}
      defaultValue={value} autoFocus={Boolean(error)}/>}</Field>;
  return <Field title={field.label} error={error}>{control =>
    <input {...control} name={field.name} maxLength={field.max} aria-required="true"
      defaultValue={value} autoFocus={Boolean(error)}/>}</Field>;
}

export function advertisementDraftView(user: Person, shift: number, entry: DraftView, timezone: string, context: string,
  failure?: { message: string; field?: string; form?: FormData }) {
  const { draft, eligible } = entry;
  return page({ user, formContext: context, title: 'Anzeigenentwurf', children: <>
    <a href={eligible ? `/dispo#shift-${shift}` : planningShiftPath(shift)}>Zur Schicht</a>
    <h1>Anzeigenentwurf</h1>
    <p>{entry.shift_title} (Schicht #{shift}) · {date(entry.starts, timezone)} bis {date(entry.ends, timezone)}</p>
    <Alert message={failure?.field ? undefined : failure?.message} focus={Boolean(failure && !failure.field)}/>
    {!eligible && <p>Diese Schicht ist derzeit für eine Anzeige ungeeignet. Gespeicherte Angaben bleiben lesbar.</p>}
    {draft && <Box title="Vorschau der gespeicherten Fassung">
      <h3>{draft.title}</h3>
      <p className="preserve">{draft.work}</p>
      {draft.requirements && <p className="preserve">{draft.requirements}</p>}
      <p>{draft.location} · {date(entry.starts, timezone)} bis {date(entry.ends, timezone)}</p>
      <p>Freie Plätze: {entry.available}</p>
      <p>{draft.compensation}</p>
    </Box>}
    {eligible && <Box title={draft ? 'Entwurf bearbeiten' : 'Entwurf erstellen'}>
      <p>Erfasse hier die Angaben, die in der Anzeige stehen sollen. Termin und freie Plätze stammen aus der Schicht.</p>
      <Form action={`/dispo/anzeigenentwurf/${shift}`}>
        <Hidden name="formContext" value={context}/>
        <Hidden name="revision" value={draft?.revision ?? 0}/>
        {fields.map(field => <AdvertisementField key={field.name} field={field}
          value={valueOf(failure?.form, field.name, draft?.[field.name])}
          error={failure?.field === field.name ? failure.message : undefined}/>)}
        <Submit>Entwurf speichern</Submit>
      </Form>
    </Box>}
  </> });
}
