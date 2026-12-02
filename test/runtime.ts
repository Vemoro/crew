import { randomBytes } from 'node:crypto';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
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
const originPreload = fileURLToPath(new URL('./server-origin.ts', import.meta.url));

export async function createHttpTest(t: TestContext, options?: { initialize?: boolean }) {
  const database = await createTestDatabase(options);
  let app: ReturnType<typeof Bun.spawn> | undefined;
  t.after(async () => {
    try { await stopTestServer(app); } finally { await database.close(); }
  });
  return { ...database, async start(registration = 'open') {
    const server = await startDynamicTestServer(database.url, { registration });
    app = server.app;
    return server.origin;
  } };
}

export async function startTestServer(url: string, origin: string, registration = 'open', trustedProxy = '', port?: number) {
  const listenPort = String(port ?? new URL(origin).port);
  const app = Bun.spawn(testServerCommand, { stdout: 'inherit', stderr: 'inherit',
    env: testServerEnvironment(url, origin, registration, trustedProxy, listenPort) });
  return waitForTestServer(app, listenPort);
}

export async function startDynamicTestServer(url: string, { origin, registration = 'open', trustedProxy = '' }: {
  origin?: string; registration?: string; trustedProxy?: string;
} = {}) {
  const startup = Promise.withResolvers<{ port: string; origin: string }>();
  let endpoint: { port: string; origin: string } | undefined;
  const app = Bun.spawn([testServerCommand[0], '--preload', originPreload, testServerCommand[1]], { stdout: 'pipe', stderr: 'inherit',
    env: { ...testServerEnvironment(url, '', registration, trustedProxy, '0'), TEST: '' },
    ipc(message) { if (endpoint && message === endpoint.origin) startup.resolve(endpoint); } });
  const timeout = setTimeout(() => startup.reject(new Error('Der Crew-Testserver hat Port und Origin nicht bestätigt.')), 5000);
  const decoder = new TextDecoder();
  let remainder = '';
  void app.stdout.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) {
      const lines = (remainder + decoder.decode(chunk, { stream: true })).split('\n');
      remainder = lines.pop() ?? '';
      for (const line of lines) {
        const announced = /^➜ Listening on: http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(line.trim())?.[1];
        if (announced && !endpoint) {
          endpoint = { port: announced, origin: origin ?? `http://127.0.0.1:${announced}` };
          app.send(endpoint.origin);
        }
      }
    },
    close() { startup.reject(new Error('Der Crew-Testserver endete vor der Startbestätigung.')); },
  })).catch(startup.reject);
  try {
    const ready = await startup.promise;
    await waitForTestServer(app, ready.port);
    return { app, port: Number(ready.port), origin: ready.origin };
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
      const ready = await fetch(`http://127.0.0.1:${listenPort}/ready`, { signal: deadline, proxy: false, redirect: 'manual' });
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
