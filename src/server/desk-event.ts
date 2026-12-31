import type { Pool } from 'pg';
import { adminHome } from '../views/admin';
import { eventDeskView } from '../views/desk-event';
import { sessionOwner } from './accounts';
import type { Person } from './auth';
import { first, writeTransaction, type Query } from './db';
import { fetchDeskProject, prepareDeskDraft, readDeskDraft, type DeskConfig, type DeskDraft, type DeskEvent } from './desk-projects';
import { field, formSessionContext, id, requireFormSession } from './forms';
import { FormFieldError, FormSessionError, InputError, requireInput } from './inputs';

const changed = 'Der Einsatz hat sich geändert. Prüfe den aktuellen Projektbezug erneut.';
const editProof = (event: number, revision: number) => `event-desk-link:${event}:${revision}`;

function readDeskEvent(db: Query, event: number) {
  return first<DeskEvent>(db, `
    SELECT e.id,e.title,e.revision,d.origin AS desk_origin,d.project AS desk_project
    FROM events e LEFT JOIN event_desk_projects d ON d.event=e.id WHERE e.id=$1`, [event]);
}

export async function showDeskEvent(pool: Pool, user: Person | undefined, event: number | undefined, context: string, desk?: DeskConfig) {
  if (user?.role !== 'admin' || !event) return;
  const stored = await readDeskEvent(pool, event);
  if (stored) return eventDeskView(user, stored, context, Boolean(desk));
}

async function currentAdmin(pool: Query, session: string, user: Person) {
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin' && current.auth_id === user.auth_id, 'Bitte melde dich erneut an.');
  return current;
}

async function previewDeskEvent(pool: Pool, user: Person, session: string, form: FormData,
  event: number, revision: number, desk: DeskConfig | undefined, secret: string) {
  const before = await readDeskEvent(pool, event);
  requireInput(before?.revision === revision, changed);
  let project: Awaited<ReturnType<typeof fetchDeskProject>>;
  try {
    project = await fetchDeskProject(desk, field(form, 'deskLink', 600));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    throw new FormFieldError(error.message, 'deskLink');
  }
  const current = await currentAdmin(pool, session, user);
  const stored = await readDeskEvent(pool, event);
  requireInput(stored?.revision === revision, changed);
  const context = formSessionContext(session);
  const draft = prepareDeskDraft(project, editProof(event, revision), context, secret);
  return eventDeskView(current, stored, context, Boolean(desk), { draft });
}

async function confirmDeskProject(pool: Pool, event: number, revision: number, draft: DeskDraft | undefined, desk?: DeskConfig) {
  requireInput(draft && draft.origin === desk?.origin, 'Die Desk-Vorschau ist nicht mehr gültig. Rufe das Projekt erneut ab.');
  const stored = await readDeskEvent(pool, event);
  requireInput(stored?.revision === revision, changed);
  const project = await fetchDeskProject(desk, draft.origin + '/#projects/' + draft.id);
  requireInput(project.name === draft.name, 'Der Desk-Projektname hat sich geändert. Rufe das Projekt erneut ab.');
  return project;
}

export async function submitDeskEvent(pool: Pool, user: Person | undefined, session: string, form: FormData,
  desk: DeskConfig | undefined, secret: string): Promise<{ body: string; status: number } | { destination: string } | undefined> {
  if (user?.role !== 'admin') return;
  const event = id(form, 'event');
  const context = formSessionContext(session);
  try {
    requireFormSession(form, context, 'Das Formular gehört zu einer früheren Sitzung. Prüfe den Projektbezug erneut.');
    const revision = id(form, 'revision');
    const action = form.get('deskAction');
    if (action === 'preview') return { body: await previewDeskEvent(pool, user, session, form, event, revision, desk, secret), status: 200 };
    requireInput(action === 'save' || action === 'unlink', 'Wähle eine Aktion für den Projektbezug.');
    const project = action === 'save'
      ? await confirmDeskProject(pool, event, revision, readDeskDraft(form, editProof(event, revision), context, secret), desk)
      : undefined;
    await writeTransaction(pool, async db => {
      await currentAdmin(db, session, user);
      const updated = await db.query('UPDATE events SET revision=revision+1 WHERE id=$1 AND revision=$2', [event, revision]);
      requireInput(updated.rowCount === 1, changed);
      if (project) {
        await db.query(`INSERT INTO event_desk_projects(event,origin,project) VALUES ($1,$2,$3)
          ON CONFLICT(event) DO UPDATE SET origin=EXCLUDED.origin,project=EXCLUDED.project`, [event, project.origin, project.id]);
      } else {
        const removed = await db.query('DELETE FROM event_desk_projects WHERE event=$1', [event]);
        requireInput(removed.rowCount === 1, changed);
      }
    });
    return { destination: `/dispo#event-${event}` };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    const current = await sessionOwner(pool, session);
    const stored = current?.role === 'admin' && current.auth_id === user.auth_id && await readDeskEvent(pool, event);
    if (!stored || !current) throw error;
    return {
      body: eventDeskView(current, stored, context, Boolean(desk), {
        error, form: error instanceof FormSessionError ? undefined : form,
      }),
      status: 422,
    };
  }
}

export async function deskPreview(pool: Pool, session: string, user: Person | undefined, form: FormData,
  timezone: string, desk: DeskConfig | undefined, secret: string) {
  requireInput(user?.role === 'admin', 'Der Desk-Abruf ist nur für die Dispo verfügbar.');
  const context = formSessionContext(session);
  requireFormSession(form, context);
  const project = await fetchDeskProject(desk, field(form, 'deskLink', 600));
  const current = await sessionOwner(pool, session);
  requireInput(current?.role === 'admin' && current.auth_id === user.auth_id, 'Bitte melde dich erneut an.');
  const request = crypto.randomUUID();
  const draft = prepareDeskDraft(project, request, context, secret);
  const values = new FormData();
  for (const key of ['title','location','reference','instructions','deskLink']) {
    const value = form.get(key);
    if (typeof value === 'string') values.set(key, value);
  }
  values.set('creationRequest', request);
  if (!String(values.get('title') ?? '').trim() && project.name.length <= 120) values.set('title', project.name);
  return adminHome(pool, current, timezone, context, secret,
    { type: 'event', message: '', form: values }, undefined, undefined, { enabled: true, draft });
}
