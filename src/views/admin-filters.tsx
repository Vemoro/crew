import { Field, Hidden, Submit } from './ui';

export function readAdminFilters(params?: URLSearchParams) {
  const requestedStatus = params?.get('status');
  return {
    query: params?.get('suche')?.trim().slice(0,254) ?? '',
    status: requestedStatus === 'pending' || requestedStatus === 'active' ? requestedStatus : '',
    proofPending: params?.get('nachweisstatus') === 'in-pruefung',
    eventQuery: params?.get('einsatzsuche')?.trim().slice(0,250) ?? '',
  };
}

type AdminFilters = ReturnType<typeof readAdminFilters>;

function filterDestination(entries: [string, string][], section: string) {
  const query = new URLSearchParams(entries.filter(([, value]) => value)).toString();
  return `/dispo${query ? `?${query}` : ''}#${section}`;
}

export function StaffFilters({ query, status, proofPending, eventQuery }: AdminFilters) {
  return <form method="get" action="/dispo#personal">
    {eventQuery && <Hidden name="einsatzsuche" value={eventQuery}/>}
    <div className="form-grid">
      <Field title="Name oder E-Mail-Adresse">{control => <input {...control} type="search" name="suche" maxLength={254} defaultValue={query}/>}</Field>
      <Field title="Bewerbungsstatus">{control => <select {...control} name="status" defaultValue={status}>
        <option value="">Alle Personen</option><option value="pending">Bewerbungen in Prüfung</option><option value="active">Aktive Poolmitglieder</option>
      </select>}</Field>
      <Field title="Nachweisaufgaben">{control => <select {...control} name="nachweisstatus" defaultValue={proofPending ? 'in-pruefung' : ''}>
        <option value="">Alle Nachweisstände</option><option value="in-pruefung">Nachweis in Prüfung</option>
      </select>}</Field>
    </div>
    <Submit>Personal filtern</Submit>{(query || status || proofPending) && <p><a
      href={filterDestination([['einsatzsuche', eventQuery]], 'personal')}>Filter zurücksetzen</a></p>}
  </form>;
}

export function EventFilter({ query, status, proofPending, eventQuery }: AdminFilters) {
  const staffParameters: [string, string][] = [['suche', query], ['status', status], ['nachweisstatus', proofPending ? 'in-pruefung' : '']];
  return <form method="get" action="/dispo#einsaetze">
    {staffParameters.map(([name, value]) => value && <Hidden key={name} name={name} value={value}/>)}
    <Field title="Einsatzname, Ort oder Referenz">{control =>
      <input {...control} type="search" name="einsatzsuche" maxLength={250} defaultValue={eventQuery}/>}</Field>
    <Submit>Einsätze suchen</Submit>{eventQuery && <p><a
      href={filterDestination(staffParameters, 'einsaetze')}>Einsatzsuche zurücksetzen</a></p>}
  </form>;
}
