import type { Pool } from 'pg';
import { first } from './db';
import { hasQualificationRequestStateCheck, schemaStatus } from './schema';

type ReadinessFailure = 'datenbankabfrage' | 'versionshistorie' | 'fachvertrag';
type ReadinessState = 'ready' | 'pending' | ReadinessFailure;

async function readinessState(pool: Pool, authPool: Pool): Promise<ReadinessState> {
  const schema = await schemaStatus(pool);
  if (schema === 'invalid') return 'versionshistorie';
  if (schema === 'pending') return 'pending';
  const sessionFields = 'id, "userId", token, "expiresAt", "createdAt", "updatedAt", "ipAddress", "userAgent"';
  const [checks, qualificationStateCheck] = await Promise.all([
    first<{ invitation_key: boolean; response_key: boolean | null; predecessor_key: boolean;
      unavailable_key: boolean | null; unavailable_person: boolean; advertisement_key: boolean | null;
      approval_key: boolean | null; calendar_key: boolean | null; calendar_defaults: boolean }>(pool, `WITH unique_pairs AS (
      SELECT i.indrelid,i.indimmediate,i.indnkeyatts FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_attribute subject ON subject.attrelid=i.indrelid
        AND subject.attname=CASE WHEN i.indrelid=pg_catalog.to_regclass('unavailable_days') THEN 'day' ELSE 'shift' END
      JOIN pg_catalog.pg_attribute person_column ON person_column.attrelid=i.indrelid AND person_column.attname='person'
      WHERE i.indrelid IN (pg_catalog.to_regclass('invitations'),pg_catalog.to_regclass('responses'),pg_catalog.to_regclass('unavailable_days'))
        AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
        AND i.indpred IS NULL
        AND i.indkey[0:i.indnkeyatts-1] @> ARRAY[subject.attnum,person_column.attnum]
        AND i.indkey[0:i.indnkeyatts-1] <@ ARRAY[subject.attnum,person_column.attnum]
    ), single_column_keys AS (
      SELECT i.indrelid,i.indimmediate FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND NOT a.attisdropped AND i.indkey[0]=a.attnum
      WHERE ((i.indrelid=pg_catalog.to_regclass('advertisement_drafts') AND a.attname='shift') OR
        (i.indrelid=pg_catalog.to_regclass('advertisement_approvals') AND a.attname='attempt') OR
        (i.indrelid=pg_catalog.to_regclass('shifts') AND a.attname='calendar_uid' AND a.attnotnull AND a.atttypid='pg_catalog.uuid'::regtype))
        AND i.indnkeyatts=1 AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive AND i.indpred IS NULL
    ) SELECT (SELECT application_revision FROM people LIMIT 1),
      (SELECT ROW(revision,pdf_required) FROM qualification_requests LIMIT 0), (SELECT creation_request FROM events LIMIT 1),
      (SELECT creator_auth_id FROM events LIMIT 1), (SELECT ROW(draft_request,predecessor,locked_event_title) FROM shifts LIMIT 0),
      (SELECT ROW(shift,person,status,answers,revision,released_by_dispo,withdrawn_from) FROM responses LIMIT 0),
      (SELECT ROW(${sessionFields}) FROM auth_sessions LIMIT 0),
      (SELECT attempt FROM invitations LIMIT 1), (SELECT declined_at FROM invitations LIMIT 1),
      (SELECT ROW(event,origin,project) FROM event_desk_projects LIMIT 0),
      (SELECT ROW(id,shift,person,decision,occurred_at) FROM placement_decisions LIMIT 0),
      (SELECT ROW(shift,person,started,ended,revision) FROM actual_shift_times LIMIT 0),
      (SELECT unavailable_revision FROM people LIMIT 0),
      (SELECT ROW(id,person,day) FROM unavailable_days LIMIT 0),
      (SELECT ROW(shift,title,work,requirements,location,compensation,revision) FROM advertisement_drafts LIMIT 0),
      (SELECT ROW(id,attempt,shift,channel,channel_key,snapshot,snapshot_hash,approved_at) FROM advertisement_approvals LIMIT 0),
      (SELECT ROW(id,shift,channel_key,approval,reference,state,closure,recorded_at,updated_at,revision) FROM advertisement_portals LIMIT 0),
      (SELECT ROW(id,reference,shift,channel_key,approval,expires_at,opened_at,closed_at,closure) FROM public_advertisements LIMIT 0),
      (SELECT calendar_updated_at FROM shifts LIMIT 0),
      EXISTS (SELECT 1 FROM unique_pairs WHERE indrelid=pg_catalog.to_regclass('invitations')
        AND indimmediate AND indnkeyatts=2) AS invitation_key,
      (SELECT bool_and(indimmediate) FROM unique_pairs WHERE indrelid=pg_catalog.to_regclass('responses')) AS response_key,
      (SELECT bool_and(indimmediate) FROM unique_pairs WHERE indrelid=pg_catalog.to_regclass('unavailable_days')) AS unavailable_key,
      (SELECT bool_and(indimmediate) FROM single_column_keys WHERE indrelid=pg_catalog.to_regclass('advertisement_drafts')) AS advertisement_key,
      (SELECT bool_and(indimmediate) FROM single_column_keys WHERE indrelid=pg_catalog.to_regclass('advertisement_approvals')) AS approval_key,
      (SELECT bool_and(indimmediate) FROM single_column_keys WHERE indrelid=pg_catalog.to_regclass('shifts')) AS calendar_key,
      (SELECT count(*)=2 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid=pg_catalog.to_regclass('shifts') AND NOT a.attisdropped AND a.attnotnull AND
          ((a.attname='calendar_uid' AND a.atttypid='pg_catalog.uuid'::regtype AND pg_catalog.pg_get_expr(d.adbin,d.adrelid)='gen_random_uuid()') OR
          (a.attname='calendar_updated_at' AND a.atttypid='pg_catalog.timestamptz'::regtype AND pg_catalog.pg_get_expr(d.adbin,d.adrelid)='now()'))
      ) AS calendar_defaults,
      EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_attribute source ON source.attrelid=c.conrelid AND source.attname='person' AND NOT source.attisdropped
        JOIN pg_catalog.pg_attribute target ON target.attrelid=c.confrelid AND target.attname='id' AND NOT target.attisdropped
        WHERE c.conrelid=pg_catalog.to_regclass('unavailable_days') AND c.confrelid=pg_catalog.to_regclass('people')
          AND c.contype='f' AND c.confdeltype='c' AND c.convalidated
          AND c.conkey=ARRAY[source.attnum] AND c.confkey=ARRAY[target.attnum]) AS unavailable_person,
      EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
        JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attname='predecessor' AND NOT a.attisdropped
        WHERE c.conrelid=pg_catalog.to_regclass('shifts') AND c.contype='u'
          AND c.conkey=ARRAY[a.attnum] AND c.convalidated AND NOT c.condeferrable) AS predecessor_key`),
    hasQualificationRequestStateCheck(pool),
    authPool.query(`SELECT ${sessionFields} FROM auth_sessions LIMIT 0`),
  ]);
  return checks?.invitation_key && checks.response_key && checks.predecessor_key && checks.unavailable_key &&
    checks.unavailable_person && checks.advertisement_key && checks.approval_key && checks.calendar_key && checks.calendar_defaults &&
    qualificationStateCheck ? 'ready' : 'fachvertrag';
}

const ready = { status: 200, body: 'OK' };
const pending = { status: 503, body: 'Crew benötigt die aktuelle Datenbankmigration.' };
const unavailable = { status: 500, body: 'Die Anfrage konnte nicht abgeschlossen werden.' };

export function createReadinessHandler(pool: Pool, authPool: Pool,
  respond: (body: string | null, status: number, headers: Record<string, string>) => Response) {
  let lastFailure: ReadinessFailure | undefined;

  return async (method: string) => {
    const reply = ({ body, status }: typeof ready) =>
      respond(method === 'HEAD' ? null : body, status, { 'Content-Type': 'text/plain' });
    const state = await readinessState(pool, authPool).catch(() => 'datenbankabfrage' as const);
    if (state === 'pending') return reply(pending);
    if (state === 'ready') {
      if (lastFailure) console.info('Crew-Bereitschaft wiederhergestellt.');
      lastFailure = undefined;
      return reply(ready);
    }
    if (state !== lastFailure) {
      console.error(`Crew-Bereitschaft fehlgeschlagen: ${state}.`);
      lastFailure = state;
    }
    return reply(unavailable);
  };
}
