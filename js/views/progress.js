// Progress page: per-section breakdown, export, import and reset.

import { h, pip, toast } from '../dom.js';
import { store, lessonProgress, courseProgress } from '../store.js';

export function renderProgress(main, course) {
  main.innerHTML = '';
  const p = courseProgress(course.lessons);
  const page = h('div.progress-page',
    h('h1', 'Your progress'),
    h('p.lede', `${p.complete} of ${p.lessons} lessons complete. ${p.done} of ${p.total} checklist items and quiz questions done (${Math.round(p.ratio * 100)}%).`),
  );

  const table = h('div.prog-sections');
  for (const sec of course.sections) {
    const rows = sec.items.map((l) => {
      const lp = lessonProgress(l);
      const q = lp.quiz.filter(Boolean).length;
      const c = lp.checks.filter(Boolean).length;
      return h('li',
        h('a', { href: `#/learn/${l.id}` }, h('span', { html: pip(lp.ratio) }), h('span', l.title)),
        h('span.prog-nums', `checklist ${c}/${lp.checks.length}`),
        h('span.prog-nums', `quiz ${q}/${lp.quiz.length}`),
      );
    });
    const sp = courseProgress(sec.items);
    table.append(h('section.prog-sec',
      h('div.prog-head', h('h2', sec.title), h('span.prog-nums', `${sp.complete}/${sp.lessons} lessons`)),
      h('div.meter', h('i', { style: { width: `${Math.round(sp.ratio * 100)}%` } })),
      h('ul', rows),
    ));
  }

  const fileInput = h('input', { type: 'file', accept: 'application/json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (!f) return;
    try {
      store.importJSON(await f.text());
      toast('Progress imported');
      renderProgress(main, course);
    } catch (e) {
      toast(`Import failed: ${e.message}`);
    }
  });

  const exportBtn = h('button.btn', { type: 'button' }, 'Export progress');
  exportBtn.addEventListener('click', () => {
    const blob = new Blob([store.exportJSON()], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `rust-learnings-progress-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    toast('Progress exported');
  });
  const importBtn = h('button.btn', { type: 'button' }, 'Import progress');
  importBtn.addEventListener('click', () => fileInput.click());
  const resetBtn = h('button.btn.btn-ghost', { type: 'button' }, 'Reset all progress');
  resetBtn.addEventListener('click', () => {
    if (!confirm('Clear every ticked item, quiz answer and saved exercise draft in this browser?')) return;
    store.reset();
    toast('Progress reset');
    renderProgress(main, course);
  });

  page.append(
    h('div.prog-actions', exportBtn, importBtn, resetBtn, fileInput),
    h('p.muted.small-note', 'Progress is stored in this browser only. Export it to move to another device.'),
    table,
  );
  main.append(page);
}
