// Runs the security (RLS) tests against a throwaway Postgres in Docker.
//   node supabase/tests/run.mjs
// It starts a container, loads stubs for Supabase's auth and storage schemas, applies every
// migration in order, runs each tests/NN_*.sql file, prints PASS lines, and removes the container.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const here = import.meta.dirname;
const root = join(here, '..');
const name = 'fpv-rls-test-' + process.pid;
const image = process.env.PG_IMAGE || 'postgres:16-alpine';

const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', ...opts });
const psql = (sql, label) => {
  const r = spawnSync('docker', ['exec', '-i', name, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: sql,
    encoding: 'utf8',
  });
  const out = (r.stdout + r.stderr).split('\n').filter((l) => l.trim());
  for (const l of out) {
    const m = l.match(/NOTICE:\s*(.*)/);
    if (m) { if (!/skipping$/.test(m[1])) console.log('  ' + m[1]); }
    else if (/ERROR|FATAL/.test(l)) console.log('  ' + l);
  }
  if (r.status !== 0) throw new Error(`${label} failed`);
};

let failed = false;
try {
  docker(['run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_PASSWORD=test', image], { stdio: 'pipe' });
  for (let i = 0; i < 60; i++) {
    const r = spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres'], { encoding: 'utf8' });
    if (r.status === 0) {
      // pg_isready can say yes during the init restart; check a real query works
      const q = spawnSync('docker', ['exec', name, 'psql', '-U', 'postgres', '-c', 'select 1'], { encoding: 'utf8' });
      if (q.status === 0) break;
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  await new Promise((ok) => setTimeout(ok, 1500));
  const migrations = readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  const tests = readdirSync(here).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
  const only = process.argv[2];
  for (const t of tests) {
    if (only && !t.includes(only)) continue;
    // every test file gets a fresh database, so tests never depend on each other
    psql('set client_min_messages=warning; drop database if exists t; create database t;', 'reset');
    const setup =
      '\\c t\n' +
      readFileSync(join(here, 'stubs.sql'), 'utf8') +
      '\n' +
      migrations.map((m) => readFileSync(join(root, 'migrations', m), 'utf8')).join('\n');
    console.log(`\n${t}`);
    try {
      psql(setup + '\n' + readFileSync(join(here, t), 'utf8'), t);
    } catch (e) {
      failed = true;
      console.log('  FAIL ' + e.message);
    }
  }
} finally {
  spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
}
if (failed) {
  console.log('\nSome security tests failed.');
  process.exit(1);
}
console.log('\nAll security tests passed.');
