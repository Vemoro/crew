import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, seedPerson, type FormFields } from './runtime';

test('Dispo prüft, wechselt und löst den Desk-Bezug an einem bestehenden Einsatz', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-desk-event-link-signing-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const first = 'c50d741e-76e4-4a14-9e3f-12f95452d819';
  const second = 'c50d741e-76e4-4a14-9e3f-12f95452d820';
  const origin = 'http://127.0.0.1:41768';
  const password = 'synthetic-desk-event-link-password';
  const token = 'synthetic-desk-event-read-token';
  let calls = 0;
  let deskStatus = 200;
  let hold: { arrived: ReturnType<typeof Promise.withResolvers<void>>; release: ReturnType<typeof Promise.withResolvers<void>> } | undefined;
  const desk = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    calls++;
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.get('authorization'), 'Bearer ' + token);
    const id = new URL(request.url).pathname.split('/').at(-1);
    assert.ok(id === first || id === second);
    hold?.arrived.resolve();
    await hold?.release.promise;
    if (deskStatus !== 200) return new Response(null, { status: deskStatus });
    return Response.json({ id, name: id === first ? 'Projekt\nNord' : 'Projekt Süd' });
  }});
  t.after(() => desk.stop(true));
  const handle = createCrewHandler(pool, pool, webConfig({
    CREW_ORIGIN: origin, CREW_DESK_ORIGIN: desk.url.origin, CREW_DESK_READ_TOKEN: token,
  }));
  const withoutDesk = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }));
  await seedPerson(pool, 'dispo@example.test', 'Dispo', password, 'admin');
  const staff = await seedPerson(pool, 'mira@example.test', 'Mira', password);
  await pool.query(`INSERT INTO events(title,location,reference,instructions)
    VALUES ('Stadtfest','Musterhalle','Muster-17','Tor 4'),('Anderer Einsatz','Musterstraße','','');
    INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (1,'Aufbau','2099-05-09T10:00:00.000Z','2099-05-09T12:00:00.000Z',2,8000,'[]','[]','pool');`);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES (1,$1,'assigned','[]')", [staff.id]);

  const route = '/dispo/desk-bezug';
  function visit(path: string, cookie = '', data?: FormFields, app = handle) {
    return app(new Request(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data),
      headers: { Origin: origin, Cookie: cookie } }));
  }
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  function hidden(html: string, name: string) {
    const value = new RegExp('name="' + name + '" value="([^"]*)"').exec(html)?.[1];
    assert.ok(value, name);
    return value;
  }
  function requestFields(html: string) {
    return { event: hidden(html, 'event'), revision: hidden(html, 'revision'), formContext: hidden(html, 'formContext') };
  }
  function confirmed(html: string) {
    return { ...requestFields(html), deskAction: 'save', deskOrigin: hidden(html, 'deskOrigin'),
      deskProject: hidden(html, 'deskProject'), deskTitle: hidden(html, 'deskTitle').replace(/\r\n?|\n/g, '\r\n'), deskProof: hidden(html, 'deskProof') };
  }
  const admin = await login('dispo@example.test');
  const secondSession = await login('dispo@example.test');
  const poolMember = await login('mira@example.test');
  const association = async () => (await pool.query('SELECT origin,project FROM event_desk_projects WHERE event=1')).rows[0];
  const snapshot = async () => ({
    events: (await pool.query('SELECT id,title,location,instructions FROM events ORDER BY id')).rows,
    shifts: (await pool.query('SELECT * FROM shifts')).rows,
    responses: (await pool.query('SELECT * FROM responses')).rows,
  });
  const initial = await snapshot();
  const link = (id: string) => desk.url.origin + '/#projects/' + id;
  const post = (data: FormFields, cookie = admin, app = handle) => visit(route, cookie, data, app);
  assert.equal((await visit(route + '?einsatz=1', poolMember)).status, 404);
  assert.equal((await visit(route + '?einsatz=1')).status, 404);
  assert.equal((await visit(route + '?einsatz=99', admin)).status, 404);
  assert.match(await (await visit('/dispo', admin)).text(), /Desk-Projektbezug bearbeiten/);
  const page = await visit(route + '?einsatz=1', admin);
  assert.equal(page.status, 200);
  const form = requestFields(await page.text());
  const firstRequest = { ...form, deskAction: 'preview', deskLink: link(first) };
  assert.equal((await post(firstRequest, poolMember)).status, 404);
  assert.equal((await post(firstRequest, '')).status, 422);
  assert.equal((await post(firstRequest, secondSession)).status, 422);
  assert.equal(calls, 0);
  assert.equal((await post({ ...firstRequest, deskLink: 'https://other.example.test/#projects/' + first })).status, 422);
  assert.equal(calls, 0);
  const preview = await post(firstRequest);
  assert.equal(preview.status, 200);
  const firstHtml = await preview.text();
  assert.match(firstHtml, /Projekt\nNord/);
  assert.doesNotMatch(firstHtml, new RegExp(token));
  assert.equal(await association(), undefined);
  const firstSave = confirmed(firstHtml);
  assert.equal(firstSave.deskTitle, 'Projekt\r\nNord');
  assert.equal((await post({ ...firstSave, event: '2' })).status, 422);
  assert.equal((await post({ ...firstSave, deskProject: second })).status, 422);
  assert.equal((await post(firstSave, secondSession)).status, 422);
  assert.equal(calls, 1);
  const concurrent = await Promise.all([post(firstSave), post(firstSave)]);
  assert.deepEqual(concurrent.map(response => response.status).sort(), [303, 422]);
  assert.equal(concurrent.find(response => response.status === 303)?.headers.get('Location'), '/dispo#event-1');
  const callsAfterSave = calls;
  assert.ok(callsAfterSave > 1);
  assert.deepEqual(await association(), { origin: desk.url.origin, project: first });

  const withFirst = requestFields(await (await visit(route + '?einsatz=1', admin)).text());
  const next = { ...withFirst, deskAction: 'preview', deskLink: link(second) };
  assert.equal((await post(firstRequest)).status, 422);
  assert.equal(calls, callsAfterSave);
  for (const [status, message] of [[503, /konnte nicht abgerufen/], [404, /nicht gefunden/], [403, /keinen Lesezugriff/]] as const) {
    deskStatus = status;
    const failure = await post(next);
    assert.equal(failure.status, 422);
    const html = await failure.text();
    assert.match(html, message);
    assert.match(html, /aria-invalid="true"[^>]+name="deskLink"/);
    assert.deepEqual(await association(), { origin: desk.url.origin, project: first });
  }
  deskStatus = 200;
  hold = { arrived: Promise.withResolvers(), release: Promise.withResolvers() };
  const racing = post(next);
  await hold.arrived.promise;
  try {
    assert.equal((await visit('/dispo/einsatz-referenz', admin, { ...withFirst, reference: 'Muster-18' })).status, 303);
  } finally { hold.release.resolve(); }
  assert.equal((await racing).status, 422);
  hold = undefined;

  const fresh = requestFields(await (await visit(route + '?einsatz=1', admin)).text());
  const secondHtml = await (await post({ ...next, ...fresh })).text();
  assert.match(secondHtml, /Aktuelles Desk-Projekt öffnen/);
  assert.ok(secondHtml.includes(link(first)));
  assert.match(secondHtml, /Projekt Süd/);
  assert.ok(secondHtml.includes('<span>' + first + '</span>'));
  assert.ok(secondHtml.includes('<span>' + second + '</span>'));
  const replacement = confirmed(secondHtml);
  const beforeDeniedSave = await snapshot();
  deskStatus = 403;
  const deniedSave = await post(replacement);
  assert.equal(deniedSave.status, 422);
  assert.match(await deniedSave.text(), /keinen Lesezugriff/);
  assert.deepEqual(await association(), { origin: desk.url.origin, project: first });
  assert.equal((await pool.query('SELECT revision FROM events WHERE id=1')).rows[0].revision, Number(replacement.revision));
  assert.deepEqual(await snapshot(), beforeDeniedSave);
  deskStatus = 200;
  const replace = await post(replacement);
  assert.equal(replace.status, 303);
  assert.deepEqual(await association(), { origin: desk.url.origin, project: second });

  const settings = await visit(route + '?einsatz=1', admin, undefined, withoutDesk);
  const settingsHtml = await settings.text();
  assert.match(settingsHtml, /Desk-Abruf ist derzeit nicht eingerichtet/);
  const unlink = { ...requestFields(settingsHtml), deskAction: 'unlink' };
  const beforeRemove = calls;
  assert.equal((await post(unlink, secondSession, withoutDesk)).status, 422);
  assert.equal((await post({ ...unlink, revision: withFirst.revision }, admin, withoutDesk)).status, 422);
  const cleared = await post(unlink, admin, withoutDesk);
  assert.equal(cleared.status, 303);
  assert.equal(cleared.headers.get('Location'), '/dispo#event-1');
  assert.equal(await association(), undefined);
  assert.equal(calls, beforeRemove);
  assert.deepEqual(await snapshot(), initial);
  assert.deepEqual((await pool.query('SELECT id,reference,revision FROM events ORDER BY id')).rows,
    [{ id: 1, reference: 'Muster-18', revision: 5 }, { id: 2, reference: '', revision: 1 }]);
});
