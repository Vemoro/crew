import { createHmac, timingSafeEqual } from 'node:crypto';
import { InputError, requireInput } from './inputs';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const projectHash = new RegExp('^#projects/(' + uuid + ')(?:/(?:overview|tasks|planning|finance|communication|history))?$', 'i');

export type DeskConfig = { origin: string; token: string };
export type DeskProject = { origin: string; id: string; name: string };
export type DeskDraft = DeskProject & { proof: string };
export type DeskEvent = { id: number; title: string; revision: number; desk_origin: string | null; desk_project: string | null };
export const deskEventPath = '/dispo/desk-bezug';

export function deskConfig(env: NodeJS.ProcessEnv): { config?: DeskConfig; warning?: string } {
  const rawOrigin = env.CREW_DESK_ORIGIN ?? '';
  const origin = rawOrigin.trim();
  const token = env.CREW_DESK_READ_TOKEN?.trim();
  if (!origin && !token) return {};
  if (!token) return { warning:'CREW_DESK_READ_TOKEN muss einen Desk-Lesetoken enthalten.' };
  const url = origin && /^https?:\/\/[^\s/\\?#]+\/?$/i.test(origin) ? URL.parse(rawOrigin) : null;
  const loopback = url?.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (!url || url.href !== url.origin + '/' || (url.protocol !== 'https:' && !loopback)) {
    return { warning:'CREW_DESK_ORIGIN muss eine HTTPS-Origin ohne Pfad sein. HTTP ist nur für lokale Loopback-Adressen zulässig.' };
  }
  return { config:{ origin:url.origin, token } };
}

export async function fetchDeskProject(config: DeskConfig | undefined, link: string): Promise<DeskProject> {
  requireInput(config, 'Der Desk-Abruf ist nicht eingerichtet.');
  const url = URL.canParse(link) ? new URL(link) : undefined;
  const id = url && projectHash.exec(url.hash)?.[1].toLowerCase();
  requireInput(url && url.origin === config.origin && url.pathname === '/' && !url.search && !url.username && !url.password && id,
    'Kopiere den Projektlink aus dem eingerichteten Desk.');
  let response: Response;
  try {
    response = await fetch(config.origin + '/api/v1/projects/' + id, {
      headers: { Authorization: 'Bearer ' + config.token, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new InputError('Das Desk-Projekt konnte nicht abgerufen werden.');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404) throw new InputError('Das Desk-Projekt wurde nicht gefunden.');
    if (response.status === 401 || response.status === 403) throw new InputError('Crew hat keinen Lesezugriff auf das Desk-Projekt.');
    throw new InputError('Das Desk-Projekt konnte nicht abgerufen werden.');
  }
  const project = await response.json().catch(() => null);
  requireInput(project?.id === id && typeof project.name === 'string' && project.name.trim() && project.name.length <= 2048,
    'Desk hat kein gültiges Projekt zurückgegeben.');
  return { origin: config.origin, id, name: project.name.replace(/\r\n?/g, '\n') };
}

function signature(project: DeskProject, request: string, context: string, secret: string) {
  return createHmac('sha256', secret).update(JSON.stringify(['crew:desk-project', request, context, project.origin, project.id, project.name])).digest();
}

export function prepareDeskDraft(project: DeskProject, request: string, context: string, secret: string): DeskDraft {
  return { ...project, proof: signature(project, request, context, secret).toString('hex') };
}

export function readDeskDraft(form: FormData, request: string, context: string, secret: string): DeskDraft | undefined {
  const [origin, id, name, proof] = ['deskOrigin','deskProject','deskTitle','deskProof'].map(key => form.get(key));
  if (typeof origin !== 'string' || typeof id !== 'string' || typeof name !== 'string' || typeof proof !== 'string' ||
      !/^[0-9a-f]{64}$/.test(proof) || origin.length > 300 || id.length !== 36 || name.length > 4096) return;
  const project = { origin, id, name: name.replace(/\r\n?/g, '\n') };
  if (project.name.length > 2048) return;
  const given = Buffer.from(proof, 'hex');
  if (timingSafeEqual(signature(project, request, context, secret), given)) return { ...project, proof };
  // Ältere Vorschauen können noch den ursprünglichen CRLF-Wert enthalten.
  if (project.name !== name && timingSafeEqual(signature({ ...project, name }, request, context, secret), given)) {
    return prepareDeskDraft(project, request, context, secret);
  }
}
