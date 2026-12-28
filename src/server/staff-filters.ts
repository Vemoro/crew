import { qualificationName } from './inputs';

// Ältere Eingaben wurden vor der Normalisierung begrenzt und können gespeichert deutlich länger sein.
const qualificationSearchLimit = 2000;
const filterTransportLimit = 21_000;

export function readStaffFilters(params?: URLSearchParams) {
  const query = params?.get('suche')?.trim().slice(0,254).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() ?? '';
  const qualification = params?.get('qualifikation')?.trim() ?? '';
  const requestedStatus = params?.get('status');
  const status = requestedStatus === 'pending' || requestedStatus === 'active' ? requestedStatus : '';
  return { query, status, proofPending: params?.get('nachweisstatus') === 'in-pruefung', qualification };
}

export function staffFilterQuery({ query, status, proofPending, qualification }: ReturnType<typeof readStaffFilters>) {
  const params = new URLSearchParams();
  if (query) params.set('suche',query);
  if (status) params.set('status',status);
  if (proofPending) params.set('nachweisstatus','in-pruefung');
  if (qualification) params.set('qualifikation',qualification);
  return params.toString();
}

export function prepareStaffFilters(params?: URLSearchParams) {
  const filters = readStaffFilters(params);
  const { qualification } = filters;
  const requested = staffFilterQuery(filters);
  const qualificationError = qualification.length > qualificationSearchLimit
    ? 'Die Suchangabe ist zu lang. Kürze die Suchangabe.'
    : qualification.includes('\0') ? 'Prüfe die Qualifikationsbezeichnung.' : undefined;
  const qualificationKey = qualificationError ? null : qualificationName(qualification);
  // Ein kopierter Altschlüssel bleibt auch bei abweichender heutiger Normalisierung suchbar.
  const originalKey = qualificationError ? null : qualification;
  const listFilter = qualificationError ? staffFilterQuery({ ...filters, qualification: '' }) : requested;
  return { filters, qualificationError, qualificationKey, originalKey, listFilter };
}

export function reviewStaffFilter(value: FormDataEntryValue | null | undefined) {
  return typeof value === 'string' && value.length <= filterTransportLimit
    ? prepareStaffFilters(new URLSearchParams(value)).listFilter : '';
}
