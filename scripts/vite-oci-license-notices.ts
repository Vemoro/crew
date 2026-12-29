import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';
import { readmeLicenses } from './oci-license-references';

const reportFile = 'crew-bundle-licenses.json';
const reportDirectory = '.crew-oci-notices';
const bundledLicense = { fileName: reportFile };
const viteEnvironments = new Set(['client', 'ssr', 'nitro']);

type LicenseNotice = {
  name: string;
  version: string;
  identifier?: string;
  text?: string;
};

function completeNotice(notice: LicenseNotice) {
  if (!notice.name || !notice.version || !notice.identifier) {
    throw new Error('Unvollständige Angaben im Lizenzinventar des Builds.');
  }
  if (notice.text?.trim()) return notice;
  const packageVersion = `${notice.name}@${notice.version}`;
  const reference = readmeLicenses.get(packageVersion);
  if (!reference || notice.identifier !== 'MIT') {
    throw new Error(`Lizenztext für ${packageVersion} fehlt im Build.`);
  }

  const require = createRequire(import.meta.url);
  const pgRequire = createRequire(require.resolve('pg/package.json'));
  const manifest = pgRequire.resolve(`${notice.name}/package.json`);
  const metadata = JSON.parse(readFileSync(manifest, 'utf8'));
  const readme = readFileSync(join(dirname(manifest), 'README.md'));
  if (metadata.name !== notice.name || metadata.version !== notice.version
      || createHash('sha256').update(readme).digest('hex') !== reference.sha256) {
    throw new Error(`Die Lizenzreferenz für ${packageVersion} weicht vom installierten Paket ab.`);
  }
  const sections = readme.toString('utf8').split(/^#{1,6}\s+/m);
  const license = sections.find(section => /^license\r?\n/i.test(section));
  const copyright = license?.indexOf('Copyright (c) ') ?? -1;
  const text = copyright >= 0 ? license?.slice(copyright).trim() : undefined;
  if (!text?.includes('Permission is hereby granted') || !text.includes('THE SOFTWARE IS PROVIDED')) {
    throw new Error(`Der MIT-Lizenzabschnitt für ${packageVersion} ist unvollständig.`);
  }
  return { ...notice, text, licenseSource: reference.source };
}

export function ociLicenseNotices(): Plugin {
  return {
    name: 'crew-oci-license-notices',
    apply: 'build',
    config: () => ({
      build: { license: bundledLicense },
      environments: { nitro: { build: { license: bundledLicense } } },
    }),
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const environment = this.environment.name;
        if (!viteEnvironments.has(environment)) {
          throw new Error(`Lizenzinventar für unerwartete Build-Umgebung ${environment}.`);
        }
        const asset = bundle[reportFile];
        if (asset?.type !== 'asset') {
          throw new Error(`Lizenzinventar für ${environment} fehlt im Build.`);
        }
        const source = typeof asset.source === 'string' ? asset.source : Buffer.from(asset.source).toString('utf8');
        const notices = JSON.parse(source) as LicenseNotice[];
        const report = notices.map(completeNotice);
        if (report.length === 0) {
          throw new Error(`Lizenzinventar für ${environment} ist leer.`);
        }
        mkdirSync(reportDirectory, { recursive: true });
        writeFileSync(join(reportDirectory, `${environment}.json`), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
        delete bundle[reportFile];
      },
    },
  };
}
