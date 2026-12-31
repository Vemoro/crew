import type { OverviewShift } from '../server/planning';
import { eventSearchLimit, staffFilterPath, type readStaffFilters } from '../server/staff-filters';
import { Field, Hidden, Submit } from './ui';

export function planningPath(staffQuery: string, onlyFree = false) {
  const params = new URLSearchParams(staffQuery);
  if (onlyFree) params.set('plaetze','frei');
  return params.size ? `/dispo?${params}` : '/dispo';
}

export function withEventSearch(staffQuery: string, eventQuery: string) {
  const params = new URLSearchParams(staffQuery);
  if (eventQuery) params.set('einsatzsuche',eventQuery);
  return params.toString();
}

export function hasFreePlaces(shift: OverviewShift) {
  return shift.starts_in_future && !shift.cancelled_at &&
    (shift.visibility === 'pool' || shift.visibility === 'invite') && shift.filled < shift.slots;
}

export function FreePlaceFilter({ staffQuery, onlyFree }: { staffQuery: string; onlyFree: boolean }) {
  return <p>{onlyFree && 'Anzeige: Künftige veröffentlichte Schichten mit freien Plätzen. '}
    <a href={`${planningPath(staffQuery, !onlyFree)}#einsaetze`}>
      {onlyFree ? 'Alle Schichten anzeigen' : 'Nur Schichten mit freien Plätzen'}</a></p>;
}

export function EventSearch({ eventQuery, staffQuery, onlyFree }: { eventQuery: string; staffQuery: string; onlyFree: boolean }) {
  return <form method="get" action="/dispo#einsaetze">
    {[...new URLSearchParams(staffQuery)].map(([name,value]) => <Hidden key={name} name={name} value={value}/>)}
    {onlyFree && <Hidden name="plaetze" value="frei"/>}
    <Field title="Einsatzname, Ort oder Referenz">{control =>
      <input {...control} type="search" name="einsatzsuche" maxLength={eventSearchLimit} defaultValue={eventQuery}/>}
    </Field>
    <Submit>Einsätze suchen</Submit>
    {eventQuery && <p><a href={`${planningPath(staffQuery,onlyFree)}#einsaetze`}>Einsatzsuche zurücksetzen</a></p>}
  </form>;
}

export function StaffFilters({ query, status, proofPending, qualification, onlyFree, qualificationError, eventQuery }: ReturnType<typeof readStaffFilters> & {
  onlyFree: boolean; qualificationError?: string; eventQuery: string;
}) {
  return <form method="post" action={staffFilterPath}>
    {onlyFree && <Hidden name="plaetze" value="frei"/>}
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
      href={`${planningPath(withEventSearch('',eventQuery), onlyFree)}#personal`}>Filter zurücksetzen</a></p>}
  </form>;
}
