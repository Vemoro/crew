import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readmeLicenses, rolldownBindings, rolldownLicense } from './oci-license-references';

type Property = { name: string; value: string };
type Component = { purl?: string; version: string; properties?: Property[] };
type Candidate = { revision: string; digest: string; source_sha256: string; sbom_sha256: string };
type Lockfile = { packages: Record<string, unknown[]> };

const modules = '/app/node_modules';
const noticeName = /^(?:(?:third[-_ ]party[-_ ])?licen[cs]e|copying|notice|copyright)(?:[._-]|$)/i;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const property = (target: Component, name: string) =>
  target.properties?.find(item => item.name === `aquasecurity:trivy:${name}`)?.value;

function readPackageFile(path: string) {
  if (!path.startsWith(modules + '/') || !realpathSync(path).startsWith(modules + '/') || !lstatSync(path).isFile()) {
    throw new Error(`Unerwarteter npm-Dateipfad: ${path}`);
  }
  return readFileSync(path);
}

function packageFile(path: string) {
  const contents = readPackageFile(path);
  return { path, sha256: sha256(contents), size: contents.length };
}

function packageNotices(identity: string, folder: string) {
  const files = readdirSync(folder, { withFileTypes: true })
    .filter(entry => entry.isFile() && noticeName.test(entry.name))
    .map(entry => packageFile(join(folder, entry.name)))
    .sort((left, right) => left.path.localeCompare(right.path, 'en'));
  if (files.length > 0) return { files };

  const readme = readmeLicenses.get(identity);
  if (readme) {
    const file = packageFile(join(folder, 'README.md'));
    if (file.sha256 !== readme.sha256) throw new Error(`Lizenzreferenz weicht ab: ${identity}`);
    return { files: [file], source: readme.source };
  }
  const binding = rolldownBindings.get(identity);
  if (binding) {
    const native = packageFile(join(folder, binding.nativeFile));
    const license = packageFile(join(modules, 'rolldown', 'LICENSE'));
    const thirdParty = packageFile(join(modules, 'rolldown', 'THIRD-PARTY-LICENSE'));
    if (native.sha256 !== binding.nativeSha256 || license.sha256 !== rolldownLicense.licenseSha256
        || thirdParty.sha256 !== rolldownLicense.thirdPartySha256) {
      throw new Error(`Native Datei oder Lizenzreferenz weicht ab: ${identity}`);
    }
    return {
      files: [license, thirdParty],
      source: rolldownLicense.source,
      native,
    };
  }
  throw new Error(`Lizenzhinweis fehlt im OCI-Image: ${identity}`);
}

function packageIntegrities(lock: Lockfile) {
  const digests = new Map<string, string>();
  for (const entry of Object.values(lock.packages)) {
    const [identity] = entry;
    const checksum = entry.at(-1);
    if (typeof identity !== 'string' || typeof checksum !== 'string' || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(checksum)) continue;
    if (digests.has(identity) && digests.get(identity) !== checksum) {
      throw new Error(`Mehrdeutige npm-Paketquelle in bun.lock: ${identity}`);
    }
    digests.set(identity, checksum);
  }
  return digests;
}

function installedPackage(component: Component, integrities: Map<string, string>) {
  const purl = component.purl ?? '';
  const match = /^pkg:npm\/(.+)@([^?]+)(?:\?.*)?$/.exec(purl);
  const reportedPath = property(component, 'FilePath');
  if (!match || !reportedPath || reportedPath.startsWith('/') || decodeURIComponent(match[2]) !== component.version) {
    throw new Error(`Ungültiger npm-Eintrag in der SBOM: ${purl}`);
  }
  const name = decodeURIComponent(match[1]);
  const identity = `${name}@${component.version}`;
  const manifest = resolve('/', reportedPath);
  if (relative('/', manifest) !== reportedPath || !manifest.endsWith('/package.json')) {
    throw new Error(`Unerwarteter npm-Manifestpfad: ${reportedPath}`);
  }
  const manifestBytes = readPackageFile(manifest);
  const metadata = JSON.parse(manifestBytes.toString('utf8'));
  if (metadata.name !== name || metadata.version !== component.version) {
    throw new Error(`Installiertes npm-Manifest weicht von der SBOM ab: ${identity}`);
  }
  const integrity = integrities.get(identity);
  if (!integrity) throw new Error(`Paketquelle fehlt in bun.lock: ${identity}`);
  return {
    name,
    version: component.version,
    purl,
    manifest,
    manifest_sha256: sha256(manifestBytes),
    declared_license: metadata.license ?? metadata.licenses ?? null,
    registry_source: `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(component.version)}`,
    lock_integrity: integrity,
    notices: packageNotices(identity, dirname(manifest)),
  };
}

const [candidatePath, sbomPath, image] = process.argv.slice(2);
const candidate: Candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
const sbomBytes = readFileSync(sbomPath);
const sbom: { metadata: { component: Component }; components: Component[] } = JSON.parse(sbomBytes.toString('utf8'));
if (!image?.endsWith('@' + candidate.digest) || !/^sha256:[a-f0-9]{64}$/.test(candidate.digest)
    || sha256(sbomBytes) !== candidate.sbom_sha256
    || property(sbom.metadata.component, 'RepoDigest') !== image
    || property(sbom.metadata.component, 'Labels:org.opencontainers.image.revision') !== candidate.revision) {
  throw new Error('npm-Lizenzinventar und SBOM gehören nicht zum vorgesehenen OCI-Kandidaten.');
}
const lock = readFileSync('/app/bun.lock');
const integrities = packageIntegrities(Bun.JSONC.parse(lock.toString('utf8')) as Lockfile);
const npmComponents = sbom.components.filter(component => component.purl?.startsWith('pkg:npm/'));
const application = JSON.parse(readFileSync('/app/package.json', 'utf8'));
const applicationEntries = npmComponents.filter(component => property(component, 'FilePath') === 'app/package.json');
if (applicationEntries.length !== 1 || applicationEntries[0].purl !== `pkg:npm/${application.name}@${application.version}`
    || applicationEntries[0].version !== application.version) {
  throw new Error('Das Crew-Paketmanifest stimmt nicht mit der SBOM überein.');
}
const packages = npmComponents
  .filter(component => component !== applicationEntries[0])
  .map(component => installedPackage(component, integrities));
if (packages.length === 0) throw new Error('SBOM enthält keine npm-Pakete.');
console.log(JSON.stringify({
  revision: candidate.revision,
  digest: candidate.digest,
  source_sha256: candidate.source_sha256,
  sbom_sha256: candidate.sbom_sha256,
  lock_sha256: sha256(lock),
  application: {
    name: application.name,
    version: application.version,
    license_sha256: sha256(readFileSync('/app/LICENSE')),
  },
  packages,
}, null, 2));
