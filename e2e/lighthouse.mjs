// Lighthouse on a phone profile against the built site, like the brief asks (performance and
// accessibility at least 90). Serves apps/web/dist itself, runs Lighthouse with Playwright's
// Chromium, prints the scores and fails below 90. It never scans, and Overpass is blocked anyway:
// the public Overpass servers ban addresses that send them automated traffic.
//   npm run build -w apps/web  (VITE_BACKEND=mock keeps it off the live database)
//   node e2e/lighthouse.mjs [path ...]
import { createServer } from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../apps/web/dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.map': 'application/json' };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(root, p);
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    file = join(root, 'index.html');
  }
  try {
    let body = await readFile(file);
    const immutable = p.startsWith('/assets/');
    const type = types[extname(file)] || 'application/octet-stream';
    const headers = { 'content-type': type, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' };
    // compress text like Cloudflare Pages does
    if (/text|javascript|json|manifest/.test(type) && /gzip/.test(req.headers['accept-encoding'] || '')) {
      body = gzipSync(body);
      headers['content-encoding'] = 'gzip';
    }
    res.writeHead(200, headers);
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(4190, ok));

const paths = process.argv.slice(2).length ? process.argv.slice(2) : ['/', '/privacy/'];
// Lighthouse attaches to this browser instead of starting its own
const browser = await chromium.launch({ args: ['--remote-debugging-port=9233'] });
let failed = false;
try {
  for (const path of paths) {
    const out = resolve(import.meta.dirname, `lighthouse-${path.replace(/\W+/g, '_') || 'home'}.json`);
    const code = await new Promise((ok) => {
      const p = spawn(`npx --yes lighthouse@12 http://localhost:4190${path} --port=9233 --only-categories=performance,accessibility,best-practices --form-factor=mobile --screenEmulation.mobile --blocked-url-patterns="*overpass*" --blocked-url-patterns="*/interpreter*" --output=json --output-path="${out}" --quiet`,
        { stdio: 'inherit', shell: true });
      p.on('exit', ok);
    });
    if (code !== 0) throw new Error('lighthouse failed');
    const r = JSON.parse(await readFile(out, 'utf8'));
    const score = (k) => Math.round(r.categories[k].score * 100);
    const a = r.audits;
    console.log(`${path}: performance ${score('performance')}, accessibility ${score('accessibility')}, best practices ${score('best-practices')}`);
    console.log(`  FCP ${a['first-contentful-paint'].displayValue}, LCP ${a['largest-contentful-paint'].displayValue}, TBT ${a['total-blocking-time'].displayValue}, CLS ${a['cumulative-layout-shift'].displayValue}`);
    for (const [id, au] of Object.entries(a)) if (au.score !== null && au.score < 0.9 && r.categories.accessibility.auditRefs.some((x) => x.id === id)) console.log(`  a11y: ${id}: ${au.title}`);
    if (score('performance') < 90 || score('accessibility') < 90) failed = true;
    await writeFile(out, JSON.stringify({ categories: r.categories, audits: Object.fromEntries(Object.entries(a).filter(([, v]) => v.score !== null && v.score < 0.9)) }, null, 1));
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
