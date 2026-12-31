import { first, type Query } from './db';

type CalendarShift = { calendar_uid: string; calendar_updated_at: Date; title: string; starts: string; ends: string; location: string };

function calendarAssignment(db: Query, shift: number, person: number, session: string) {
  return first<CalendarShift>(db, `
    SELECT s.calendar_uid,s.calendar_updated_at,s.title,s.starts,s.ends,coalesce(s.locked_location,e.location) AS location
    FROM shifts s JOIN events e ON e.id=s.event JOIN responses r ON r.shift=s.id
    JOIN people p ON p.id=r.person JOIN auth_sessions a ON a."userId"=p.auth_id
    WHERE s.id=$1 AND p.id=$2 AND a.id=$3 AND a."expiresAt">statement_timestamp()
      AND p.role='staff' AND p.status='active' AND p.access_suspended=0
      AND r.status='assigned' AND r.released_by_dispo=0
      AND (s.visibility='pool' OR (s.visibility='invite' AND EXISTS (
        SELECT 1 FROM invitations i WHERE i.shift=s.id AND i.person=p.id AND i.declined_at IS NULL
      ))) AND s.cancelled_at IS NULL AND s.ends::timestamptz>statement_timestamp()`, [shift, person, session]);
}

function utc(value: string) {
  return new Date(value).toISOString().replaceAll('-', '').replaceAll(':', '').replace(/\.\d{3}Z$/, 'Z');
}

export async function serveCalendar(db: Query, shift: number, person: number, session: string,
  respond: (body: string, status: number, headers: Record<string, string>) => Response) {
  const assignment = await calendarAssignment(db, shift, person, session);
  if (assignment) return respond(shiftCalendar(assignment), 200, { 'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': `attachment; filename="crew-schicht-${shift}.ics"` });
}

function calendarText(value: string) {
  // RFC 5545 TEXT excludes these control characters.
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replaceAll('\\', '\\\\')
    .replaceAll('\r\n', '\n').replaceAll('\r', '\n').replaceAll('\n', '\\n')
    .replaceAll(';', '\\;').replaceAll(',', '\\,');
}

function fold(line: string) {
  let encoded = '';
  let octets = 0;
  for (const character of line) {
    const width = Buffer.byteLength(character);
    if (octets + width > 75) {
      encoded += '\r\n ';
      octets = 1;
    }
    encoded += character;
    octets += width;
  }
  return encoded;
}

export function shiftCalendar(shift: CalendarShift) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Vemoro//Crew//DE',
    'BEGIN:VEVENT',
    `UID:${shift.calendar_uid}`,
    `DTSTAMP:${utc(shift.calendar_updated_at.toISOString())}`,
    `DTSTART:${utc(shift.starts)}`,
    `DTEND:${utc(shift.ends)}`,
    `SUMMARY:${calendarText(shift.title)}`,
    `LOCATION:${calendarText(shift.location)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].map(fold).join('\r\n');
}
