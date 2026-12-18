#!/usr/bin/env node
// Compiles, tests and runs every Rust example in content/lessons/*.md.
//
//   node tools/check-examples.mjs            # everything
//   node tools/check-examples.mjs borrowing  # only lessons whose id contains "borrowing"
//
// Block flags (words after ```rust):
//   fails    must NOT compile (checked with plain rustc)
//   panics   compiles, but is expected to exit with a non-zero status
//   norun    compile only; never executed (servers that run forever, network access)
//   nocheck  skipped entirely (fragments, crates this checker does not install)
// Needs: rustc + cargo on PATH. Uses ./.check as a scratch Cargo project.

import { readdirSync, readFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLesson } from '../js/md.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lessonsDir = join(root, 'content', 'lessons');
const work = join(root, '.check');
const filter = process.argv[2] || '';

// Recursively collect lesson files: content/lessons/<section>/<lesson>.md.
const lessonFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (entry.name.endsWith('.md')) lessonFiles.push(p);
  }
};
walk(lessonsDir);

const CARGO_TOML = `[package]
name = "examples"
version = "0.0.0"
edition = "2024"
publish = false

[dependencies]
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
thiserror = "2"
anyhow = "1"
rand = "0.10"
regex = "1"
chrono = { version = "0.4", features = ["serde"] }
rayon = "1"
itertools = "0.15"
sha2 = "0.11"
hmac = "0.13"
base64 = "0.23"
bytes = "1"
futures = "0.3"
uuid = { version = "1", features = ["v4"] }
rusqlite = { version = "0.43", features = ["bundled"] }
tracing = "0.1"
tracing-subscriber = "0.3"
toml = "1"
clap = { version = "4", features = ["derive"] }
socket2 = { version = "0.6", features = ["all"] }
url = "2"
tokio-util = { version = "0.7", features = ["codec"] }
tokio-stream = "0.1"
mio = { version = "1", features = ["os-poll", "net"] }
axum = "0.8"
tower = { version = "0.5", features = ["util"] }
tower-http = { version = "0.6", features = ["trace", "cors"] }
reqwest = { version = "0.12", default-features = false, features = ["json", "rustls-tls"] }
http-body-util = "0.1"

[profile.dev]
debug = false
`;

const blocks = [];
for (const file of lessonFiles) {
  const id = file.replace(/\.md$/, '').split(/[\\/]/).pop();
  if (filter && !id.includes(filter)) continue;
  const lesson = parseLesson(readFileSync(file, 'utf8'));
  lesson.codes.forEach((c, i) => {
    if (c.lang !== 'rust' || c.flags.has('nocheck')) return;
    blocks.push({ id, i, ...c, name: `${id.replace(/-/g, '_')}__${i}` });
  });
}

rmSync(join(work, 'src'), { recursive: true, force: true });
mkdirSync(join(work, 'src', 'bin'), { recursive: true });
mkdirSync(join(work, 'fails'), { recursive: true });
writeFileSync(join(work, 'Cargo.toml'), CARGO_TOML);

const problems = [];
const good = blocks.filter((b) => !b.flags.has('fails'));
const bad = blocks.filter((b) => b.flags.has('fails'));

for (const b of good) {
  const hasMain = /\bfn\s+main\s*\(/.test(b.code);
  b.hasMain = hasMain;
  writeFileSync(join(work, 'src', 'bin', `${b.name}.rs`), hasMain ? b.code : `${b.code}\n\n#[allow(dead_code)]\nfn main() {}\n`);
}

// 1. Blocks marked `fails` must fail to compile.
for (const b of bad) {
  const path = join(work, 'fails', `${b.name}.rs`);
  writeFileSync(path, b.code);
  const type = /\bfn\s+main\s*\(/.test(b.code) ? 'bin' : 'lib';
  const r = spawnSync('rustc', ['--edition', '2024', '--crate-type', type, '--emit=metadata', '-o', join(work, 'fails', `${b.name}.rmeta`), path], { encoding: 'utf8' });
  if (r.status === 0) problems.push(`${b.id} #${b.i}: marked "fails" but it compiles`);
}

// 2. Everything else must compile (normal and test builds).
const cargo = (args) => spawnSync('cargo', args, { cwd: work, encoding: 'utf8', env: { ...process.env, RUSTFLAGS: '-A warnings' } });
if (good.length) {
  for (const args of [['build', '--bins', '--keep-going', '--message-format=short'], ['test', '--no-run', '--bins', '--no-fail-fast', '--message-format=short']]) {
    const r = cargo(args);
    if (r.status !== 0) {
      const errs = r.stderr.split('\n').filter((l) => /^src\/bin\/.*error|^error/.test(l));
      problems.push(`cargo ${args[0]} failed:\n  ${errs.slice(0, 40).join('\n  ')}`);
    }
  }
}

// 3. Run unit tests inside examples, then run each runnable binary.
if (good.length && !problems.some((p) => p.startsWith('cargo'))) {
  for (const b of good.filter((x) => /#\[(tokio::)?test\]/.test(x.code))) {
    const r = cargo(['test', '--bin', b.name, '-q']);
    const expectFail = b.flags.has('panics');
    if ((r.status === 0) === expectFail) problems.push(`${b.id} #${b.i}: tests ${expectFail ? 'passed but were expected to fail' : 'failed'}\n  ${r.stdout.split('\n').slice(-15).join('\n  ')}`);
  }
  const bin = (n) => join(work, 'target', 'debug', n);
  for (const b of good.filter((x) => x.hasMain && !x.flags.has('norun'))) {
    if (!existsSync(bin(b.name))) continue;
    const r = spawnSync(bin(b.name), [], { encoding: 'utf8', timeout: 15000, input: '' });
    const expectPanic = b.flags.has('panics');
    if (r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM') problems.push(`${b.id} #${b.i}: still running after 15 s (mark it norun?)`);
    else if ((r.status === 0) === expectPanic) problems.push(`${b.id} #${b.i}: exit ${r.status}${expectPanic ? ', expected a panic' : ''}\n  ${(r.stderr || '').trim().split('\n').slice(-6).join('\n  ')}`);
  }
}

console.log(`${blocks.length} Rust blocks checked (${bad.length} expected to fail).`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n`);
  console.log(problems.join('\n\n'));
  process.exit(1);
}
console.log('All examples behave as marked.');
