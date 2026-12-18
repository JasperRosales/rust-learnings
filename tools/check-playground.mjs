// Runs lesson examples on the real Rust Playground (play.rust-lang.org), the
// same service the app's Run button uses. The local checker builds against
// crates.io; this one catches differences in the Playground's crate versions
// and sandbox (networking is loopback-only there).
//
//   node tools/check-playground.mjs            examples that use crates or sockets
//   node tools/check-playground.mjs --all      every runnable example
//   node tools/check-playground.mjs tcp        only lessons whose id contains "tcp"
//
// Be gentle: requests run two at a time.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLesson } from '../js/md.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lessonsDir = join(root, 'content', 'lessons');
const args = process.argv.slice(2);
const all = args.includes('--all');
const filter = args.find((a) => !a.startsWith('--')) || '';

const CRATES = /\b(tokio|tokio_util|tokio_stream|serde|serde_json|anyhow|thiserror|rand|regex|clap|futures|bytes|chrono|itertools|rayon|sha2|hmac|base64|uuid|rusqlite|tracing|tracing_subscriber|toml|socket2|url|mio|reqwest)::/;
const NET = /std::net|tokio::net/;

const jobs = [];
const lessonFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (entry.name.endsWith('.md')) lessonFiles.push(p);
  }
};
walk(lessonsDir);
for (const file of lessonFiles) {
  const id = file.replace(/\.md$/, '').split(/[\\/]/).pop();
  if (filter && !id.includes(filter)) continue;
  parseLesson(readFileSync(file, 'utf8')).codes.forEach((c, i) => {
    if (c.lang !== 'rust' || c.flags.has('norun') || c.flags.has('nocheck')) return;
    const hasMain = /\bfn\s+main\s*\(/.test(c.code);
    const tests = !hasMain && /#\[(tokio::)?test\]/.test(c.code);
    if (!hasMain && !tests) return;
    if (!all && !CRATES.test(c.code) && !NET.test(c.code)) return;
    jobs.push({ id, i, code: c.code, tests, fails: c.flags.has('fails'), panics: c.flags.has('panics') });
  });
}

async function run(job) {
  const body = {
    channel: 'stable', mode: 'debug', edition: '2024', backtrace: false,
    crateType: job.tests ? 'lib' : 'bin', tests: job.tests, code: job.code,
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch('https://play.rust-lang.org/execute', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt === 2) return { error: String(e) };
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
}

const problems = [];
let done = 0;
async function worker() {
  while (jobs.length) {
    const job = jobs.shift();
    const r = await run(job);
    done++;
    const label = `${job.id} #${job.i}`;
    let problem = null;
    if (r.error) problem = `request failed: ${r.error}`;
    else {
      const compileError = /error(\[E\d+\])?:/.test(r.stderr) && !/Running `/.test(r.stderr);
      if (job.fails) {
        if (r.success || !compileError) problem = 'expected a compile error, but it compiled';
      } else if (!r.success && !job.panics) {
        const lines = r.stderr.split('\n').filter((l) => /^error|panicked|FAILED|timed out|Killed/i.test(l));
        problem = lines.slice(0, 4).join('\n  ') || r.stderr.slice(-400);
      } else if (job.panics && r.success && !job.tests) {
        problem = 'expected a panic or failing exit, but it succeeded';
      }
    }
    process.stdout.write(`${problem ? 'FAIL' : ' ok '} ${label}\n`);
    if (problem) problems.push(`${label}: ${problem}`);
  }
}

const total = jobs.length;
console.log(`Running ${total} examples on the Playground...`);
await Promise.all([worker(), worker()]);
console.log(`\n${done} examples run.`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n`);
  for (const p of problems) console.log(p + '\n');
  process.exit(1);
}
console.log('All examples behave as marked on the Playground.');
