import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { qualificationName } from './inputs';

export const staffFilterPath = '/dispo';
const staffFilterRedirectLimit = 2700;

// Ältere Eingaben wurden vor der Normalisierung begrenzt und können gespeichert deutlich länger sein.
const qualificationSearchLimit = 2000;
const filterTransportLimit = 21_000;
export const eventSearchLimit = 250;

export function readEventSearch(value: FormDataEntryValue | null | undefined) {
  return typeof value === 'string' ? value.trim().slice(0,eventSearchLimit).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() : '';
}

function unpackStaffFilters(encoded: string | null | undefined) {
  if (!encoded || encoded.length > staffFilterRedirectLimit || !/^[A-Za-z0-9_-]+$/.test(encoded)) return;
  try {
    const value = inflateRawSync(Buffer.from(encoded, 'base64url'), { maxOutputLength: filterTransportLimit }).toString('utf8');
    const values: unknown = JSON.parse(value);
    if (Array.isArray(values) && values.length === 4 && values.every(value => typeof value === 'string')) {
      const [suche, status, nachweisstatus, qualifikation] = values;
      return new URLSearchParams({ suche, status, nachweisstatus, qualifikation });
    }
  } catch { /* Invalid navigation state carries no filter. */ }
}

export function readStaffFilters(params?: Pick<URLSearchParams, 'get'> | FormData) {
  const packed = params?.get('personalwerte');
  const source = unpackStaffFilters(typeof packed === 'string' ? packed : undefined) ?? params;
  const name = source?.get('suche');
  const query = typeof name === 'string' ? name.trim().slice(0,254).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() : '';
  const label = source?.get('qualifikation');
  const qualification = typeof label === 'string' ? label.trim().slice(0,qualificationSearchLimit + 1) : '';
  const requestedStatus = source?.get('status');
  const status = requestedStatus === 'pending' || requestedStatus === 'active' ? requestedStatus : '';
  return { query, status, proofPending: source?.get('nachweisstatus') === 'in-pruefung', qualification };
}

export function staffFilterQuery({ query, status, proofPending, qualification }: ReturnType<typeof readStaffFilters>) {
  const proof = proofPending ? 'in-pruefung' : '';
  const params = new URLSearchParams();
  if (query) params.set('suche',query);
  if (status) params.set('status',status);
  if (proof) params.set('nachweisstatus',proof);
  if (qualification) params.set('qualifikation',qualification);
  const search = params.toString();
  if (search.length <= 1500) return search;
  // Der Rückweg aus der Nachweisprüfung trägt den Filter in einem zweiten URL-Parameter.
  const packed = deflateRawSync(JSON.stringify([query, status, proof, qualification])).toString('base64url');
  return `personalwerte=${packed}`;
}

export function prepareStaffFilters(params?: Pick<URLSearchParams, 'get'> | FormData) {
  const filters = readStaffFilters(params);
  const { qualification } = filters;
  const requested = staffFilterQuery(filters);
  const qualificationError = qualification.length > qualificationSearchLimit || requested.length > staffFilterRedirectLimit
    ? 'Die Suchangabe ist zu lang. Kürze die Suchangabe.'
    : qualification.includes('\0') ? 'Prüfe die Qualifikationsbezeichnung.' : undefined;
  const qualificationKey = qualificationError ? null : qualificationName(qualification);
  // Ein kopierter Altschlüssel bleibt auch bei abweichender heutiger Normalisierung suchbar.
  const originalKey = qualificationError ? null : qualification;
  const listFilter = qualificationError ? staffFilterQuery({ ...filters, qualification: '' }) : requested;
  return { filters, qualificationError, qualificationKey, originalKey, listFilter };
}

export function staffFilterSubmission(form: FormData) {
  const filters = readStaffFilters(form);
  const search = staffFilterQuery(filters);
  const tooLong = search.length > staffFilterRedirectLimit;
  const params = tooLong ? new URLSearchParams({
    suche: filters.query, status: filters.status, nachweisstatus: filters.proofPending ? 'in-pruefung' : '',
    qualifikation: filters.qualification,
  }) : new URLSearchParams(search);
  if (form.get('plaetze') === 'frei') params.set('plaetze','frei');
  const eventQuery = readEventSearch(form.get('einsatzsuche'));
  if (eventQuery) params.set('einsatzsuche',eventQuery);
  return { params, location: tooLong || params.toString().length > staffFilterRedirectLimit
    ? undefined : `${staffFilterPath}${params.size ? '?' + params : ''}#personal` };
}

export function reviewStaffFilter(value: FormDataEntryValue | null | undefined) {
  if (typeof value !== 'string' || value.length > filterTransportLimit) return '';
  const source = new URLSearchParams(value);
  const filters = new URLSearchParams(prepareStaffFilters(source).listFilter);
  if (source.get('plaetze') === 'frei') filters.set('plaetze','frei');
  const eventQuery = readEventSearch(source.get('einsatzsuche'));
  if (eventQuery) filters.set('einsatzsuche',eventQuery);
  return filters.toString();
}

export function staffProfileLocation(person: number, filter?: FormDataEntryValue | null, qualification?: number) {
  const params = new URLSearchParams({ profil:String(person) });
  if (qualification !== undefined) params.set('nachweis',String(qualification));
  const staffFilter = reviewStaffFilter(filter);
  if (staffFilter) params.set('personalfilter',staffFilter);
  return `/dispo?${params}#${qualification === undefined ? `person-${person}` : `nachweis-${qualification}`}`;
}
