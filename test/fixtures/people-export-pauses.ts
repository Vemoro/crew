import { mock } from 'bun:test';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { Client } from 'pg';

const directory = process.env.CREW_TEST_EXPORT_PAUSE_DIRECTORY!;
const destination = process.env.CREW_TEST_EXPORT_DESTINATION!;
const writeFile = fs.writeFileSync;
let pauseOnPdf = process.env.CREW_TEST_EXPORT_PAUSE_AFTER_PDF === '1';

function pause(stage: string) {
  writeFile(join(directory, `${stage}.ready`), '');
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

const mkdtemp = fs.mkdtempSync;
const mkdir = fs.mkdirSync;
const stagingPrefix = join(fs.realpathSync.native(dirname(destination)), '.crew-profilexport-');
mock.module('node:fs', () => ({
  ...fs,
  mkdirSync: new Proxy(mkdir, {
    apply(create, receiver, args) {
      if (args[0] === destination) pause('files');
      return Reflect.apply(create, receiver, args);
    },
  }),
  mkdtempSync: new Proxy(mkdtemp, {
    apply(create, receiver, args) {
      if (args[0] === stagingPrefix) pause('files');
      return Reflect.apply(create, receiver, args);
    },
  }),
  writeFileSync: new Proxy(writeFile, {
    apply(write, receiver, args) {
      const result = Reflect.apply(write, receiver, args);
      if (pauseOnPdf && typeof args[0] === 'number' && Buffer.isBuffer(args[1])) {
        pauseOnPdf = false;
        pause('pdf');
      }
      return result;
    },
  }),
}));
