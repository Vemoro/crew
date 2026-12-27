import type { Pool } from 'pg';
import { createPool, rows } from '../server/db';

type Invitation = { shift: number; person: number; attempt: string; declined: string | null };
type Status = 'nur im Ziel' | 'nur in der Quelle' | 'anderer Einladungsversuch' | 'Ablehnung fehlt im Ziel'
  | 'Ablehnungsstand weicht ab' | 'Profil fehlt in der Quelle, Bereinigung separat prüfen';

class CompareInputError extends Error {}

const oldestSourceVersion = 7;
const newestSourceVersion = 10;
const oldestTargetVersion = 6;

function address(value: string | undefined) {
  let url: URL;
  try { url = new URL(value ?? ''); }
  catch { throw new CompareInputError('Gib beide PostgreSQL-Verbindungen über die geschützte Umgebung an.'); }
  if (!['postgresql:','postgres:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2
    || url.hash || [...url.searchParams.keys()].some(key => /^(?:host(?:addr)?|port|dbname|database|service(?:file)?)$/i.test(key))) {
    throw new CompareInputError('Jede Verbindung braucht einen eindeutigen Host, Port und Datenbanknamen.');
  }
  if (!url.port) url.port='5432';
  return {
    connection: url.href,
    identity: JSON.stringify([decodeURIComponent(url.hostname).toLowerCase().replace(/\.$/,''),url.port,decodeURI(url.pathname.slice(1))]),
  };
}

async function snapshot(pool: Pool, sourceVersion?: number) {
  const source = sourceVersion === undefined;
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const [{identity}] = await rows<{identity:string}>(db,`SELECT
      oid::text || ':' || extract(epoch FROM pg_postmaster_start_time())::text AS identity
      FROM pg_database WHERE datname=current_database()`);
    const versions = (await rows<{version:number}>(db,'SELECT version FROM crew_schema ORDER BY version')).map(row => row.version);
    const version = versions.length;
    if (version < (source ? oldestSourceVersion : oldestTargetVersion) || version > (sourceVersion ?? newestSourceVersion)
      || versions.some((entry,index) => entry !== index+1)) {
      throw new CompareInputError(source ? `Die Quelle benötigt Crew-Schema ${oldestSourceVersion} bis ${newestSourceVersion}.`
        : `Das Wiederanlaufziel benötigt Crew-Schema ${oldestTargetVersion} bis ${sourceVersion}.`);
    }
    const declined = version >= 7 ? 'extract(epoch FROM declined_at)::text' : 'NULL::text';
    const invitations = await rows<Invitation>(db,`SELECT shift,person,attempt::text,${declined} AS declined FROM invitations ORDER BY shift,person`);
    const people = source ? new Set((await rows<{id:number}>(db,'SELECT id FROM people')).map(row => row.id)) : new Set<number>();
    return {identity,invitations,people,version};
  } finally {
    try { await db.query('ROLLBACK'); } finally { db.release(); }
  }
}

function key(row: Invitation) {
  return `${row.shift}:${row.person}`;
}

function difference(source: Invitation, target: Invitation | undefined): Status | undefined {
  if (!target) return 'nur in der Quelle';
  if (source.attempt !== target.attempt) return 'anderer Einladungsversuch';
  if (source.declined === target.declined) return;
  return source.declined !== null && target.declined === null ? 'Ablehnung fehlt im Ziel' : 'Ablehnungsstand weicht ab';
}

export async function compareInvitations({confirmed,source,target}: {confirmed:boolean;source:string | undefined;target:string | undefined}) {
  if (!confirmed) throw new CompareInputError('Bestätige vor dem Vergleich den gemeinsamen Dump und die unveränderte Fachkopie.');
  const sourceAddress=address(source);
  const targetAddress=address(target);
  if (sourceAddress.identity === targetAddress.identity) throw new CompareInputError('Quelle und Wiederanlaufziel müssen getrennte Datenbanken sein.');
  const sourcePool=createPool(sourceAddress.connection);
  const targetPool=createPool(targetAddress.connection);
  try {
    const current=await snapshot(sourcePool);
    const restored=await snapshot(targetPool,current.version);
    if (current.identity === restored.identity) throw new CompareInputError('Quelle und Wiederanlaufziel müssen getrennte Datenbanken sein.');
    const restoredByKey=new Map(restored.invitations.map(row => [key(row),row]));
    const abweichungen: {schicht:number;profil:number;status:Status}[]=[];
    let uebereinstimmend=0;
    for (const row of current.invitations) {
      const id=key(row);
      const status=difference(row,restoredByKey.get(id));
      restoredByKey.delete(id);
      if (status) abweichungen.push({schicht:row.shift,profil:row.person,status});
      else uebereinstimmend++;
    }
    for (const row of restoredByKey.values()) {
      const status=current.people.has(row.person) ? 'nur im Ziel' : 'Profil fehlt in der Quelle, Bereinigung separat prüfen';
      abweichungen.push({schicht:row.shift,profil:row.person,status});
    }
    abweichungen.sort((a,b) => a.schicht-b.schicht || a.profil-b.profil);
    return {uebereinstimmend,abweichungen};
  } finally {
    await Promise.all([sourcePool.end(),targetPool.end()]);
  }
}

if (import.meta.main) {
  try {
    const report=await compareInvitations({
      confirmed:process.argv.length===3 && process.argv[2]==='--gemeinsamen-dump-bestaetigen',
      source:process.env.CREW_COMPARE_SOURCE_DATABASE_URL,
      target:process.env.CREW_COMPARE_TARGET_DATABASE_URL,
    });
    console.log(JSON.stringify(report,null,2));
  } catch (error) {
    console.error(error instanceof CompareInputError ? error.message
      : 'Der Einladungsvergleich ist fehlgeschlagen. Prüfe Verbindung, Schema und Leserechte beider Datenbanken.');
    process.exitCode=1;
  }
}
