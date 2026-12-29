import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { defineConfig } from 'vite';
import { crewVersion, version } from './package.json';
import { setPublicAssetTimes } from './scripts/oci-build-times';
import { ociLicenseNotices } from './scripts/vite-oci-license-notices';

const buildCommit = process.env.CREW_BUILD_COMMIT?.trim() ?? '';
if (buildCommit && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(buildCommit)) {
  throw new Error('CREW_BUILD_COMMIT muss eine vollständige Git-Commit-ID sein.');
}
if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){3}$/.test(crewVersion) || version !== crewVersion.slice(0, crewVersion.lastIndexOf('.'))) {
  throw new Error('crewVersion muss vierteilig sein und mit den drei Stellen von version beginnen.');
}

const assetHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store' };

export default defineConfig({
  define: { __CREW_BUILD_COMMIT__: JSON.stringify(buildCommit.toLowerCase()) },
  optimizeDeps: { exclude: ['bun'] },
  ssr: { external: ['bun'] },
  plugins: [tanstackStart(), react(), nitro({
    preset: 'bun',
    plugins: ['./src/server/desk-startup.ts'],
    hooks: {
      'vite:compile:before': build => {
        if (process.env.CREW_OCI_BUNDLE_NOTICES === '1') return setPublicAssetTimes(build.options.output.publicDir);
      },
    },
    routeRules: {
      '/service-worker.js': { headers: { ...assetHeaders, 'Content-Security-Policy': "default-src 'none'; connect-src 'self'" } },
      '/manifest.webmanifest': { headers: { ...assetHeaders, 'Content-Type': 'application/manifest+json; charset=utf-8' } },
      '/crew.css': { headers: assetHeaders },
      '/dialogs.js': { headers: assetHeaders },
      '/pwa.js': { headers: assetHeaders },
    },
  }), ...(process.env.CREW_OCI_BUNDLE_NOTICES === '1' ? [ociLicenseNotices()] : [])],
});
