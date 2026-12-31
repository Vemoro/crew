import { publicAdvertisementPath, type PublicAdvertisementEntry, type readPublicAdvertisement } from '../server/public-advertisements';
import type { ApprovalHistory } from './advertisement-approval';
import { Box, Confirmation, Hidden, date, page } from './ui';

export function PublicAdvertisementControl({ approval, ownLink, link, shift, context }: {
  approval: ApprovalHistory[number]; ownLink?: PublicAdvertisementEntry; link?: PublicAdvertisementEntry; shift: number; context: string;
}) {
  const { attempt, channel } = approval;
  const action = `/dispo/anzeigenentwurf/${shift}`;
  const canPublish = approval.latest && !approval.changed && approval.eligible && !ownLink?.active;
  const publishLabel = link?.active ? 'Öffentlichen Crew-Link ersetzen' : 'Öffentlichen Crew-Link bereitstellen';
  const withdrawId = `withdraw-public-${attempt}`;
  const publishId = `publish-public-${attempt}`;
  return <>
    {ownLink && <p>{ownLink.active
      ? <a href={publicAdvertisementPath(ownLink.reference)}>Öffentlichen Crew-Link für {channel} öffnen</a>
      : 'Öffentlicher Crew-Link geschlossen'}</p>}
    {ownLink?.active && <Confirmation id={withdrawId} descriptionId={`${withdrawId}-detail`} action={action} title="Öffentlichen Crew-Link zurückziehen?"
      toggle="Crew-Link zurückziehen" toggleLabel={`Crew-Link für ${channel} zurückziehen`} submit="Link zurückziehen"
      detail={<p id={`${withdrawId}-detail`}>Der bisherige Link zu {channel} bleibt dauerhaft geschlossen.</p>}>
      <Hidden name="formContext" value={context}/><Hidden name="advertisementAction" value="withdraw-public-link"/>
      <Hidden name="entry" value={ownLink.id}/>
    </Confirmation>}
    {canPublish && <Confirmation id={publishId} descriptionId={`${publishId}-detail`} action={action} title={`${publishLabel}?`}
      toggle={publishLabel} toggleLabel={`${publishLabel}: ${channel}`} submit={link?.active ? 'Link ersetzen' : 'Link bereitstellen'}
      danger={Boolean(link?.active)}
      detail={<p id={`${publishId}-detail`}>Wer den Link erhält, kann diese Fassung ohne Anmeldung lesen.
        {link?.active && ' Der bisherige Link bleibt dauerhaft geschlossen.'}</p>}>
      <Hidden name="formContext" value={context}/><Hidden name="advertisementAction" value="publish-public-link"/>
      <Hidden name="approval" value={attempt}/><Hidden name="previousLink" value={link?.id ?? 0}/>
      <Hidden name="previousLinkActive" value={String(Boolean(link?.active))}/>
    </Confirmation>}
  </>;
}

export function publicAdvertisementView(entry: Awaited<ReturnType<typeof readPublicAdvertisement>>, application?: { action: string; registrationOpen: boolean }) {
  const snapshot = entry?.snapshot;
  const title = snapshot?.title ?? (entry ? 'Anzeige geschlossen' : 'Anzeige nicht verfügbar');
  return page({ title: 'Anzeige', registrationOpen: false, children: <>
    {snapshot && <noscript><section className="narrow"><h1>Anzeige öffnen</h1>
      <p>Aktiviere JavaScript und lade die Seite erneut, um die aktuelle Anzeige zu sehen.</p>
    </section></noscript>}
    <section className="narrow" hidden={Boolean(snapshot)} data-public-advertisement={snapshot ? '' : undefined}>
      <h1>{title}</h1>
      {snapshot ? <>
        <p>{snapshot.location} · {date(snapshot.starts, snapshot.timezone)} bis {date(snapshot.ends, snapshot.timezone)}</p>
        <Box title="Aufgaben"><p className="preserve">{snapshot.work}</p></Box>
        {snapshot.requirements && <Box title="Anforderungen"><p className="preserve">{snapshot.requirements}</p></Box>}
        <Box title="Vergütung und Bedarf"><p>{snapshot.compensation}</p><p>Freie Plätze bei der Freigabe: {snapshot.available}</p></Box>
      {application && <><p><a className="planning-link" href={application.action}>Zur Schichtbewerbung</a></p>
        {application.registrationOpen && <p><a className="planning-link" href="/registrieren">Für den Personalpool bewerben</a></p>}</>}
      </> : <p>{entry ? 'Diese Anzeige ist geschlossen. Über diesen Link ist die Schicht nicht mehr verfügbar.'
        : 'Zu diesem Link ist keine Anzeige verfügbar.'}</p>}
    </section></> });
}
