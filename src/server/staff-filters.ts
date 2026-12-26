export const qualificationFilterLimit = 180;

export function readStaffFilters(params?: URLSearchParams) {
  const query = params?.get('suche')?.trim().slice(0,254).replace(/[\uD800-\uDBFF]$/u,'').trimEnd() ?? '';
  const qualification = params?.get('qualifikation')?.trim().slice(0,qualificationFilterLimit)
    .replace(/[\uD800-\uDBFF]$/u,'').trimEnd() ?? '';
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

export function reviewStaffFilter(value: FormDataEntryValue | null | undefined) {
  return typeof value === 'string' && value.length <= 4000
    ? staffFilterQuery(readStaffFilters(new URLSearchParams(value))) : '';
}
