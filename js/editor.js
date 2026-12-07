// A code block: highlighted, editable (for Rust), runnable on the Playground.

import { h, icons, toast } from './dom.js';
import { highlight } from './highlight.js';
import { execute, playgroundUrl, formatStderr, formatStdout } from './playground.js';

const CRATES = /\b(tokio|tokio_util|tokio_stream|serde|serde_json|anyhow|thiserror|rand|regex|clap|reqwest|futures|bytes|chrono|itertools|rayon|crossbeam|sha2|hmac|base64|uuid|rusqlite|tracing|tracing_subscriber|toml|socket2|url|mio|hyper)::/;
const LANG_FILE = { toml: 'Cargo.toml', bash: 'terminal', sh: 'terminal', console: 'terminal', text: 'output', rust: 'main.rs' };

/**
 * @param {{lang:string, flags:Set<string>, file:string, code:string}} block
 * @param {{storeKey?: string, initial?: string, onChange?: (code:string)=>void}} opts
 */
export function codeBlock(block, opts = {}) {
  const { lang, flags } = block;
  const isRust = lang === 'rust' || lang === 'rs';
  const original = block.code;
  const hasMain = /\bfn\s+main\s*\(/.test(original);
  const hasTests = /#\[test\]|#\[tokio::test\]/.test(original);
  const runnable = isRust && !flags.has('norun') && (hasMain || hasTests);
  const fails = flags.has('fails');
  const usesCrates = isRust && CRATES.test(original);

  let fileName = block.file || LANG_FILE[lang] || lang;
  if (isRust && !block.file) fileName = hasMain ? 'src/main.rs' : 'src/lib.rs';

  const root = h('figure.code' + (isRust ? '' : '.plain'));
  root.style.margin = '0';

  const tags = [];
  if (fails) tags.push(h('span.tag.fails', { title: 'This example is meant to fail: run it to read the compiler error' }, 'does not compile'));
  if (usesCrates) tags.push(h('span.tag.crates', { title: 'Uses crates from crates.io; the Playground has them installed' }, 'uses crates'));
  const editedTag = h('span.tag.edited', { hidden: true }, 'edited');
  tags.push(editedTag);

  const runBtn = runnable ? h('button.run', { type: 'button', title: 'Run on the Rust Playground (Ctrl+Enter)', html: `${icons.play}<span>${fails ? 'Compile' : hasMain ? 'Run' : 'Test'}</span>` }) : null;
  const resetBtn = h('button', { type: 'button', hidden: true, title: 'Undo your edits', html: `${icons.reset}<span class="label-text">Reset</span>` });
  const copyBtn = h('button', { type: 'button', title: 'Copy code', html: `${icons.copy}<span class="label-text">Copy</span>` });
  const playLink = isRust ? h('a', { href: '#', target: '_blank', rel: 'noopener', title: 'Open in the Rust Playground', html: `${icons.ext}<span class="label-text">Playground</span>` }) : null;

  const head = h('figcaption.code-head', h('span.file', fileName, ...tags), runBtn, resetBtn, copyBtn, playLink);

  const pre = h('pre');
  const codeEl = h('code');
  pre.append(codeEl);
  const gutter = h('div.gutter', { 'aria-hidden': 'true' });
  const editor = h('div.editor' + (runnable ? '' : '.readonly'), gutter, pre);
  let textarea = null;

  const render = (text) => {
    codeEl.innerHTML = highlight(text, lang) + '\n';
    const lines = text.split('\n').length;
    gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
  };

  let current = opts.initial ?? original;
  render(current);

  if (runnable) {
    textarea = h('textarea', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': `Editable code: ${fileName}` });
    textarea.value = current;
    editor.append(textarea);
    const sync = () => {
      current = textarea.value;
      render(current);
      const edited = current !== original;
      editedTag.hidden = !edited;
      resetBtn.hidden = !edited;
      opts.onChange?.(current);
    };
    textarea.addEventListener('input', sync);
    textarea.addEventListener('scroll', () => { pre.scrollLeft = textarea.scrollLeft; });
    textarea.addEventListener('keydown', (e) => keys(e, textarea, sync, () => runBtn.click()));
    textarea.addEventListener('focus', () => root.classList.add('focus'));
    textarea.addEventListener('blur', () => root.classList.remove('focus'));
    resetBtn.addEventListener('click', () => { textarea.value = original; sync(); textarea.focus(); });
    if (current !== original) { editedTag.hidden = false; resetBtn.hidden = false; }
  }

  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(current);
      toast('Copied to clipboard');
    } catch {
      toast('Copy failed: select the code and press Ctrl+C');
    }
  });
  playLink?.addEventListener('click', () => { playLink.href = playgroundUrl(current); });

  root.append(head, editor);

  if (runBtn) {
    const out = h('div.output', { hidden: true, 'aria-live': 'polite' });
    root.append(out);
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      out.hidden = false;
      out.innerHTML = '<div class="output-head"><span><span class="spinner"></span>Compiling on play.rust-lang.org…</span></div>';
      const started = performance.now();
      try {
        const r = await execute(current, { tests: !hasMain && hasTests });
        const secs = ((performance.now() - started) / 1000).toFixed(1);
        const status = r.success
          ? `<span class="o-cargo">finished</span> in ${secs}s`
          : `<span class="o-exit-bad">${r.exitDetail ? escText(r.exitDetail) : 'failed'}</span> after ${secs}s`;
        out.innerHTML = `<div class="output-head"><span>${status}</span><button type="button">Clear</button></div>`;
        const body = h('pre');
        let html = '';
        const stderr = cleanStderr(r.stderr || '');
        if (stderr) html += formatStderr(stderr);
        if (r.stdout) html += (html ? '\n\n' : '') + `<span class="o-stdout">${formatStdout(r.stdout)}</span>`;
        if (!html) html = '<span class="o-dim">(no output)</span>';
        body.innerHTML = html;
        out.append(body);
        out.querySelector('button').addEventListener('click', () => { out.hidden = true; out.innerHTML = ''; });
      } catch (e) {
        out.innerHTML = `<div class="output-head"><span class="o-err">could not run</span></div><pre>${escText(e.message)}</pre>`;
      } finally {
        runBtn.disabled = false;
      }
    });
  }
  return root;
}

