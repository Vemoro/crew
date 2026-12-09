export function staffFilters(params?: URLSearchParams) {
  const search = params?.get('suche')?.trim().slice(0, 254) ?? '';
  const status = params?.get('status');
  const filters = new URLSearchParams();
  if (search) filters.set('suche', search);
  if (status === 'pending' || status === 'active') filters.set('status', status);
  return filters;
}

export function staffAction(path: string, filters: URLSearchParams) {
  return filters.size ? `${path}?${filters}` : path;
}

export function staffProfilePath(person?: number, filters?: URLSearchParams) {
  const query = staffFilters(filters);
  if (person) query.set('profil', String(person));
  return `${staffAction('/dispo', query)}#${person ? `person-${person}` : 'personal'}`;
}

export function staffProfileConfirmation(person: number, filters: URLSearchParams, selection: URLSearchParams | undefined,
  parameter: 'zugangsfrage' | 'nachforderungsfrage', value: string) {
  const query = staffFilters(filters);
  query.set('profil', String(person));
  query.set(parameter, value);
  return { href: `${staffAction('/dispo', query)}#person-${person}`,
    cancel: selection?.get(parameter) === value ? staffProfilePath(person, filters) : undefined };
}
