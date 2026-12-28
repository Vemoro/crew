import assert from 'node:assert/strict';
import { test } from 'node:test';
import { first, writeTransaction } from '../src/server/db';
import { correctShiftCapacity, shiftCapacityPath } from '../src/server/planning';
import { createHttpTest, encodeForm, profileFormContext, seedPerson, type FormFields } from './runtime';

test('Platzkorrektur und Einteilung richten sich nach dem bestätigten Besetzungsstand', async t => {
  const { pool, start } = await createHttpTest(t);
  const password = 'synthetic-crew-capacity';
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Beispiel', password, 'admin');
  const second = await seedPerson(pool, 'planung@example.test', 'Planung Beispiel', password, 'admin');
  const assigned = await seedPerson(pool, 'mira@example.test', 'Mira Beispiel', password);
  const interested = await seedPerson(pool, 'leni@example.test', 'Leni Beispiel', password);
  const invited = await seedPerson(pool, 'kim@example.test', 'Kim Beispiel', password);
  await pool.query(`
    INSERT INTO events(id,title,location,instructions) VALUES (10,'Stadtfest','Musterhalle','Treffpunkt Tor 4');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility,anonymous_assigned,cancelled_at)
    SELECT id,10,format('Aufbau %s',id),format('2099-01-%sT11:00:00Z',id),format('2099-01-%sT13:00:00Z',id),
      3,8000,'[]','["Tor?"]',visibility,1,cancelled_at
    FROM (VALUES (11,'pool',NULL),(12,'invite',NULL),(13,'draft',NULL),(14,'pool','2026-01-01T10:00:00Z')) AS f(id,visibility,cancelled_at)`);
  await pool.query(`INSERT INTO responses(shift,person,status,answers)
    SELECT id,$1::integer,'assigned','["Tor 4"]' FROM shifts
    UNION ALL SELECT id,$2::integer,'interested','["Tor 2"]' FROM shifts`, [assigned.id, interested.id]);
  await pool.query('INSERT INTO invitations(shift,person) VALUES(12,$1),(12,$2),(12,$3)', [assigned.id, interested.id, invited.id]);
  const origin = await start();
  const request = (path: string, cookie = '', data?: FormFields) => fetch(origin + path, {
    method: data ? 'POST' : 'GET', redirect: 'manual', proxy: false,
    headers: { origin, Cookie: cookie }, body: data && encodeForm(data),
  });
  async function login(email: string, home = '/dispo') {
    const response = await request('/anmelden', '', { email, password });
    assert.equal(response.status, 303);
    const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    return { cookie, context: profileFormContext(await (await request(home, cookie)).text()) };
  }
  const dispo = await login(admin.email);
  const colleague = await login(second.email);
  const staff = await login(assigned.email, '/');
  const candidate = await login(invited.email, '/');
  const snapshot = async (id: number) => ({
    shift: await first<Record<string, unknown>>(pool, 'SELECT * FROM shifts WHERE id=$1', [id]),
    responses: (await pool.query('SELECT * FROM responses WHERE shift=$1 ORDER BY person', [id])).rows,
    decisions: (await pool.query('SELECT * FROM placement_decisions WHERE shift=$1 ORDER BY id', [id])).rows,
  });
  const correct = (shift: number, revision: number, slots: number, session = dispo) =>
    request(shiftCapacityPath, session.cookie, { shift, revision, slots, formContext: session.context });
  const place = (shift: number, placementRevision?: number, session = colleague) =>
    request('/dispo/einteilen', session.cookie, { shift, person: interested.id, revision: 1, formContext: session.context,
      ...(placementRevision === undefined ? {} : { placementRevision }) });
  const initial = await snapshot(11);
  for (const [session, status] of [[staff, 404], [{ cookie: '', context: dispo.context }, 422],
    [{ cookie: colleague.cookie, context: dispo.context }, 422]] as const) {
    assert.equal((await correct(11, 1, 4, session)).status, status);
  }
  for (const shift of [13, 14]) {
    const before = await snapshot(shift);
    assert.equal((await correct(shift, 1, 4)).status, 422);
    assert.deepEqual(await snapshot(shift), before);
  }
  for (const slots of [0, 1000, 1, 2.5]) {
    const invalid = await correct(11, 1, slots);
    assert.equal(invalid.status, 422);
    assert.match(await invalid.text(), /name="slots"[^>]+aria-invalid|aria-invalid="true"[^>]+name="slots"/);
  }
  const legacyPlacement = await place(11);
  assert.equal(legacyPlacement.status, 422);
  assert.match(await legacyPlacement.text(), /Besetzung hat sich geändert[\s\S]+2 von 3 Plätzen besetzt/);
  assert.deepEqual(await snapshot(11), initial);
  assert.equal((await correct(11, 1, 3)).status, 303);
  assert.deepEqual(await snapshot(11), initial);

  async function waitForAdvisoryBlocked(count: number) {
    for (let attempt = 0; attempt < 160; attempt++) {
      const locks = await first<{ total: number }>(pool,
        "SELECT count(*)::integer AS total FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND wait_event='advisory'");
      if (locks?.total === count) return;
      await Bun.sleep(20);
    }
    assert.fail('Die Dispo-Anfragen haben nicht gleichzeitig auf die Schreibsperre gewartet.');
  }
  async function race(leading: () => Promise<Response>, trailing: () => Promise<Response>) {
    const queued: Promise<Response>[] = [];
    await writeTransaction(pool, async () => {
      queued.push(leading());
      await waitForAdvisoryBlocked(1);
      queued.push(trailing());
      await waitForAdvisoryBlocked(2);
    });
    return Promise.all(queued);
  }

  const [booked, oldCapacity] = await race(() => place(11, 1), () => correct(11, 1, 2));
  assert.equal(booked.status, 303);
  assert.equal(oldCapacity.status, 422);
  assert.match(await oldCapacity.text(), /Besetzung hat sich geändert[\s\S]+3 von 3 Plätzen besetzt/);
  assert.equal((await correct(11, 2, 4)).status, 303);
  const after = await snapshot(11);
  assert.equal((await place(11, 1)).status, 303);
  assert.deepEqual(await snapshot(11), after);
  assert.deepEqual(after.shift, { ...initial.shift, slots: 4, placement_revision: 3 });
  assert.equal(after.decisions.length, 1);
  assert.equal(after.responses[1].answers, initial.responses[1].answers);

  const privateBefore = await snapshot(12);
  const candidateDetail = async () => (await request('/schichten/12', candidate.cookie)).text();
  const candidateHome = async () => (await request('/', candidate.cookie)).text();
  assert.match(await candidateDetail(), /Für die Schicht bewerben[\s\S]+Interesse melden/);
  assert.doesNotMatch(await candidateHome(), /Für die Nachbesetzung vormerken/);
  const [reduced, oldPlacement] = await race(() => correct(12, 1, 2), () => place(12, 1));
  assert.equal(reduced.status, 303);
  assert.equal(oldPlacement.status, 422);
  assert.match(await oldPlacement.text(), /Besetzung hat sich geändert[\s\S]+2 von 2 Plätzen besetzt/);
  assert.match(await (await place(12, 2)).text(), /Alle Plätze sind bereits besetzt/);
  assert.deepEqual(await snapshot(12), {
    ...privateBefore, shift: { ...privateBefore.shift, slots: 2, placement_revision: 2 },
  });
  assert.match(await candidateDetail(), /2 von 2 Plätzen besetzt[\s\S]+Interesse für die Nachbesetzung melden/);
  assert.match(await candidateHome(), /href="\/schichten\/12"[^>]*>Für die Nachbesetzung vormerken/);
  assert.match(await (await request('/schichten/12', staff.cookie)).text(), /80,00\s€/);
  assert.equal((await correct(12, 2, 4)).status, 303);
  assert.match(await candidateDetail(), /Für die Schicht bewerben[\s\S]+Interesse melden/);
  assert.doesNotMatch(await candidateHome(), /Für die Nachbesetzung vormerken/);
});

