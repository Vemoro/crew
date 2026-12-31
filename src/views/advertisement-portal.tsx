import type { PortalRecord } from '../server/advertisement-portals';
import { AdvertisementContent } from './advertisement-approval';
import { Box, Confirmation, Field, Form, Hidden, Submit, date, valueOf } from './ui';

export function AdvertisementTransmissionForm({ shift, approval, previous, context, failure }: {
  shift: number; approval: string; previous: number; context: string; failure?: { message?: string; form?: FormData };
}) {
  return <Form action={`/dispo/anzeigenentwurf/${shift}`}>
    <Hidden name="formContext" value={context}/><Hidden name="advertisementAction" value="portal-record"/>
    <Hidden name="approval" value={approval}/><Hidden name="previousPortal" value={previous}/>
    <Field title="Externe Anzeigenreferenz" hint="Erfasse die Referenz nach der manuellen Weitergabe." error={failure?.message}>{control =>
      <input {...control} name="portalReference" maxLength={200} aria-required="true"
        defaultValue={valueOf(failure?.form, 'portalReference')} autoFocus={Boolean(failure?.message)}/>}</Field>
    <Submit>Übermittlung vermerken</Submit>
  </Form>;
}

function PortalFields({ portal, context, operation }: { portal: PortalRecord; context: string; operation: string }) {
  return <><Hidden name="formContext" value={context}/><Hidden name="advertisementAction" value={operation}/>
    <Hidden name="portal" value={portal.id}/><Hidden name="portalRevision" value={portal.revision}/></>;
}

function PortalActions({ portal, shift, context }: { portal: PortalRecord; shift: number; context: string }) {
  const action = `/dispo/anzeigenentwurf/${shift}`;
  const name = `${portal.channel} · ${portal.reference}`;
  return <>
    {portal.state === 'submitted' && <Confirmation id={`portal-public-${portal.id}`} toggle="Sichtbarkeit bestätigen"
      title="Sichtbarkeit bestätigen?" toggleLabel={`Sichtbarkeit bestätigen: ${name}`} action={action}
      submit="Sichtbarkeit bestätigen" danger={false} descriptionId={`portal-public-${portal.id}-details`}
      detail={<div id={`portal-public-${portal.id}-details`}><p><strong>{name}</strong></p>
        <p>Bestätige, dass die sichtbaren Angaben mit der übertragenen Fassung übereinstimmen. Crew speichert den bestätigten Portalstatus.</p></div>}>
      <PortalFields portal={portal} context={context} operation="portal-public"/>
    </Confirmation>}
    <Confirmation id={`portal-close-${portal.id}`} toggle="Deaktivierung bestätigen" title="Deaktivierung bestätigen?"
      toggleLabel={`Deaktivierung bestätigen: ${name}`} action={action} submit="Schließung bestätigen"
      descriptionId={`portal-close-${portal.id}-details`}
      detail={<div id={`portal-close-${portal.id}-details`}><p><strong>{name}</strong></p>
        <p>Bestätige erst, wenn die Anzeige im Portal deaktiviert und ihre öffentliche Ansicht geprüft ist.</p></div>}>
      <PortalFields portal={portal} context={context} operation="portal-close-public"/>
    </Confirmation>
    {portal.state === 'submitted' && <Confirmation id={`portal-moderation-${portal.id}`} toggle="Rückzug aus Moderation bestätigen"
      title="Rückzug aus Moderation bestätigen?" toggleLabel={`Rückzug aus Moderation bestätigen: ${name}`} action={action} submit="Schließung bestätigen"
      descriptionId={`portal-moderation-${portal.id}-details`}
      detail={<div id={`portal-moderation-${portal.id}-details`}><p><strong>{name}</strong></p>
        <p>Bestätige erst, wenn das Portal den Rückzug oder Abbruch der Moderation bestätigt hat.</p></div>}>
      <PortalFields portal={portal} context={context} operation="portal-close-moderation"/>
    </Confirmation>}
  </>;
}

export function AdvertisementPortalHistory({ portals, shift, context, timezone, eligible }: {
  portals: PortalRecord[]; shift: number; context: string; timezone: string; eligible: boolean;
}) {
  if (!portals.length) return null;
  return <Box title="Portalstatus"><ul className="items">
    {portals.map(portal => <li key={portal.id}><details>
      <summary>{portal.channel} · {portal.reference} · {portal.state === 'closed' ? 'Geschlossen bestätigt'
        : portal.state === 'public' ? 'Sichtbarkeit bestätigt' : 'Übermittelt · Sichtprüfung offen'}
        {portal.state !== 'closed' && !eligible && ' · Schließung ausstehend'}</summary>
      <p>Übermittlung erfasst am {date(portal.recorded_at, timezone)}</p>
      {portal.state !== 'submitted' && <p>Letzte Bestätigung am {date(portal.updated_at, timezone)}</p>}
      {portal.closure && <p>{portal.closure === 'deactivated' ? 'Deaktivierung und öffentliche Ansicht geprüft.'
        : 'Rückzug oder Abbruch der Moderation bestätigt.'}</p>}
      <AdvertisementContent snapshot={portal.snapshot}/>
      {portal.state !== 'closed' && <PortalActions portal={portal} shift={shift} context={context}/>}
    </details></li>)}
  </ul></Box>;
}
