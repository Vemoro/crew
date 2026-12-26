import { readStaffFilters, staffFilterQuery } from '../server/staff-filters';
import type { Shift } from '../server/planning';
import { Field, Hidden, Submit } from './ui';

export function readAdminFilters(params?: URLSearchParams) {
  return { ...readStaffFilters(params), eventQuery: params?.get('einsatzsuche')?.trim()
    .slice(0,250).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() ?? '', onlyFree: params?.get('plaetze') === 'frei' };
}

export type AdminFilters = ReturnType<typeof readAdminFilters>;

function filterPath(entries: [string, string][]) {
  const query = new URLSearchParams(entries.filter(([, value]) => value)).toString();
  return `/dispo${query ? `?${query}` : ''}`;
}

function staffParameters(filters: AdminFilters): [string, string][] {
  return [...new URLSearchParams(staffFilterQuery(filters))];
}

function eventParameters({ eventQuery, onlyFree }: AdminFilters): [string, string][] {
  return [['einsatzsuche', eventQuery], ['plaetze', onlyFree ? 'frei' : '']];
}

export function hasFreePlaces(shift: Shift & { starts_in_future: boolean }) {
  return shift.starts_in_future && !shift.cancelled_at &&
    (shift.visibility === 'pool' || shift.visibility === 'invite') && shift.filled < shift.slots;
}

export function adminFilterParameters(filters: AdminFilters): [string, string][] {
  const entries = [...staffParameters(filters), ...eventParameters(filters)];
  return entries.filter(([, value]) => value !== '');
}

export function adminSectionsPath(filters: AdminFilters, extra: [string, string][] = []) {
  return filterPath([...adminFilterParameters(filters), ...extra]);
}

export function StaffFilters({ qualificationError, ...filters }: AdminFilters & {
  qualificationError?: string;
}) {
  const { query, status, proofPending, qualification } = filters;
  const preserved = eventParameters(filters);
  return <form method="get" action="/dispo#personal">
    {preserved.map(([name, value]) => value && <Hidden key={name} name={name} value={value}/>)}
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
      href={`${filterPath(preserved)}#personal`}>Filter zurücksetzen</a></p>}
  </form>;
}

export function EventFilter(filters: AdminFilters) {
  const { eventQuery, onlyFree } = filters;
  const preserved = staffParameters(filters);
  return <><form method="get" action="/dispo#einsaetze">
    {preserved.map(([name, value]) => value && <Hidden key={name} name={name} value={value}/>)}
    {onlyFree && <Hidden name="plaetze" value="frei"/>}
    <Field title="Einsatzname, Ort oder Referenz">{control =>
      <input {...control} type="search" name="einsatzsuche" maxLength={250} defaultValue={eventQuery}/>}</Field>
    <Submit>Einsätze suchen</Submit>{eventQuery && <p><a
      href={`${adminSectionsPath({ ...filters, eventQuery: '' })}#einsaetze`}>Einsatzsuche zurücksetzen</a></p>}
  </form><p>{onlyFree && 'Anzeige: Künftige veröffentlichte Schichten mit freien Plätzen. '}
    <a href={`${adminSectionsPath({ ...filters, onlyFree: !onlyFree })}#einsaetze`}>
      {onlyFree ? 'Alle Schichten anzeigen' : 'Nur Schichten mit freien Plätzen'}</a></p></>;
}