// Drop the Playground's own boilerplate lines but keep real diagnostics.
function cleanStderr(s) {
  return s
    .split('\n')
    .filter((l) => !/^\s*(Compiling playground|Running `target|Running unittests|Doc-tests playground)/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escText(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}

// Editor keys: Tab indents, Shift+Tab dedents, Enter keeps indentation,
// Ctrl+Enter runs, Esc leaves the editor so Tab moves focus again.
function keys(e, ta, sync, run) {
  const { selectionStart: s, selectionEnd: end, value: v } = ta;
  if (e.key === 'Escape') {
    ta.blur(); // lets keyboard users Tab out of the editor
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    run();
    return;
  }
  if (e.key === 'Tab' && !e.altKey && !e.ctrlKey) {
    if (e.shiftKey) {
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      const strip = /^ {1,4}/.exec(v.slice(lineStart))?.[0].length || 0;
      if (strip) {
        ta.setRangeText('', lineStart, lineStart + strip, 'end');
        ta.setSelectionRange(Math.max(lineStart, s - strip), Math.max(lineStart, end - strip));
        sync();
      }
      e.preventDefault();
      return;
    }
    e.preventDefault();
    ta.setRangeText('    ', s, end, 'end');
    sync();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    const lineStart = v.lastIndexOf('\n', s - 1) + 1;
    const indent = /^\s*/.exec(v.slice(lineStart, s))[0];
    const extra = /[{([]\s*$/.test(v.slice(lineStart, s)) ? '    ' : '';
    e.preventDefault();
    ta.setRangeText('\n' + indent + extra, s, end, 'end');
    sync();
  }
}
