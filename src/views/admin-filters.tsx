import { readStaffFilters, staffFilterQuery } from '../server/staff-filters';
import { Field, Hidden, Submit } from './ui';

export function readAdminFilters(params?: URLSearchParams) {
  return { ...readStaffFilters(params), eventQuery: params?.get('einsatzsuche')?.trim()
    .slice(0,250).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() ?? '' };
}

export type AdminFilters = ReturnType<typeof readAdminFilters>;

function filterPath(entries: [string, string][]) {
  const query = new URLSearchParams(entries.filter(([, value]) => value)).toString();
  return `/dispo${query ? `?${query}` : ''}`;
}

function staffParameters(filters: AdminFilters): [string, string][] {
  return [...new URLSearchParams(staffFilterQuery(filters))];
}

export function adminFilterParameters(filters: AdminFilters): [string, string][] {
  const entries: [string, string][] = [...staffParameters(filters), ['einsatzsuche', filters.eventQuery]];
  return entries.filter(([, value]) => value !== '');
}

export function adminSectionsPath(filters: AdminFilters, extra: [string, string][] = []) {
  return filterPath([...adminFilterParameters(filters), ...extra]);
}

export function StaffFilters({ query, status, proofPending, qualification, eventQuery, qualificationError }: AdminFilters & {
  qualificationError?: string;
}) {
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
      <Field title="Geprüfte Qualifikation" hint="Genaue Bezeichnung eines heute gültigen Nachweises." error={qualificationError}>{control =>
        <input {...control} type="search" name="qualifikation" defaultValue={qualification}
          autoFocus={Boolean(qualificationError)} data-error-focus={qualificationError ? true : undefined}/>}</Field>
    </div>
    <Submit>Personal filtern</Submit>{(query || status || proofPending || qualification) && <p><a
      href={`${filterPath([['einsatzsuche', eventQuery]])}#personal`}>Filter zurücksetzen</a></p>}
  </form>;
}

export function EventFilter(filters: AdminFilters) {
  const { eventQuery } = filters;
  const preserved = staffParameters(filters);
  return <form method="get" action="/dispo#einsaetze">
    {preserved.map(([name, value]) => value && <Hidden key={name} name={name} value={value}/>)}
    <Field title="Einsatzname, Ort oder Referenz">{control =>
      <input {...control} type="search" name="einsatzsuche" maxLength={250} defaultValue={eventQuery}/>}</Field>
    <Submit>Einsätze suchen</Submit>{eventQuery && <p><a
      href={`${filterPath(preserved)}#einsaetze`}>Einsatzsuche zurücksetzen</a></p>}
  </form>;
}
