import { isCalendarDate } from '../server/calendar';
import { Field, Submit } from './ui';

export function readOfferFilters(query: URLSearchParams) {
  const date = query.get('schichttag');
  const day = date && isCalendarDate(date) ? date : undefined;
  const location = locationFilterValue(query.get('ort') ?? '') || undefined;
  return { day, location, invalidDay: Boolean(date && !day) };
}

export function locationFilterValue(location: string) {
  return location.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '');
}

export function offerFilterQuery(day?: string, location?: string) {
  const query = new URLSearchParams();
  if (day) query.set('schichttag', day);
  if (location) query.set('ort', location);
  return query.size ? '?' + query.toString() : '';
}

export function OfferFilters({ day, location, invalidDay, locations, timezone }: ReturnType<typeof readOfferFilters> & {
  locations: string[];
  timezone: string;
}) {
  return <form method="get" action="/#schichten">
    <Field title="Schichttag" hint={`Termine in ${timezone}`} error={invalidDay ? 'Gib ein gültiges Datum ein.' : undefined}>
      {control => <input {...control} type="date" name="schichttag" defaultValue={day} autoFocus={invalidDay}/>}
    </Field>
    {locations.length > 0 && <Field title="Einsatzort">
      {control => <select {...control} name="ort" defaultValue={locations.includes(location ?? '') ? location : ''}>
        <option value="">Alle Einsatzorte</option>
        {locations.map(place => <option key={place} value={place}>{place}</option>)}
      </select>}
    </Field>}
    <Submit>Schichten filtern</Submit>
    {(day || invalidDay) && <p><a href={`/${offerFilterQuery(undefined, location)}#schichten`}>Tagesfilter zurücksetzen</a></p>}
    {location && <p><a href={`/${offerFilterQuery(day)}#schichten`}>Ortsfilter zurücksetzen</a></p>}
  </form>;
}
