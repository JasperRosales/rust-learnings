// Rc: several owners share one heap value; the last strong owner frees it.

import { h, panel, canvas, box, text, arrow } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'Reference counting with Rc and Weak', 'Rc::clone adds an owner and bumps the strong count; dropping an owner lowers it. The value is freed when strong reaches 0, even if Weak pointers remain.');
  let owners = [{ name: 'a', kind: 'strong' }];
  let alive = true;
  let n = 1;
  const log = [];
  const stage = h('div');
  const logEl = h('div.vout');
  const controls = h('div.vrow');
  body.append(controls, stage, logEl);

  const strong = () => owners.filter((o) => o.kind === 'strong').length;
  const weak = () => owners.filter((o) => o.kind === 'weak').length;

  function add(btnLabel, fn) {
    const b = h('button.vbtn', { type: 'button' }, btnLabel);
    b.addEventListener('click', () => { fn(); paint(); });
    controls.append(b);
  }

  add('Rc::clone(&a)', () => {
    if (!alive) return log.unshift('the value is gone; start over with Rc::new');
    const name = String.fromCharCode(97 + n++);
    owners.push({ name, kind: 'strong' });
    log.unshift(`let ${name} = Rc::clone(&a);   strong_count = ${strong()}`);
  });
  add('Rc::downgrade(&a)', () => {
    if (!alive) return log.unshift('cannot downgrade: no strong owner left');
    const name = 'w' + n++;
    owners.push({ name, kind: 'weak' });
    log.unshift(`let ${name} = Rc::downgrade(&a);   weak_count = ${weak()}`);
  });
  add('drop last strong', () => {
    const i = owners.map((o) => o.kind).lastIndexOf('strong');
    if (i < 0) return log.unshift('no strong owners left to drop');
    const [o] = owners.splice(i, 1);
    const s = strong();
    log.unshift(`drop(${o.name});   strong_count = ${s}${s === 0 ? '  -> value dropped, memory freed' : ''}`);
    if (s === 0) alive = false;
  });
  add('weak.upgrade()', () => {
    const w = owners.find((o) => o.kind === 'weak');
    if (!w) return log.unshift('no Weak pointer yet: press Rc::downgrade first');
    log.unshift(alive ? `${w.name}.upgrade() -> Some(Rc) (value still alive)` : `${w.name}.upgrade() -> None (value already dropped)`);
  });
  add('Rc::new again', () => {
    owners = [{ name: 'a', kind: 'strong' }];
    alive = true;
    n = 1;
    log.unshift('let a = Rc::new(String::from("shared"));   strong_count = 1');
  });

  function paint() {
    const rows = Math.max(owners.length, 2);
    const svg = canvas(460, rows * 40 + 30, 'Owners pointing at a shared value');
    svg.append(text(4, 14, 'stack (owners)', 'head'), text(270, 14, 'heap', 'head'));
    const hy = 24 + (rows * 40) / 2 - 40;
    svg.append(box(270, hy, 180, 80, alive ? 'warn' : 'dead'));
    svg.append(text(360, hy + 22, `strong: ${strong()}   weak: ${weak()}`, 'small', 'middle'));
    svg.append(text(360, hy + 46, alive ? '"shared"' : 'dropped', alive ? 'bold' : 'strike', 'middle'));
    svg.append(text(360, hy + 66, 'RcBox { counts, value }', 'tiny', 'middle'));
    owners.forEach((o, i) => {
      const y = 24 + i * 40;
      const isWeak = o.kind === 'weak';
      svg.append(box(4, y, 150, 30, isWeak ? 'info' : 'ok'));
      svg.append(text(14, y + 19, o.name, 'bold'));
      svg.append(text(146, y + 19, isWeak ? 'Weak<String>' : 'Rc<String>', 'tiny', 'end'));
      svg.append(arrow(154, y + 15, 268, hy + 40, isWeak ? 'info' : 'ink', { curve: 50, dash: isWeak }));
    });
    stage.innerHTML = '';
    stage.append(svg);
    logEl.textContent = log.slice(0, 8).join('\n') || 'let a = Rc::new(String::from("shared"));   strong_count = 1';
  }
  paint();
}
