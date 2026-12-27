import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Mehrzeilige Einsatzhinweise verwenden beim Anlegen und Korrigieren dieselbe sichtbare Textgrenze', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-multiline-event-instructions-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const origin = 'http://127.0.0.1:41768';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
  const password = 'synthetic-event-instructions';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  let cookie = '';
  const visit = (path: string, data?: FormFields) => handle(new Request(origin + path, {
    method: data ? 'POST' : 'GET', headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) },
    body: data && encodeForm(data),
  }));
  const login = await visit('/anmelden', { email: admin.email, password });
  assert.equal(login.status, 303);
  cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');

  const snapshot = async () => (await pool.query('SELECT id,location,instructions,revision FROM events ORDER BY id')).rows;
  const readForm = async (path: string) => {
    const html = await (await visit('/dispo')).text();
    const form = html.split(`<form action="${path}"`)[1]?.split('</form>')[0] ?? '';
    assert.ok(form);
    const get = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(form)?.[1] ?? '';
    return { formContext: profileFormContext(form), creationRequest: get('creationRequest'), event: get('event'), revision: get('revision') };
  };
  const makeText = (last: string) => 'a'.repeat(999) + '\n' + 'b'.repeat(999) + last;
  const asBrowserText = (text: string) => ' ' + text.replace('\n','\r\n') + ' ';
  for (const [path, last] of [['/dispo/einsatz','Z'],['/dispo/einsatz-korrigieren','Y']]) {
    const form = { ...(await readForm(path)), title: 'Synthetischer Einsatz', location: 'Musterhalle' + last };
    if (path === '/dispo/einsatz-korrigieren') {
      // A restored event may still contain the original CRLF encoding.
      await pool.query('UPDATE events SET instructions=$1', [makeText('Z').replace('\n','\r\n')]);
    }
    const previous = await snapshot();
    const text = makeText(last);

    const rejected = await visit(path, { ...form, instructions: asBrowserText(text + '!') });
    assert.equal(rejected.status, 422);
    const html = await rejected.text();
    assert.match(html, /name="instructions"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*name="instructions"/);
    assert.ok(html.includes(form.location));
    assert.ok(html.replace(/\r\n/g, '\n').includes(text + '!'));
    assert.deepEqual(await snapshot(), previous);

    const accepted = await visit(path, { ...form, instructions: asBrowserText(text) });
    assert.equal(accepted.status, 303);
    const current = await snapshot();
    assert.equal(current.length, 1);
    assert.equal(current[0].instructions, text);
    assert.equal(current[0].location, form.location);
    assert.equal(current[0].revision, (previous[0]?.revision ?? 0) + 1);
  }
});
