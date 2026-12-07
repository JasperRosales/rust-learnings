// Ctrl+K search over lesson titles, roadmap nodes, headings and body text.

import { esc } from './dom.js';

export function initSearch(course) {
  const dialog = document.getElementById('search-dialog');
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  let hits = [];
  let sel = 0;

  const open = () => {
    if (!dialog.open) dialog.showModal();
    input.select();
    run();
  };
  document.getElementById('search-btn').addEventListener('click', open);
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) {
      e.preventDefault();
      open();
    }
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  function run() {
    const q = input.value.trim().toLowerCase();
    hits = q ? search(course, q) : course.lessons.slice(0, 8).map((l) => ({ lesson: l, where: l.section.title }));
    sel = 0;
    paint(q);
  }

  function paint(q) {
    if (!hits.length) {
      results.innerHTML = `<li class="empty">Nothing matches "${esc(q)}". Try a shorter word, like "borrow" or "socket".</li>`;
      return;
    }
    results.innerHTML = hits
      .map((r, i) => `<li role="option" aria-selected="${i === sel}"><a href="#/learn/${r.lesson.id}">${mark(r.lesson.title, q)}<small>${esc(r.lesson.section.title)}${r.where && r.where !== r.lesson.section.title ? ` › ${mark(r.where, q)}` : ''}</small></a></li>`)
      .join('');
    results.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % Math.max(hits.length, 1);
      paint(input.value.trim().toLowerCase());
    } else if (e.key === 'Enter' && hits[sel]) {
      e.preventDefault();
      location.hash = `#/learn/${hits[sel].lesson.id}`;
      dialog.close();
    }
  });
  results.addEventListener('click', (e) => { if (e.target.closest('a')) dialog.close(); });
}

function search(course, q) {
  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const l of course.lessons) {
    let score = 0;
    let where = '';
    for (const t of terms) {
      let s = 0;
      if (l.title.toLowerCase().includes(t)) s += 10;
      if (l.id.includes(t)) s += 4;
      const node = l.nodes.find((n) => n.toLowerCase().includes(t));
      if (node) { s += 6; where ||= node; }
      const head = l.headings.find((hd) => hd.text.toLowerCase().includes(t));
      if (head) { s += 4; where ||= head.text; }
      if (l.summary.toLowerCase().includes(t)) s += 3;
      if (l.section.title.toLowerCase().includes(t)) s += 2;
      const body = l.text.toLowerCase();
      if (body.includes(t)) s += Math.min(3, body.split(t).length - 1) * 0.5;
      if (!s) { score = 0; break; }
      score += s;
    }
    if (score) scored.push({ lesson: l, score, where });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 12);
}

function mark(text, q) {
  const safe = esc(text);
  if (!q) return safe;
  const terms = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return safe.replace(new RegExp(`(${terms.join('|')})`, 'gi'), '<mark>$1</mark>');
}