test('Platzkorrektur prüft den Beginn nach einer wartenden Schichtsperre', async t => {
  const { pool } = await createHttpTest(t);
  await pool.query(`INSERT INTO events(id,title,location) VALUES (1,'Stadtfest','Musterhalle');
    INSERT INTO shifts(id,event,title,starts,ends,slots,cents,requirements,questions,visibility)
    VALUES (1,1,'Aufbau',(clock_timestamp()+interval '2 seconds')::text,'2099-01-03T13:00:00Z',3,8000,'[]','[]','pool')`);
  const locker = await pool.connect();
  let correction: Promise<void> | undefined;
  try {
    await locker.query('BEGIN');
    await locker.query('SELECT id FROM shifts WHERE id=1 FOR UPDATE');
    correction = writeTransaction(pool, db => correctShiftCapacity(db, 1, 1, 4));
    void correction.catch(() => {});
    let waiting = false;
    for (let attempt = 0; attempt < 80 && !waiting; attempt++) {
      await locker.query('SELECT pg_stat_clear_snapshot()');
      const state = await first<{ waiting: boolean }>(locker, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`);
      waiting = state?.waiting === true;
      if (!waiting) await Bun.sleep(20);
    }
    assert.ok(waiting, 'Die Korrektur wartet auf die Zeilensperre.');
    assert.equal((await first<{ future: boolean }>(locker, 'SELECT starts::timestamptz>clock_timestamp() AS future FROM shifts WHERE id=1'))?.future, true);
    await locker.query("SELECT pg_sleep(greatest(0,extract(epoch FROM starts::timestamptz-clock_timestamp()))+0.02) FROM shifts WHERE id=1");
  } finally {
    await locker.query('ROLLBACK');
    locker.release();
  }
  await assert.rejects(correction!, /Die Schicht hat bereits begonnen/);
  assert.deepEqual(await first(pool, 'SELECT slots,placement_revision FROM shifts WHERE id=1'), { slots: 3, placement_revision: 1 });
});
