// Borrows drawn as bars over the lines where they are alive. Overlapping a
// mutable borrow with any other borrow is what the borrow checker rejects.

import { h, panel } from './kit.js';
import { rust } from '../highlight.js';

const scenarios = [
  {
    name: 'Readers, then a writer',
    code: [
      'let mut s = String::from("hi");',
      'let r1 = &s;',
      'let r2 = &s;',
      'println!("{r1} {r2}");',
      'let w = &mut s;',
      'w.push_str(" there");',
      'println!("{s}");',
    ],
    bars: [
      { label: 's (owner)', kind: 'owner', from: 1, to: 7 },
      { label: 'r1: &s', kind: 'shared', from: 2, to: 4 },
      { label: 'r2: &s', kind: 'shared', from: 3, to: 4 },
      { label: 'w: &mut s', kind: 'mut', from: 5, to: 6 },
    ],
    ok: true,
    verdict: 'Compiles. A borrow lasts until its <b>last use</b>, not until the end of the block (non-lexical lifetimes). <code>r1</code> and <code>r2</code> end on line 4, so the <code>&amp;mut</code> on line 5 overlaps nothing.',
  },
  {
    name: 'Reader still in use',
    code: [
      'let mut v = vec![1, 2, 3];',
      'let first = &v[0];',
      'v.push(4);',
      'println!("{first}");',
    ],
    bars: [
      { label: 'v (owner)', kind: 'owner', from: 1, to: 4 },
      { label: 'first: &v', kind: 'shared', from: 2, to: 4 },
      { label: 'push: &mut v', kind: 'mut', from: 3, to: 3 },
    ],
    bad: [3],
    ok: false,
    verdict: '<span class="lbl err">error[E0502]:</span> cannot borrow <code>v</code> as mutable because it is also borrowed as immutable. This is a real bug in other languages: <code>push</code> may reallocate the buffer and leave <code>first</code> pointing at freed memory.',
  },
  {
    name: 'Two writers',
    code: [
      'let mut n = 0;',
      'let a = &mut n;',
      'let b = &mut n;',
      '*a += 1;',
      '*b += 1;',
    ],
    bars: [
      { label: 'n (owner)', kind: 'owner', from: 1, to: 5 },
      { label: 'a: &mut n', kind: 'mut', from: 2, to: 4 },
      { label: 'b: &mut n', kind: 'mut', from: 3, to: 5 },
    ],
    bad: [3, 4],
    ok: false,
    verdict: '<span class="lbl err">error[E0499]:</span> cannot borrow <code>n</code> as mutable more than once at a time. One writer at a time is what makes data races impossible.',
  },
  {
    name: 'Outliving the owner',
    code: [
      'let r;',
      '{',
      '    let x = 5;',
      '    r = &x;',
      '}',
      'println!("{r}");',
    ],
    bars: [
      { label: 'x (owner)', kind: 'owner', from: 3, to: 5 },
      { label: 'r: &x', kind: 'shared', from: 4, to: 6 },
    ],
    bad: [6],
    ok: false,
    verdict: '<span class="lbl err">error[E0597]:</span> <code>x</code> does not live long enough. <code>x</code> is dropped at line 5 while <code>r</code> still points at it on line 6. A reference may never outlive the value it points to.',
  },
  {
    name: 'Fix: shorter borrow',
    code: [
      'let mut v = vec![1, 2, 3];',
      'let first = v[0];',
      'v.push(4);',
      'println!("{first}");',
    ],
    bars: [
      { label: 'v (owner)', kind: 'owner', from: 1, to: 4 },
      { label: 'v[0]: copy', kind: 'shared', from: 2, to: 2 },
      { label: 'push: &mut v', kind: 'mut', from: 3, to: 3 },
    ],
    ok: true,
    verdict: 'Compiles. <code>v[0]</code> copies the <code>i32</code> out, so the borrow lasts only for line 2. Copying a small value, cloning, or reordering lines are the usual fixes for E0502.',
  },
];

const ROW = 30;

