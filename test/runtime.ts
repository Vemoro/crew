import { randomBytes } from 'node:crypto';
import { createPool, type Query } from '../src/server/db';
import { createPerson, type Role } from '../src/server/auth';
import { migrate } from '../src/server/schema';

export type FormFields = Record<string, string | number>;

export interface FormRequest {
  cookie?: string;
  data?: FormFields;
  expected?: number;
}

export function encodeForm(fields: FormFields) {
  return new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, String(value)]));
}

export function profileFormContext(html: string) {
  const context = /name="formContext" value="([a-f0-9]{64})"/.exec(html)?.[1];
  if (!context) throw new Error('Das Profilformular hat keinen Sitzungskontext.');
  return context;
}

export async function seedPerson(db: Query, email: string, name: string, password: string, role: Role = 'staff') {
  const person = await createPerson(db, email, name, await Bun.password.hash(password), role);
  await db.query("UPDATE people SET status='active' WHERE id=$1", [person.id]);
  return person;
}

export async function createTestDatabase({ initialize = true } = {}) {
  const base = process.env.CREW_TEST_DATABASE_URL;
  if (!base) throw new Error('CREW_TEST_DATABASE_URL muss auf eine PostgreSQL-Testinstanz zeigen.');
  const root = createPool(base);
  const name = `crew_test_${randomBytes(8).toString('hex')}`;
  const target = new URL(base);
  target.pathname = `/${name}`;
  await root.query(`CREATE DATABASE ${name}`);
  const pool = createPool(target.href);
  const close = async () => {
    await pool.end();
    try { await root.query(`DROP DATABASE ${name} WITH (FORCE)`); } finally { await root.end(); }
  };
  try {
    if (initialize) await migrate(pool);
    return { pool, url: target.href, close };
  } catch (error) {
    await close();
    throw error;
  }
}

function testServerEnvironment(url: string, origin: string, registration: string, trustedProxy: string, port: string) {
  return {
    ...process.env, HOST: '127.0.0.1', PORT: port, TZ: 'Europe/Berlin', DATABASE_URL: url,
    NITRO_HOST: '127.0.0.1', NITRO_PORT: port, NITRO_SSL_CERT: '', NITRO_SSL_KEY: '', NITRO_UNIX_SOCKET: '',
    CREW_ORIGIN: origin, CREW_AUTH_SECRET: 'synthetic-isolated-crew-test-signing-secret', CREW_REGISTRATION: registration,
    CREW_TRUSTED_PROXY: trustedProxy,
  };
}

const testServerCommand = [process.execPath, '.output/server/index.mjs'];

export async function startTestServer(url: string, origin: string, registration = 'open', trustedProxy = '', port?: number) {
  const listenPort = String(port ?? new URL(origin).port);
  const app = Bun.spawn(testServerCommand, { stdout: 'inherit', stderr: 'inherit',
    env: testServerEnvironment(url, origin, registration, trustedProxy, listenPort) });
  return waitForTestServer(app, listenPort);
}

export async function startDynamicTestServer(url: string, origin: string, registration: string, trustedProxy: string) {
  const app = Bun.spawn(testServerCommand, { stdout: 'pipe', stderr: 'inherit',
    env: { ...testServerEnvironment(url, origin, registration, trustedProxy, '0'), TEST: '' } });
  const port = Promise.withResolvers<string>();
  const timeout = setTimeout(() => port.reject(new Error('Der Crew-Testserver hat seinen Port nicht gemeldet.')), 5000);
  const decoder = new TextDecoder();
  let remainder = '';
  void app.stdout.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) {
      const lines = (remainder + decoder.decode(chunk, { stream: true })).split('\n');
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        const announced = /^➜ Listening on: http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(line.trim())?.[1];
        if (announced) port.resolve(announced);
      }
    },
    close() { port.reject(new Error('Der Crew-Testserver endete vor der Portmeldung.')); },
  })).catch(port.reject);
  try {
    const listenPort = await port.promise;
    await waitForTestServer(app, listenPort);
    return { app, port: Number(listenPort) };
  } catch (error) {
    await stopTestServer(app);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function waitForTestServer(app: ReturnType<typeof Bun.spawn>, listenPort: string) {
  const deadline = AbortSignal.timeout(5000);
  while (app.exitCode === null && !deadline.aborted) {
    try {
      const ready = await fetch(`http://127.0.0.1:${listenPort}/ready`, { signal: deadline });
      if (ready.ok && app.exitCode === null) return app;
    } catch { /* Der Server startet oder die Bereitschaftsfrist ist abgelaufen. */ }
    await Bun.sleep(50);
  }
  await stopTestServer(app);
  throw new Error('Der gebaute Crew-Server wurde nicht bereit.');
}

export async function stopTestServer(app?: ReturnType<typeof Bun.spawn>) {
  if (app && app.exitCode === null) {
    app.kill();
    await app.exited;
  }
}
