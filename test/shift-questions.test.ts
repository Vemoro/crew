import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submitPlanning } from '../src/server/actions';
import { writeTransaction } from '../src/server/db';
import { FormFieldError } from '../src/server/inputs';
import { newShiftAttempt } from '../src/server/shift-attempt';
import { createTestDatabase, seedPerson } from './runtime';

test('Ein Schichtentwurf speichert zehn vollständige Pflichtfragen mit LF und CRLF', async t => {
  const { pool, close } = await createTestDatabase();
  t.after(close);
  const admin = await seedPerson(pool, 'dispo@example.test', 'Dispo Muster', 'synthetic-shift-questions-password', 'admin');
  await pool.query("INSERT INTO events (id,title,location) VALUES (10,'Aufbau','Halle')");
  const questions = Array.from({ length: 10 }, (_, index) => String(index).repeat(200));
  const secret = 'synthetic-shift-questions-secret';
  const context = 'synthetic-shift-questions-context';
  const draft = (values: Record<string,string>) => {
    const form = new FormData();
    for (const [key,value] of Object.entries({
      event:'10',shiftAttempt:newShiftAttempt(secret,10,admin.auth_id),formContext:context,
      title:'Einlass',slots:'1',pay:'14,00',starts:'2099-05-09T12:00',ends:'2099-05-09T13:00', ...values,
    })) form.set(key,value);
    return writeTransaction(pool, db => submitPlanning(db, '/dispo/schicht', form, 'Europe/Berlin', admin.auth_id, secret, context));
  };
  const errorAt = (field: string) => (error: unknown) => error instanceof FormFieldError && error.field === field;
  await assert.rejects(draft({ questions: Array(11).fill('Frage').join('\r\n') }), errorAt('questions'));
  await assert.rejects(draft({ questions: 'x'.repeat(201) }), errorAt('questions'));
  await assert.rejects(draft({ apply: 'x'.repeat(101) }), errorAt('apply'));
  assert.equal((await pool.query('SELECT id FROM shifts')).rowCount,0);

  await draft({ questions: questions.join('\n'), apply:'Funk' });
  await draft({ questions: questions.join('\r\n') });
  const separated = [questions[0], '', ...questions.slice(1)];
  await draft({ questions: separated.join('\n') });
  await draft({ questions: separated.join('\r\n') });
  const result = await pool.query('SELECT questions,requirements FROM shifts ORDER BY id');
  assert.deepEqual(result.rows.map(row => JSON.parse(row.questions)),[questions,questions,questions,questions]);
  assert.deepEqual(JSON.parse(result.rows[0].requirements),[{name:'funk',timing:'apply'}]);
});
