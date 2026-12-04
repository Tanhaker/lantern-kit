// Assemble a ready-to-deploy Vercel folder for one app:
//   node deploy/build-vercel.mjs shelter   (or: survey)
// Output: ../lantern-deploy/<app>/ (outside the repo, so the Vercel CLI sees no git
// metadata) holding the built PWA plus api/sync/[space].mjs, a single bundled file.
// Then: cd ../lantern-deploy/<app> && vercel deploy --prod
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const app = process.argv[2];
if (app !== 'shelter' && app !== 'survey') {
  console.error('usage: node deploy/build-vercel.mjs <shelter|survey>');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, '..', 'lantern-deploy', app);

execSync(`npm run build -w @lantern-kit/app-${app}`, { cwd: root, stdio: 'inherit' });

// Clear the previous output but keep .vercel (the project link).
if (existsSync(out)) {
  for (const entry of ['api', 'assets', 'icons']) rmSync(join(out, entry), { recursive: true, force: true });
}
mkdirSync(join(out, 'api', 'sync'), { recursive: true });
cpSync(join(root, 'apps', app, 'dist'), out, { recursive: true });

await build({
  entryPoints: [join(root, 'deploy', 'vercel-sync.ts')],
  outfile: join(out, 'api', 'sync', '[space].mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  external: ['pg-native', 'pg-cloudflare'],
  // pg is CommonJS; give the ESM bundle a real require for Node built-ins.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});

writeFileSync(
  join(out, 'vercel.json'),
  JSON.stringify(
    {
      // Same region as the Supabase pooler (Seoul) to keep sync round trips short.
      regions: ['icn1'],
      headers: [
        { source: '/sw.js', headers: [{ key: 'cache-control', value: 'no-cache' }] },
        { source: '/manifest.webmanifest', headers: [{ key: 'cache-control', value: 'no-cache' }] },
      ],
    },
    null,
    2,
  ),
);

console.log(`\nReady: ${out}`);
