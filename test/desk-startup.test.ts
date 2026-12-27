import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, stopTestServer, type FormFields } from './runtime';

const crewOrigin = 'http://127.0.0.1';
const token = 'synthetic-startup-desk-token';
const password = 'synthetic-startup-dispo-password';
const projectId = '9e3dc115-8c95-4b2f-a248-83d0c2d7adce';

async function start(url: string, address: string, readToken: string) {
  const folder = mkdtempSync(join(tmpdir(), 'crew-desk-startup-'));
  const path = join(folder, 'server.log');
  const log = openSync(path, 'w');
  const app = Bun.spawn([process.execPath, '.output/server/index.mjs'], {
    stdout:log, stderr:log,
    env:{ ...process.env, HOST:'127.0.0.1', PORT:'0', DATABASE_URL:url,
      NITRO_HOST:'127.0.0.1', NITRO_PORT:'0', NITRO_SSL_CERT:'', NITRO_SSL_KEY:'', NITRO_UNIX_SOCKET:'',
      CREW_ORIGIN:crewOrigin, CREW_AUTH_SECRET:'synthetic-isolated-crew-test-signing-secret',
      CREW_REGISTRATION:'open', CREW_TRUSTED_PROXY:'', CREW_DESK_ORIGIN:address, CREW_DESK_READ_TOKEN:readToken },
  });
  closeSync(log);
  const output = () => readFileSync(path, 'utf8');
  const close = async () => {
    await stopTestServer(app);
    rmSync(folder, { recursive:true, force:true });
  };
  try {
    const deadline = AbortSignal.timeout(5000);
    while (!deadline.aborted && app.exitCode === null) {
      const listening = /Listening on: (http:\/\/127\.0\.0\.1:\d+)\//.exec(output());
      if (listening) return { endpoint:listening[1], output, close };
      await Bun.sleep(20);
    }
    throw new Error('Der gebaute Crew-Webprozess wurde nicht bereit.');
  } catch (error) {
    await close();
    throw error;
  }
}

test('Der Webprozess meldet fehlerhafte Desk-Einstellungen vor dem ersten Request ohne Werte', async t => {
  const { pool, url, close } = await createTestDatabase();
  t.after(close);
  await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  let calls = 0;
  const desk = Bun.serve({ hostname:'127.0.0.1', port:0, fetch(request) {
    calls++;
    assert.equal(request.headers.get('authorization'), 'Bearer '+token);
    assert.equal(new URL(request.url).pathname, '/api/v1/projects/'+projectId);
    return Response.json({ id:projectId, name:'Synthetisches Desk-Projekt' });
  } });
  t.after(() => desk.stop(true));
  const cases = [
    { address:'', readToken:'', warning:'' },
    { address:' \t ', readToken:' \t ', warning:'' },
    { address:desk.url.origin, readToken:'', warning:'CREW_DESK_READ_TOKEN' },
    { address:'', readToken:token, warning:'CREW_DESK_ORIGIN' },
    { address:desk.url.origin+'/synthetic-path', readToken:token, warning:'CREW_DESK_ORIGIN' },
    { address:desk.url.origin+'/synthetic-path/..', readToken:token, warning:'CREW_DESK_ORIGIN' },
    { address:desk.url.origin+'\u00a0', readToken:token, warning:'CREW_DESK_ORIGIN' },
    { address:'http://synthetic-remote-desk.example.test', readToken:token, warning:'CREW_DESK_ORIGIN' },
    { address:desk.url.origin, readToken:token, warning:'', valid:true },
  ];
  for (const [index, { address, readToken, warning, valid }] of cases.entries()) {
    const server = await start(url,address,readToken);
    try {
      const warnings = () => server.output().split('\n').filter(line => line.includes('Crew-Desk-Konfiguration'));
      assert.equal(calls,0);
      assert.equal(warnings().length,warning ? 1 : 0);
      if (warning) assert.ok(warnings()[0].includes(warning));
      function visit(path: string, cookie?: string, form?: FormFields) {
        return fetch(server.endpoint+path, { method:form ? 'POST' : 'GET', redirect:'manual', proxy:false,
          headers:{ Origin:crewOrigin, Cookie:cookie ?? '' }, body:form && encodeForm(form) });
      }
      const ready = await visit('/ready');
      assert.equal(ready.status,200);
      const signIn = await visit('/anmelden');
      assert.equal(signIn.status,200);
      const login = await visit('/anmelden',undefined,{ email:'dispo@example.test',password });
      assert.equal(login.status,303);
      const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
      const dispo = await (await visit('/dispo',cookie)).text();
      assert.equal(calls,0);
      assert.equal(dispo.includes('name="deskLink"'), Boolean(valid));
      const creationRequest = /name="creationRequest" value="([^"]+)"/.exec(dispo)?.[1];
      assert.ok(creationRequest);
      const fields = { title:'Synthetischer Einsatz '+index, location:'Musterhalle', creationRequest, formContext:profileFormContext(dispo) };
      const created = await visit('/dispo/einsatz',cookie,fields);
      assert.equal(created.status,303);
      const saved = await pool.query('SELECT id FROM events WHERE title=$1',[fields.title]);
      assert.equal(saved.rowCount,1);
      const preview = await visit('/dispo/desk-projekt',cookie,{ ...fields, deskLink:desk.url.origin+'/#projects/'+projectId });
      assert.equal(preview.status,valid ? 200 : 422);
      const previewHtml = await preview.text();
      if (valid) assert.match(previewHtml,/Synthetisches Desk-Projekt/);
      assert.equal(calls,valid ? 1 : 0);
      assert.equal(warnings().length,warning ? 1 : 0);
      const publicText = (await ready.text()) + (await signIn.text());
      assert.ok(!publicText.includes(token) && !dispo.includes(token) && !previewHtml.includes(token) && !server.output().includes(token));
      assert.ok(!server.output().includes(desk.url.origin));
      assert.ok(!publicText.includes(desk.url.origin));
      if (!valid) assert.ok(!dispo.includes(desk.url.origin) && !previewHtml.includes(desk.url.origin));
    } finally { await server.close(); }
  }
});
