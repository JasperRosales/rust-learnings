// Static dispatch (monomorphisation) versus dynamic dispatch (vtables).

import { h, panel, canvas, box, text, arrow } from './kit.js';

export function mount(frame) {
  const body = panel(frame, 'Static versus dynamic dispatch', 'Generics are copied per concrete type at compile time. dyn Trait keeps one copy and looks the method up through a vtable at run time.');
  const tabs = h('div.vtabs');
  const stage = h('div');
  const note = h('p', { style: { fontSize: 'var(--fs-1)', color: 'var(--ink-2)', marginTop: '8px' } });
  body.append(tabs, stage, note);

  const modes = {
    static: {
      label: 'fn total<T: Shape>(s: &T)',
      draw(svg) {
        svg.append(text(6, 16, 'your source', 'head'), text(250, 16, 'what the compiler emits', 'head'));
        svg.append(box(6, 26, 200, 50, 'info'));
        svg.append(text(16, 46, 'fn total<T: Shape>(s: &T)', 'small'));
        svg.append(text(16, 64, '    s.area()', 'tiny'));
        [['total::<Circle>', 'calls Circle::area directly'], ['total::<Square>', 'calls Square::area directly']].forEach(([n, d], i) => {
          const y = 26 + i * 70;
          svg.append(box(250, y, 196, 50, 'ok'));
          svg.append(text(260, y + 20, n, 'bold'));
          svg.append(text(260, y + 38, d, 'tiny'));
          svg.append(arrow(206, 51, 248, y + 25, 'ok', { curve: 20 }));
        });
        svg.append(text(6, 178, 'call site: total(&circle)  →  jump straight to total::<Circle>', 'small'));
      },
      note: 'Zero run-time cost and the optimiser can inline area(). The price: one copy of the function per type (bigger binary, longer compiles), and a Vec<T> can still only hold one T.',
    },
    dynamic: {
      label: 'fn total(s: &dyn Shape)',
      draw(svg) {
        svg.append(text(6, 16, '&dyn Shape (fat pointer)', 'head'), text(250, 16, 'vtable for Circle', 'head'));
        svg.append(box(6, 26, 170, 30, 'oxide'));
        svg.append(text(16, 46, 'data ptr', 'small'));
        svg.append(box(6, 56, 170, 30, 'oxide'));
        svg.append(text(16, 76, 'vtable ptr', 'small'));
        svg.append(box(6, 112, 170, 40, 'warn'));
        svg.append(text(16, 136, 'Circle { r: 2.0 }', 'small'));
        svg.append(arrow(176, 41, 196, 41, 'ink'));
        svg.append(arrow(196, 41, 178, 128, 'ink', { curve: 30 }));
        const rows = ['drop_in_place', 'size = 8', 'align = 8', 'area  → Circle::area', 'name  → Circle::name'];
        rows.forEach((r, i) => {
          svg.append(box(250, 26 + i * 26, 196, 24, i === 3 ? 'ok' : '', 3));
          svg.append(text(258, 42 + i * 26, r, 'small'));
        });
        svg.append(arrow(176, 71, 248, 104, 'ok', { curve: 30 }));
        svg.append(text(6, 178, 'call site: s.area()  →  load vtable[area], then call it', 'small'));
      },
      note: 'One compiled copy of total() serves every Shape, and Vec<Box<dyn Shape>> can mix Circles and Squares. The price: an indirect call that the optimiser usually cannot inline, and the trait must be dyn-compatible (no generic methods, no returning Self).',
    },
  };

  const show = (key) => {
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === key));
    const svg = canvas(450, 190, modes[key].label);
    modes[key].draw(svg);
    stage.innerHTML = '';
    stage.append(svg);
    note.textContent = modes[key].note;
  };
  for (const [k, m] of Object.entries(modes)) {
    const b = h('button.vbtn', { type: 'button', 'data-k': k }, m.label);
    b.addEventListener('click', () => show(k));
    tabs.append(b);
  }
  show('static');
}