export function mount(frame) {
  const body = panel(frame, 'Borrow timelines', 'Each bar is a borrow, drawn over the lines where it is alive. Blue is shared (&T), amber is mutable (&mut T). Pick a program.');
  const tabs = h('div.vtabs', { role: 'tablist' });
  const view = h('div', { style: { overflowX: 'auto' } });
  const verdict = h('div.viz-note', { 'aria-live': 'polite' });
  body.append(tabs, view);
  frame.append(verdict);

  const buttons = scenarios.map((sc, i) => {
    const b = h('button.vbtn', { type: 'button', role: 'tab' }, sc.name);
    b.addEventListener('click', () => show(i));
    tabs.append(b);
    return b;
  });

  function show(i) {
    const sc = scenarios[i];
    buttons.forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-selected', String(k === i)); });
    const bad = new Set(sc.bad || []);
    const lines = sc.code.map((l, n) =>
      `<div class="bt-line${bad.has(n + 1) ? ' bad' : ''}" style="height:${ROW}px"><i>${n + 1}</i>${rust(l) || ' '}</div>`).join('');
    const lanes = h('div.bt-lanes', { style: { height: `${sc.code.length * ROW}px`, gridTemplateColumns: `repeat(${sc.bars.length}, minmax(72px, 1fr))` } });
    sc.bars.forEach((bar) => {
      const lane = h('div.bt-lane');
      const conflict = bar.kind !== 'owner' && sc.bars.some((o) => o !== bar && o.kind !== 'owner' && (o.kind === 'mut' || bar.kind === 'mut') && o.from <= bar.to && bar.from <= o.to)
        && !sc.ok;
      const outlives = bar.kind !== 'owner' && sc.bars.some((o) => o.kind === 'owner' && bar.from >= o.from && bar.to > o.to);
      lane.append(h(`div.bt-bar.${bar.kind}${conflict || outlives ? '.clash' : ''}`, {
        style: { top: `${(bar.from - 1) * ROW + 4}px`, height: `${(bar.to - bar.from + 1) * ROW - 8}px` },
        title: `${bar.label}: lines ${bar.from}-${bar.to}`,
      }, h('span', bar.label)));
      lanes.append(lane);
    });
    view.innerHTML = '';
    view.append(h('div.bt', h('pre.bt-code', { html: lines }), lanes));
    verdict.innerHTML = (sc.ok ? '<span class="lbl ok">ok:</span> ' : '') + sc.verdict;
  }

  addStyles();
  show(0);
}

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  document.head.append(h('style', `
.bt { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 10px; align-items: start; min-width: 540px; }
.bt-code { margin: 0; background: var(--code-bg); color: var(--code-ink); border-radius: 6px; padding: 0; font-size: 0.76rem; overflow-x: auto; }
.bt-line { display: flex; align-items: center; white-space: pre; padding-right: 10px; border-left: 3px solid transparent; }
.bt-line i { width: 2.2em; text-align: right; margin-right: 10px; color: var(--ink-3); font-style: normal; flex: none; }
.bt-line.bad { background: var(--err-soft); border-left-color: var(--err); }
.bt-lanes { display: grid; gap: 6px; position: relative; }
.bt-lane { position: relative; background: repeating-linear-gradient(to bottom, transparent 0 29px, var(--line) 29px 30px); border-radius: 4px; }
.bt-bar { position: absolute; left: 4px; right: 4px; border-radius: 5px; border: 2px solid; display: flex; align-items: flex-start; padding: 2px 6px; overflow: hidden; }
.bt-bar span { font-family: var(--font-mono); font-size: 0.66rem; line-height: 1.3; color: var(--ink); }
.bt-bar.owner { border-color: var(--ink-3); background: color-mix(in srgb, var(--ink-3) 14%, transparent); }
.bt-bar.shared { border-color: var(--info); background: var(--info-soft); }
.bt-bar.mut { border-color: var(--warn); background: var(--warn-soft); }
.bt-bar.clash { border-color: var(--err); background: var(--err-soft); box-shadow: 0 0 0 2px var(--err-soft); }
`));
}
