import { mock } from 'bun:test';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

const directory = process.env.CREW_TEST_EXPORT_PAUSE_DIRECTORY!;
const destination = process.env.CREW_TEST_EXPORT_DESTINATION!;

function pause(stage: string) {
  fs.writeFileSync(join(directory, `${stage}.ready`), '');
  const deadline = Date.now() + 10_000;
  while (!fs.existsSync(join(directory, `${stage}.continue`))) {
    if (Date.now() >= deadline) throw new Error(`Testfreigabe fehlt: ${stage}`);
    Bun.sleepSync(20);
  }
}

Client.prototype.query = new Proxy(Client.prototype.query, {
  apply(query, client, args) {
    const result = Reflect.apply(query, client, args);
    if (typeof args[0] !== 'string' || !args[0].startsWith('SELECT id,email,name,availability,')) return result;
    return Promise.resolve(result).then(profile => {
      pause('profile');
      return profile;
    });
  },
});

const mkdir = fs.mkdirSync;
mock.module('node:fs', () => ({ ...fs, mkdirSync: new Proxy(mkdir, {
  apply(create, receiver, args) {
    if (args[0] === destination) pause('files');
    return Reflect.apply(create, receiver, args);
  },
}) }));
