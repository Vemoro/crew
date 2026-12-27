import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCrewHandler } from '../src/server/request';
import { webConfig } from '../src/server/web-config';
import { qualificationName } from '../src/server/inputs';
import { createTestDatabase, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Neue Qualifikationsschlüssel sind stabil und Altwerte bleiben an ihre konkreten Bezüge gebunden', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const oldSecret = process.env.CREW_AUTH_SECRET;
  process.env.CREW_AUTH_SECRET = 'synthetic-qualification-key-test-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.CREW_AUTH_SECRET;
    else process.env.CREW_AUTH_SECRET = oldSecret;
  });
  const origin = 'http://127.0.0.1:41768';
  const handle = createCrewHandler(pool, pool, webConfig({ CREW_ORIGIN: origin }), 'Europe/Berlin');
  const password = 'synthetic-qualification-key-test-password';
  const adminUser = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const existing = await seedPerson(pool, 'alt@example.test', 'Altprofil', password);
  const recent = await seedPerson(pool, 'neu@example.test', 'Neuprofil', password);
  const long = 'ffi'.repeat(34);
  const short = 'j\u030c';
  const raw100 = 'a' + 'ﬃ'.repeat(33);
  const raw101 = 'aa' + 'ﬃ'.repeat(33);
  const normal100 = 'a' + 'ffi'.repeat(33);
  const longDraft = ['x'.repeat(1101), 'y'.repeat(1101)];
  assert.equal(qualificationName('J\u030c'), 'ǰ');
  assert.equal(qualificationName(qualificationName('J\u030c')), 'ǰ');
  assert.equal(normal100.length, 100);

  await pool.query("INSERT INTO events(title,location) VALUES ('Stadtfest','Musterhalle')");
  const requirements = (names: string[]) => JSON.stringify(names.map(name => ({ name, timing: 'apply' })));
  async function shift(title: string, names: string[], visibility: 'draft' | 'pool' | 'invite') {
    return (await pool.query(`INSERT INTO shifts(event,title,starts,ends,slots,cents,requirements,questions,visibility)
      VALUES (1,$1,'2099-01-03T11:00:00.000Z','2099-01-03T13:00:00.000Z',2,8000,$2,'["Treffpunkt?"]',$3) RETURNING id`,
    [title, requirements(names), visibility])).rows[0].id as number;
  }
  const offered = await shift('Offenes Angebot', [long, short], 'pool');
  const privateOffer = await shift('Persönliches Angebot', [long, short], 'invite');
  const withdrawnOffer = await shift('Rücknahme', [long, short], 'pool');
  const running = await shift('Laufende Einteilung', [short], 'pool');
  await pool.query('UPDATE shifts SET starts=$2,ends=$3 WHERE id=$1', [
    running, new Date(Date.now() - 600_000).toISOString(), new Date(Date.now() + 600_000).toISOString(),
  ]);
  await pool.query("INSERT INTO responses(shift,person,status,answers) VALUES($1,$2,'assigned','[]')",[running,existing.id]);
  const largeDraft = await shift('Großer Altentwurf', longDraft, 'draft');
  const shortDraft = await shift('Altentwurf kurz', [short], 'draft');
  const longSingle = await shift('Altentwurf lang', [long], 'draft');
  await pool.query(`INSERT INTO invitations(shift,person) VALUES ($1,$2);
    `, [privateOffer, existing.id]);
  for (const name of [long, short]) await pool.query("INSERT INTO qualification_requests(person,name,note,state) VALUES($1,$2,'Synthetische Altaufgabe','open')", [existing.id, name]);

  async function visit(path: string, cookie = '', data?: FormFields) {
    return handle(new Request(origin + path, { method: data ? 'POST' : 'GET', body: data && encodeForm(data),
      headers: { Origin: origin, Cookie: cookie } }));
  }
  async function login(email: string) {
    const response = await visit('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  }
  const admin = await login(adminUser.email);
  const old = await login(existing.email);
  const fresh = await login(recent.email);
  const adminPage = async (path = '/dispo') => (await visit(path, admin)).text();
  const context = profileFormContext(await adminPage());
  const recentContext = profileFormContext(await (await visit('/', fresh)).text());
  const oldHome = await (await visit('/', old)).text();
  const requestKeys = [...oldHome.matchAll(/\?nachforderung=([a-f0-9]+)#qualifikation-einreichen/g)].map(([, key]) => key);
  assert.equal(requestKeys.length, 2);
  const rawName = (html: string) => /name="name"[^>]+value="([^"]+)"/.exec(html)?.[1];
  async function currentOldRequest(key: string) {
    const html = await (await visit('/?nachforderung=' + key, old)).text();
    const name = rawName(html);
    assert.ok(name === long || name === short);
    return { name, requestKey: key, formContext: profileFormContext(html) };
  }
  const oldTasks = await Promise.all(requestKeys.map(currentOldRequest));
  const staleTask = oldTasks.find(task => task.name === long)!;
  const runningSelector = '/?nachweis-schicht=' + running + '&anforderung=1';
  assert.ok(oldHome.includes('/?nachweis-schicht=' + running));
  assert.match(await (await visit(runningSelector, old)).text(), /name="qualificationShiftKey"/);
  assert.doesNotMatch(await (await visit(runningSelector, fresh)).text(), /name="qualificationShiftKey"/);
  await pool.query("UPDATE qualification_requests SET state='withdrawn',revision=revision+1 WHERE person=$1 AND name=$2", [existing.id, long]);
  await pool.query("UPDATE qualification_requests SET state='open',revision=revision+1 WHERE person=$1 AND name=$2", [existing.id, long]);
  assert.equal((await visit('/qualifikation', old, staleTask)).status, 422);
  assert.equal((await pool.query('SELECT id FROM qualifications WHERE person=$1', [existing.id])).rowCount, 0);
  const resumedHome = await (await visit('/', old)).text();
  const resumedKeys = [...resumedHome.matchAll(/\?nachforderung=([a-f0-9]+)#qualifikation-einreichen/g)].map(([, key]) => key);
  for (const key of resumedKeys) {
    const task = await currentOldRequest(key);
    if (task.name === long) {
      assert.equal((await visit('/qualifikation', old, { ...task, name: 'ﬃ'.repeat(34) })).status, 422);
      assert.equal((await pool.query('SELECT state FROM qualification_requests WHERE person=$1 AND name=$2',
        [existing.id, long])).rows[0].state, 'open');
    }
    assert.equal((await visit('/qualifikation', old, task)).status, 303);
  }

  function selectionPath(shiftId: number, line: number) {
    return '/?nachweis-schicht=' + shiftId + '&anforderung=' + line;
  }
  async function selection(cookie: string, shiftId: number, line: number) {
    const html = await (await visit(selectionPath(shiftId, line), cookie)).text();
    const qualificationShiftKey = /name="qualificationShiftKey" value="([^"]+)"/.exec(html)?.[1];
    const name = rawName(html) ?? (line === 1 ? long : short);
    assert.ok(qualificationShiftKey);
    return { qualificationShift: shiftId, qualificationLine: line, qualificationShiftKey, name, formContext: profileFormContext(html) };
  }
  const forbidden = await (await visit(selectionPath(privateOffer, 1), fresh)).text();
  assert.match(forbidden, /Qualifikationsanforderung ist nicht mehr verfügbar/);
  assert.doesNotMatch(forbidden, /name="qualificationShiftKey"/);
  const staleShift = await selection(fresh, withdrawnOffer, 1);
  await pool.query('UPDATE shifts SET cancelled_at=clock_timestamp()::text WHERE id=$1', [withdrawnOffer]);
  assert.equal((await visit('/qualifikation', fresh, staleShift)).status, 422);
  const privateSelection = await selection(old, privateOffer, 1);
  const existingProof = await (await visit(selectionPath(privateOffer, 1), old)).text();
  assert.match(existingProof, /id="qualifikation-einreichen"/);
  assert.match(existingProof, /Nachweis bearbeiten:/);
  const wrongPrivate = { ...privateSelection, formContext: recentContext };
  assert.equal((await visit('/qualifikation', fresh, wrongPrivate)).status, 422);
  const invitation = (await pool.query('SELECT attempt FROM invitations WHERE shift=$1 AND person=$2',[privateOffer, existing.id])).rows[0].attempt;
  assert.equal((await visit('/einladung-ablehnen', old, { shift: privateOffer, invitation, formContext: privateSelection.formContext })).status, 303);
  assert.equal((await visit('/qualifikation', old, privateSelection)).status, 422);
  for (const name of [long, raw101]) {
    const invented = await visit('/qualifikation', fresh, { name, formContext: recentContext });
    assert.equal(invented.status, 422);
    assert.match(await invented.text(), /Bezeichnung und normalisierte Form/);
  }
  assert.equal((await pool.query('SELECT id FROM qualifications WHERE person=$1', [recent.id])).rowCount, 0);
  assert.match(await (await visit('/schichten/' + offered, fresh)).text(), /Bezeichnung aus Schichtanforderung übernehmen/);
  for (const line of [1, 2]) assert.equal((await visit('/qualifikation', fresh, await selection(fresh, offered, line))).status, 303);

  const request = { person: recent.id, formContext: context, note: 'Bitte prüfen' };
  for (const name of [raw101, 'Funk' + ' '.repeat(97)]) {
    const invalidRequest = await visit('/dispo/nachforderung', admin, { ...request, name });
    assert.equal(invalidRequest.status, 422);
    assert.match(await invalidRequest.text(), /Bezeichnung und normalisierte Form/);
  }
  assert.equal((await pool.query('SELECT name FROM qualification_requests WHERE person=$1', [recent.id])).rowCount, 0);
  for (const [raw, name] of [[raw100, normal100], ['J\u030c', 'ǰ'], ['Funk Dienst', 'funk dienst']]) {
    assert.equal((await visit('/dispo/nachforderung', admin, { ...request, name: raw })).status, 303);
    const home = await (await visit('/', fresh)).text();
    const tasks = [...home.matchAll(/\?nachforderung=([a-f0-9]+)#qualifikation-einreichen/g)].map(([, key]) => key);
    assert.equal(tasks.length, 1);
    const task = await (await visit('/?nachforderung=' + tasks[0], fresh)).text();
    assert.equal(rawName(task), name);
    const fields = { name, requestKey: tasks[0], formContext: recentContext };
    if (name === 'funk dienst') {
      const tooLong = await visit('/qualifikation', fresh, { ...fields, name: 'funk' + ' '.repeat(91) + 'dienst' });
      assert.equal(tooLong.status, 422);
      assert.match(await tooLong.text(), /Bezeichnung und normalisierte Form/);
      assert.equal((await pool.query('SELECT state FROM qualification_requests WHERE person=$1 AND name=$2',
        [recent.id, name])).rows[0].state, 'open');
    }
    assert.equal((await visit('/qualifikation', fresh, { ...fields, name: name === 'funk dienst' ? raw : name })).status, 303);
  }
  const state = (person: number) => pool.query('SELECT name,state FROM qualification_requests WHERE person=$1', [person]);
  assert.deepEqual((await state(existing.id)).rows.map(({name,state})=>[name,state]).sort(), [[long,'submitted'],[short,'submitted']].sort());
  assert.deepEqual((await pool.query('SELECT name FROM qualifications WHERE person=$1', [existing.id])).rows.map(row=>row.name).sort(), [long,short].sort());
  assert.deepEqual((await state(recent.id)).rows.map(({name,state})=>[name,state]).sort(),
    [normal100,'ǰ','funk dienst'].map(name => [name,'submitted']).sort());
  assert.deepEqual((await pool.query('SELECT name FROM qualifications WHERE person=$1', [recent.id])).rows.map(row=>row.name).sort(),
    [long,short,normal100,'ǰ','funk dienst'].sort());
  for (const id of (await pool.query('SELECT id FROM qualifications WHERE person=$1', [recent.id])).rows.map(row=>row.id)) {
    assert.equal((await visit('/dispo/nachweis', admin, {qualification:id, revision:1, formContext:context})).status, 303);
  }
  assert.doesNotMatch(await (await visit('/schichten/' + offered, fresh)).text(), /Vor der Bewerbung erforderlich/);

  const edit = { title: 'Planung', starts:'2099-01-03T12:00',ends:'2099-01-03T14:00',slots:2,pay:'80',questions:'Treffpunkt?',
    revision:1,formContext:context };
  assert.equal((await visit('/dispo/schicht-bearbeiten', admin, { ...edit, shift: largeDraft, apply: longDraft.join('\n') })).status, 303);
  assert.equal((await pool.query('SELECT requirements FROM shifts WHERE id=$1',[largeDraft])).rows[0].requirements, requirements(longDraft));
  for (const [draft, legacy] of [[shortDraft, short], [longSingle, long]] as const) {
    for (const stage of ['audience', 'publishAudience'] as const) {
      const result = await visit('/dispo/sichtbarkeit', admin, { [stage]:'pool', shift: draft, revision: 1, formContext: context });
      assert.equal(result.status, 422);
      const html = await result.text();
      assert.match(html, /data-error-line="1"/);
      assert.ok(html.includes(legacy));
      assert.match(html, /vor der Veröffentlichung/);
    }
    const template = await adminPage('/dispo?einsatz=1&schichtvorlage=' + draft);
    const creation = /<form[^>]+action="\/dispo\/schicht"[^>]*>[^]*?<\/form>/.exec(template)?.[0];
    const attempt = /name="shiftAttempt" value="([^"]+)"/.exec(creation ?? '')?.[1];
    assert.ok(attempt);
    const copy = await visit('/dispo/schicht', admin, { ...edit, event: 1, shiftAttempt: attempt, apply: legacy });
    assert.equal(copy.status, 422);
    assert.match(await copy.text(), /data-error-line="1"/);
    const movedCopy = await visit('/dispo/schicht', admin, { ...edit, event: 1, shiftAttempt: attempt, assign: legacy });
    assert.equal(movedCopy.status, 422);
    assert.match(await movedCopy.text(), /<textarea[^>]+name="assign"[^>]+data-error-line="1"/);
    assert.equal((await pool.query('SELECT visibility FROM shifts WHERE id=$1',[draft])).rows[0].visibility, 'draft');
  }
  const invalidDraft = await visit('/dispo/schicht-bearbeiten', admin, { ...edit, shift: shortDraft, apply: 'Funk\n' + raw101 });
  assert.equal(invalidDraft.status, 422);
  assert.match(await invalidDraft.text(), /data-error-line="2"/);
  const fixedDraft = await visit('/dispo/schicht-bearbeiten', admin, { ...edit, shift: shortDraft, apply: raw100 + '\nJ\u030c' });
  assert.equal(fixedDraft.status, 303);
  assert.equal((await pool.query('SELECT requirements FROM shifts WHERE id=$1',[shortDraft])).rows[0].requirements, requirements([normal100,'ǰ']));
  assert.equal((await visit('/dispo/sichtbarkeit', admin, { publishAudience: 'pool', shift: shortDraft, revision: 2, formContext: context })).status, 303);
  assert.doesNotMatch(await (await visit('/schichten/' + shortDraft, fresh)).text(), /Vor der Bewerbung erforderlich/);
});
