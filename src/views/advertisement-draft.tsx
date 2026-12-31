import { planningShiftPath } from '../planning-links';
import { advertisementSnapshot, type advertisementState } from '../server/advertisement-approvals';
import type { Person } from '../server/auth';
import { AdvertisementApprovalHistory, AdvertisementContent, type ApprovalHistory } from './advertisement-approval';
import { AdvertisementPortalHistory, AdvertisementTransmissionForm } from './advertisement-portal';
import { PublicAdvertisementControl } from './public-advertisement';
import { Alert, Box, Field, Form, Hidden, Submit, date, page, valueOf } from './ui';

type DraftView = NonNullable<Awaited<ReturnType<typeof advertisementState>>>;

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

export function advertisementDraftView(user: Person, shift: number, { entry, history, portals, publicLinks }: DraftView, timezone: string, context: string,
  failure?: { message: string; field?: string; form?: FormData; channel?: string }) {
  const { draft, eligible } = entry;
  const snapshot = advertisementSnapshot(entry, timezone);
  const recorded = new Set(portals.map(portal => portal.approval));
  const latest = new Map([...portals].reverse().map(portal => [portal.channel_key, portal]));
  const linksByChannel = new Map([...publicLinks].reverse().map(link => [link.channel_key, link]));
  const linksByApproval = new Map([...publicLinks].reverse().map(link => [link.approval, link]));
  const canRecord = (approval: ApprovalHistory[number]) =>
    !recorded.has(approval.attempt) && (!latest.has(approval.channel_key) || latest.get(approval.channel_key)?.state === 'closed');
  const failedApproval = failure?.field === 'portalReference' ? failure.form?.get('approval') : undefined;
  const showError = !failure?.field || failure.field === 'portalReference' &&
    !history.some(approval => approval.attempt === failedApproval && canRecord(approval));
  return page({ user, formContext: context, title: 'Anzeigenentwurf', children: <>
    <a href={eligible ? `/dispo#shift-${shift}` : planningShiftPath(shift)}>Zur Schicht</a>
    <h1>Anzeigenentwurf</h1>
    <p>{entry.shift_title} (Schicht #{shift}) · {date(entry.starts, timezone)} bis {date(entry.ends, timezone)}</p>
    <Alert message={showError ? failure?.message : undefined} focus={Boolean(failure && showError)}/>
    {!eligible && <p>Diese Schicht ist derzeit für eine Anzeige ungeeignet. Gespeicherte Angaben bleiben lesbar.</p>}
    {snapshot && <Box title="Vorschau der gespeicherten Fassung">
      <AdvertisementContent snapshot={snapshot}/>
      {eligible && <Form action={`/dispo/anzeigenentwurf/${shift}`}>
        <Hidden name="formContext" value={context}/><Hidden name="advertisementAction" value="review"/>
        <Field title="Kanal für die Weitergabe" error={failure?.field === 'channel' ? failure.message : undefined}>{control =>
          <input {...control} name="channel" maxLength={100} aria-required="true" defaultValue={failure?.channel}
            autoFocus={failure?.field === 'channel'}/>}</Field>
        <Submit>Freigabe prüfen</Submit>
      </Form>}
    </Box>}
    <AdvertisementPortalHistory portals={portals} shift={shift} context={context} timezone={timezone} eligible={eligible}/>
    <AdvertisementApprovalHistory history={history} timezone={timezone} openAttempt={failedApproval} transmission={approval => {
      return <>
        <PublicAdvertisementControl approval={approval} ownLink={linksByApproval.get(approval.attempt)}
          link={linksByChannel.get(approval.channel_key)} shift={shift} context={context}/>
        {canRecord(approval) && <AdvertisementTransmissionForm shift={shift} approval={approval.attempt}
          previous={latest.get(approval.channel_key)?.id ?? 0} context={context}
          failure={failedApproval === approval.attempt ? failure : undefined}/>}
      </>;
    }}/>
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
