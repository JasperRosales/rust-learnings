// Boot: load every lesson, then route between home, lesson and progress views.

import { sections } from '../content/course.js';
import { parseLesson } from './md.js';
import { store, courseProgress } from './store.js';
import { cargoBar, esc } from './dom.js';
import { renderSidebar, updateSidebar, initMobileMenu, closeMenu } from './sidebar.js';
import { initSearch } from './search.js';
import { renderHome } from './views/home.js';
import { renderLesson } from './views/lesson.js';
import { renderProgress } from './views/progress.js';

const main = document.getElementById('main');

async function loadCourse() {
  const files = sections.flatMap((s) => s.lessons.map((id) => `${s.id}/${id}`));
  const texts = await Promise.all(
    files.map((file) =>
      fetch(`content/lessons/${file}.md`)
        .then((r) => (r.ok ? r.text() : null))
        .catch(() => null),
    ),
  );
  const byId = new Map();
  const lessons = [];
  const secs = sections.map((s) => ({ ...s, items: [] }));
  let k = 0;
  for (const sec of secs) {
    for (const id of sec.lessons) {
      const text = texts[k++];
      const parsed = parseLesson(text ?? `---\ntitle: ${id}\nsummary: This lesson file could not be loaded.\n---\n`);
      const lesson = {
        id,
        section: sec,
        index: lessons.length,
        title: parsed.meta.title || id,
        summary: parsed.meta.summary || '',
        nodes: parsed.meta.nodes || [],
        missing: text == null,
        ...parsed,
      };
      lesson.text = (lesson.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      sec.items.push(lesson);
      lessons.push(lesson);
      byId.set(id, lesson);
    }
  }
  return { sections: secs, lessons, byId };
}

function updateStatus(course) {
  const el = document.getElementById('build-status');
  const p = courseProgress(course.lessons);
  const last = course.byId.get(store.get().last);
  if (p.complete === p.lessons) {
    el.innerHTML = `<b>Finished</b> all ${p.lessons} lessons. Nice work.`;
    return;
  }
  const label = last ? `: ${esc(last.id)}` : '';
  el.innerHTML = `<b>Building</b> <span class="bar">${cargoBar(p.complete / p.lessons, 22).replace(/ /g, '&nbsp;')}</span> ${p.complete}/${p.lessons}${label}`;
  el.title = `${p.complete} of ${p.lessons} lessons complete, ${Math.round(p.ratio * 100)}% of all checklist items and quiz questions`;
}

function route(course) {
  const [, view, arg] = (location.hash.slice(1) || '/').split('/');
  closeMenu();
  let current = null;
  if (view === 'learn' && course.byId.has(arg)) {
    current = course.byId.get(arg);
    renderLesson(main, current, course);
    store.visit(current.id);
    document.title = `${current.title} · rust-learnings`;
  } else if (view === 'progress') {
    renderProgress(main, course);
    document.title = 'Your progress · rust-learnings';
  } else {
    renderHome(main, course);
    document.title = 'rust-learnings: learn Rust by running it';
  }
  updateSidebar(course, current?.id);
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

function initTheme() {
  const btn = document.getElementById('theme-btn');
  btn.addEventListener('click', () => {
    const root = document.documentElement;
    const now = root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const next = now === 'light' ? 'dark' : 'light';
    root.dataset.theme = next;
    localStorage.setItem('rl-theme', next);
  });
}

// Refetch the page and every script and stylesheet it loaded, skipping the
// browser cache, then reload: recovers from a stale file after a deploy.
async function freshReload(e) {
  e.currentTarget.disabled = true;
  const urls = performance.getEntriesByType('resource')
    .map((r) => r.name)
    .filter((u) => /\.(js|css)(\?|$)/.test(u));
  urls.push(location.href.split('#')[0]);
  await Promise.allSettled(urls.map((u) => fetch(u, { cache: 'reload' })));
  location.reload();
}

async function boot() {
  initTheme();
  initMobileMenu();
  let course;
  try {
    course = await loadCourse();
  } catch (e) {
    main.innerHTML = `<div class="boot"><p>Could not load the lessons: ${esc(e.message)}.</p>`
      + `<p>Your browser may be holding an older copy of the site. <button type="button" class="btn btn-primary" id="fresh-reload">Reload with fresh files</button></p>`
      + `<p>If you opened index.html straight from disk, serve the folder instead, e.g. <code>python3 -m http.server</code>.</p></div>`;
    document.getElementById('fresh-reload').addEventListener('click', freshReload);
    return;
  }
  renderSidebar(document.getElementById('sidebar'), course);
  initSearch(course);
  updateStatus(course);
  store.subscribe(() => {
    updateStatus(course);
    updateSidebar(course);
  });
  window.addEventListener('hashchange', () => route(course));
  route(course);
}

boot();
