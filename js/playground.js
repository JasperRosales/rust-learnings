// Runs code on the official Rust Playground (play.rust-lang.org), which
// allows cross-origin requests and ships the top crates (tokio, serde, ...).

import { esc } from './dom.js';

const API = 'https://play.rust-lang.org/execute';
const EDITION = '2024';

export async function execute(code, { tests = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'stable',
        mode: 'debug',
        edition: EDITION,
        crateType: tests ? 'lib' : 'bin',
        tests,
        code,
        backtrace: false,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`The Playground answered HTTP ${res.status}. Try again in a moment.`);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The Playground took longer than 45 s. Try again, or open the code in the Playground.');
    if (e instanceof TypeError) throw new Error('Could not reach play.rust-lang.org. Check your connection, or copy the code and run it locally with cargo run.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function playgroundUrl(code) {
  return `https://play.rust-lang.org/?version=stable&mode=debug&edition=${EDITION}&code=${encodeURIComponent(code)}`;
}

/** Colour cargo/rustc output the way a terminal would. Returns HTML. */
export function formatStderr(stderr) {
  return stderr
    .split('\n')
    .filter((l, i, all) => !(l === '' && i === all.length - 1))
    .map((line) => {
      let m;
      if ((m = /^(\s*)(Compiling|Finished|Running|Checking|Doc-tests|Blocking|Downloaded|Updating)(\s.*)?$/.exec(line))) {
        return `${m[1]}<span class="o-cargo">${m[2]}</span><span class="o-dim">${esc(m[3] || '')}</span>`;
      }
      if ((m = /^(error(?:\[E\d+\])?)(:.*)$/.exec(line))) return `<span class="o-err">${m[1]}</span><b>${esc(m[2])}</b>`;
      if ((m = /^(warning)(:.*)$/.exec(line))) return `<span class="o-warn">${m[1]}</span><b>${esc(m[2])}</b>`;
      if ((m = /^(\s*= )?(note|help)(:.*)$/.exec(line))) return `${esc(m[1] || '')}<span class="o-note">${m[2]}</span>${esc(m[3])}`;
      if ((m = /^(\s*(?:\d+\s*)?\|)(.*)$/.exec(line))) {
        const rest = esc(m[2]).replace(/^(\s*)([\^-][\^ -]*)(.*)$/, (all, sp, marks, label) =>
          `${sp}<span class="${marks.includes('^') ? 'o-err' : 'o-note'}">${marks}${label}</span>`);
        return `<span class="o-note">${esc(m[1])}</span>${rest}`;
      }
      if ((m = /^(\s*-->)(.*)$/.exec(line))) return `<span class="o-note">${esc(m[1])}</span>${esc(m[2])}`;
      if (/^\s*thread '.*' panicked/.test(line)) return `<span class="o-err">${esc(line)}</span>`;
      return `<span class="o-dim">${esc(line)}</span>`;
    })
    .join('\n');
}

export function formatStdout(stdout) {
  return esc(stdout)
    .replace(/^(test result: ok\.)/gm, '<span class="o-cargo">$1</span>')
    .replace(/^(test result: FAILED\.)/gm, '<span class="o-err">$1</span>')
    .replace(/\.\.\. ok$/gm, '... <span class="o-cargo">ok</span>')
    .replace(/\.\.\. FAILED$/gm, '... <span class="o-err">FAILED</span>');
}
