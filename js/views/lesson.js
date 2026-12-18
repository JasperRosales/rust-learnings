// Lesson page: title, prose with live code and diagrams, practice, outline.

import { h, esc } from '../dom.js';
import { codeBlock } from '../editor.js';
import { store, lessonProgress } from '../store.js';
import { mountViz } from '../viz/index.js';
import { exercisesSection, quizSection, checklistSection } from './practice.js';

let spy = null;

export function renderLesson(main, lesson, course) {
  spy?.disconnect();
  main.innerHTML = '';
  const sec = lesson.section;

  const path = h('nav.path', { 'aria-label': 'Location' });
  path.innerHTML = `<a href="#/">rust</a>::<a href="#/learn/${sec.items[0].id}">${esc(sec.path)}</a>::${esc(lesson.id.replace(/-/g, '_'))}`;

  const body = h('article.lesson-body',
    path,
    h('h1.lesson-title', lesson.title),
    lesson.summary ? h('p.lesson-summary', lesson.summary) : null,
    lesson.nodes.length
      ? h('div.covers', h('span', 'Roadmap topics:'), lesson.nodes.map((n) => h('span.node', n)))
      : null,
  );

  const prose = h('div.prose', { html: lesson.html });
  mountCodes(prose, lesson);
  prose.querySelectorAll('.viz-slot').forEach((el) => mountViz(el, el.dataset.viz));
  body.append(prose);

  if (lesson.missing) {
    body.append(h('div.callout.error', h('span.label', 'error:'), h('p', `content/lessons/${lesson.section.id}/${lesson.id}.md is missing.`)));
  }

  const practice = [];
  if (lesson.exercises.length) practice.push(exercisesSection(lesson, (el) => mountCodes(el, lesson)));
  if (lesson.quiz.length) practice.push(quizSection(lesson));
  if (lesson.checklist.length) practice.push(checklistSection(lesson));
  body.append(...practice);
  body.append(pager(lesson, course));

  const rail = outline(lesson);
  main.append(h('div.lesson', body, rail));
  watchHeadings(main, rail);

  const unsub = store.subscribe(() => {
    if (!document.body.contains(rail)) return unsub();
    paintRailProgress(rail, lesson);
  });
}

/** Swap every code placeholder inside `root` for a live code block. */
function mountCodes(root, lesson) {
  root.querySelectorAll('.code-slot').forEach((slot) => {
    const idx = Number(slot.dataset.code);
    const block = lesson.codes[idx];
    if (!block) return;
    const draftKey = `${lesson.id}:${idx}`;
    const isExercise = block.flags.has('exercise');
    const opts = isExercise
      ? {
          initial: store.get().drafts[draftKey],
          onChange: (code) => store.setDraft(draftKey, code === block.code ? null : code),
        }
      : {};
    const el = codeBlock(block, opts);
    if (block.flags.has('solution')) {
      const box = h('div.solution', { hidden: true }, el);
      const btn = h('button.btn.solution-toggle', { type: 'button', 'aria-expanded': 'false' }, 'Show a solution');
      btn.addEventListener('click', () => {
        box.hidden = !box.hidden;
        btn.textContent = box.hidden ? 'Show a solution' : 'Hide the solution';
        btn.setAttribute('aria-expanded', String(!box.hidden));
      });
      slot.replaceWith(btn, box);
    } else {
      slot.replaceWith(el);
    }
  });
}

function pager(lesson, course) {
  const prev = course.lessons[lesson.index - 1];
  const next = course.lessons[lesson.index + 1];
  return h('nav.pager', { 'aria-label': 'Previous and next lesson' },
    prev ? h('a.prev', { href: `#/learn/${prev.id}` }, h('small', 'previous'), prev.title) : null,
    next ? h('a.next', { href: `#/learn/${next.id}` }, h('small', 'next'), next.title) : null,
  );
}

function outline(lesson) {
  const items = lesson.headings.map((hd) => h('li', h('a' + (hd.level === 3 ? '.sub' : ''), { href: `#${hd.id}`, 'data-target': hd.id }, hd.text)));
  if (lesson.exercises.length) items.push(h('li', h('a', { href: '#practice-exercise', 'data-target': 'practice-exercise' }, 'Exercise')));
  if (lesson.quiz.length) items.push(h('li', h('a', { href: '#practice-quiz', 'data-target': 'practice-quiz' }, 'Quiz')));
  if (lesson.checklist.length) items.push(h('li', h('a', { href: '#practice-checklist', 'data-target': 'practice-checklist' }, 'Checklist')));
  const list = h('ol', items);
  list.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-target]');
    if (!a) return;
    e.preventDefault();
    document.getElementById(a.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const rail = h('aside.rail', { 'aria-label': 'On this page' },
    h('h4', 'On this page'), list,
    h('h4', 'This lesson'), h('div.rail-progress'),
  );
  paintRailProgress(rail, lesson);
  return rail;
}

function paintRailProgress(rail, lesson) {
  const p = lessonProgress(lesson);
  rail.querySelector('.rail-progress').innerHTML =
    `<div class="meter"><i style="width:${Math.round(p.ratio * 100)}%"></i></div>${p.done} of ${p.total} items${p.complete ? ' <span class="ok">(complete)</span>' : ''}`;
}

function watchHeadings(main, rail) {
  const links = [...rail.querySelectorAll('a[data-target]')];
  const targets = links.map((a) => document.getElementById(a.dataset.target)).filter(Boolean);
  if (!targets.length || !('IntersectionObserver' in window)) return;
  const visible = new Map();
  spy = new IntersectionObserver((entries) => {
    for (const e of entries) visible.set(e.target.id, e.isIntersecting);
    const first = targets.find((t) => visible.get(t.id));
    if (!first) return;
    links.forEach((a) => a.classList.toggle('active', a.dataset.target === first.id));
  }, { rootMargin: '-60px 0px -65% 0px' });
  targets.forEach((t) => spy.observe(t));
}
