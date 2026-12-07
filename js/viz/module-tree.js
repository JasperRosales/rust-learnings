// A crate's module tree with pub toggles: can main() reach each item?

import { h, panel } from './kit.js';

const tree = {
  name: 'crate', file: 'src/main.rs', kind: 'mod', children: [
    { name: 'main', kind: 'fn', fixed: true },
    { name: 'net', file: 'src/net/mod.rs', kind: 'mod', pub: false, children: [
      { name: 'connect', kind: 'fn', pub: true },
      { name: 'tcp', file: 'src/net/tcp.rs', kind: 'mod', pub: false, children: [
        { name: 'Listener', kind: 'struct', pub: true },
        { name: 'handshake', kind: 'fn', pub: false },
      ] },
    ] },
    { name: 'config', file: 'src/config.rs', kind: 'mod', pub: false, children: [
      { name: 'Config', kind: 'struct', pub: true },
      { name: 'parse_line', kind: 'fn', pub: false },
    ] },
  ],
};

export function mount(frame) {
  const body = panel(frame, 'Module tree and visibility', 'Toggle pub on items, then click one to see if main() in the crate root can use it. Rule: a private item is visible only inside the module that defines it and that module\'s children.');
  const list = h('div', { style: { fontFamily: 'var(--font-mono)', fontSize: '0.8rem' } });
  const verdict = h('div.vout');
  body.append(list, verdict);
  let selected = null;

  function path(node, trail) { return [...trail, node]; }

  function reach(trail) {
    // trail: [crate, a, b, ..., item]. main lives in crate root, so the root's
    // direct children are visible to it; every deeper step must be pub.
    for (let i = 2; i < trail.length; i++) {
      if (!trail[i].pub) return { ok: false, blocker: trail[i], parent: trail[i - 1] };
    }
    return { ok: true };
  }

  function render(node, trail, depth) {
    const t = path(node, trail);
    const row = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 0', paddingLeft: `${depth * 22}px` } });
    if (depth > 0 && !node.fixed) {
      const tog = h('button.vbtn' + (node.pub ? '.on' : ''), { type: 'button', style: { fontFamily: 'var(--font-mono)', padding: '1px 6px', minWidth: '3.4em' }, 'aria-pressed': String(!!node.pub), title: 'Toggle pub' }, node.pub ? 'pub' : 'priv');
      tog.addEventListener('click', () => { node.pub = !node.pub; paint(); });
      row.append(tog);
    } else row.append(h('span', { style: { display: 'inline-block', minWidth: '3.4em' } }));
    const label = h('button', { type: 'button', style: { background: selected === node ? 'var(--oxide-soft)' : 'none', border: '1px solid ' + (selected === node ? 'var(--oxide)' : 'transparent'), borderRadius: '4px', padding: '1px 6px', fontFamily: 'inherit', fontSize: 'inherit', color: 'var(--ink)' } },
      h('span', { class: node.kind === 'mod' ? 't-kw' : 't-fn' }, node.kind + ' '), node.name, node.file ? h('span', { style: { color: 'var(--ink-3)' } }, `   ${node.file}`) : '');
    label.addEventListener('click', () => { selected = node; selTrail = t; paint(); });
    row.append(label);
    list.append(row);
    (node.children || []).forEach((c) => render(c, t, depth + 1));
  }

  let selTrail = null;
  function paint() {
    list.innerHTML = '';
    render(tree, [], 0);
    if (!selected || selected.kind === 'mod' && selTrail.length === 1) {
      verdict.textContent = 'Click an item (a fn or struct) to check it.';
      return;
    }
    const p = selTrail.map((n) => n.name).join('::');
    if (selected.fixed) { verdict.textContent = 'main is the entry point: crate::main.'; return; }
    const r = reach(selTrail);
    verdict.innerHTML = r.ok
      ? `<span class="ok">ok:</span> main can write <b>${p}</b>()  or  use ${p};`
      : `<span class="err">error[E0603]:</span> ${r.blocker.kind === 'mod' ? 'module' : r.blocker.kind} \`${r.blocker.name}\` is private\n  --> ${p}\n<span class="info">help:</span> mark it \`pub\` (or \`pub(crate)\`) inside ${r.parent.name === 'crate' ? 'the crate root' : '`' + r.parent.name + '`'}`;
  }
  paint();
}
