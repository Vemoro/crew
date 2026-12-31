import { localCalendarDate } from '../server/calendar';
import { missingRequirementsForShift, overlappingAssignments, type PortalShift, type Shift } from '../server/planning';
import type { Qualification } from '../server/qualifications';
import { AssignmentConflicts } from './assignment-conflicts';
import { locationFilterValue, offerFilterQuery, OfferFilters, type readOfferFilters } from './offer-filters';
import { offerLabel, ShiftList } from './staff-responses';
import { ambiguousShiftIds, Box } from './ui';

function Offer({ shift, missing, timezone, repeated, demo, query }: {
  shift: Shift; missing: string[]; timezone: string; repeated: boolean; demo: boolean; query: string;
}) {
  const action = !demo && shift.filled >= shift.slots ? 'Für die Nachbesetzung vormerken' : 'Schicht ansehen';
  const identifier = `Schicht #${shift.id}`;
  const label = `${action}: ${offerLabel(shift, timezone)}${repeated ? ` · ${identifier}` : ''}`;
  return <>{repeated && <p className="muted">{identifier}</p>}
    {shift.visibility === 'invite' && <p>Persönliche Einladung</p>}
    {missing.length > 0 && <p>Vor der Bewerbung fehlen geprüfte Nachweise: {missing.join(', ')}</p>}
    <a href={`/schichten/${shift.id}${query}`} aria-label={label}>{action}</a></>;
}

export type OfferSelection = ReturnType<typeof readOfferFilters>;

export function OpenOffers({ open, timezone, filters, verified, demo, assignments }: {
  open: Shift[]; timezone: string; filters: OfferSelection; verified: Qualification[]; demo: boolean; assignments: PortalShift[];
}) {
  const { day, location } = filters;
  const locations = [...new Set(open.map(shift => locationFilterValue(shift.location)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'de'));
  const shown = open.filter(shift => (!location || locationFilterValue(shift.location) === location)
    && (!day || (localCalendarDate(new Date(shift.starts), timezone) <= day
      && localCalendarDate(new Date(Date.parse(shift.ends) - 1), timezone) >= day)));
  const ambiguous = ambiguousShiftIds(shown, shift => offerLabel(shift, timezone));
  const empty = location && !locations.includes(location) ? 'Dieser Einsatzort ist für offene Schichten nicht mehr verfügbar.'
    : location && day ? 'Keine offenen Schichtangebote für diesen Tag an diesem Einsatzort.'
    : day ? 'Keine offenen Schichtangebote für diesen Tag.' : 'Zurzeit gibt es keine neuen Schichtangebote für dich.';
  const query = offerFilterQuery(day, location);
  return <Box title="Offene Schichten" id="schichten" tabIndex={-1}><OfferFilters {...filters} locations={locations} timezone={timezone}/>
    <ShiftList shifts={shown} timezone={timezone} empty={empty}
      render={shift => <><AssignmentConflicts shifts={overlappingAssignments(shift, assignments)} timezone={timezone} href="#einteilungen"/>
        <Offer shift={shift} timezone={timezone} repeated={ambiguous.has(shift.id)} query={query} demo={demo}
        missing={missingRequirementsForShift(shift, verified, timezone).filter(requirement => requirement.timing === 'apply')
          .map(requirement => requirement.name)}/></>}/></Box>;
}
