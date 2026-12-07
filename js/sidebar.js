// Left-hand lesson list with progress pips, collapsible sections, mobile drawer.

import { h, icons, pip } from './dom.js';
import { lessonProgress } from './store.js';

const OPEN_KEY = 'rl-sidebar-closed';
let currentId = null;

export function renderSidebar(nav, course) {
  const closed = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]'));
  nav.innerHTML = '';
  nav.append(h('a', { href: '#/', class: 'side-home' }, 'Roadmap overview'));
  for (const sec of course.sections) {
    const list = h('ul');
    for (const l of sec.items) {
      list.append(h('li', h('a', { href: `#/learn/${l.id}`, 'data-id': l.id }, h('span.pipwrap'), h('span', l.title))));
    }
    const count = h('span.count');
    const btn = h('button', { type: 'button', 'aria-expanded': String(!closed.has(sec.id)) },
      h('span', sec.title), count, h('span.chev', { html: icons.chev }));
    const wrap = h('div.side-section' + (closed.has(sec.id) ? '.closed' : ''), { 'data-sec': sec.id }, btn, list);
    btn.addEventListener('click', () => {
      wrap.classList.toggle('closed');
      const isClosed = wrap.classList.contains('closed');
      btn.setAttribute('aria-expanded', String(!isClosed));
      if (isClosed) closed.add(sec.id);
      else closed.delete(sec.id);
      localStorage.setItem(OPEN_KEY, JSON.stringify([...closed]));
    });
    nav.append(wrap);
  }
  updateSidebar(course);
}

export function updateSidebar(course, activeId) {
  if (activeId !== undefined) currentId = activeId;
  const nav = document.getElementById('sidebar');
  for (const sec of course.sections) {
    let done = 0;
    for (const l of sec.items) {
      const p = lessonProgress(l);
      if (p.complete) done++;
      const a = nav.querySelector(`a[data-id="${l.id}"]`);
      if (!a) continue;
      a.querySelector('.pipwrap').innerHTML = pip(p.ratio);
      if (l.id === currentId) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    const wrap = nav.querySelector(`[data-sec="${sec.id}"]`);
    if (wrap) {
      wrap.querySelector('.count').textContent = `${done}/${sec.items.length}`;
      if (sec.items.some((l) => l.id === currentId)) wrap.classList.remove('closed');
    }
  }
  const active = nav.querySelector('a[aria-current="page"]');
  if (active && activeId) active.scrollIntoView({ block: 'nearest' });
}

export function initMobileMenu() {
  const btn = document.getElementById('menu-btn');
  const nav = document.getElementById('sidebar');
  const scrim = document.getElementById('scrim');
  btn.addEventListener('click', () => {
    const open = !nav.classList.contains('open');
    nav.classList.toggle('open', open);
    scrim.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  scrim.addEventListener('click', closeMenu);
}

export function closeMenu() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('scrim').hidden = true;
  document.getElementById('menu-btn').setAttribute('aria-expanded', 'false');
}
