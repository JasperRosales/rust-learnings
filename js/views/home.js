// Home: a compiler diagnostic as the hero, then the visual roadmap.

import { h, esc, pip, cargoBar } from '../dom.js';
import { store, lessonProgress, courseProgress } from '../store.js';

export function renderHome(main, course) {
  const p = courseProgress(course.lessons);
  const next = nextLesson(course);
  const started = p.done > 0;
  const firstNet = course.sections.find((s) => s.track === 'net')?.items[0];

  main.innerHTML = '';
  const hero = h('section.hero',
    h('div.hero-copy',
      h('h1', 'Learn Rust by running it.'),
      h('p.lede', { html: `${course.lessons.length} lessons that follow the <a href="https://roadmap.sh/rust" target="_blank" rel="noopener">roadmap.sh Rust path</a>, from your first <code>let</code> to a chat server built on raw TCP sockets. Every example is editable and runs on the Rust Playground from this page. The diagrams step through what the compiler and the machine are doing.` }),
      h('p.lede.small', 'Each lesson ends with a checklist and a short quiz. Tick what you can do, answer what you know, and the roadmap below fills in. Progress stays in this browser.'),
      h('div.hero-actions',
        next ? h('a.btn.btn-primary', { href: `#/learn/${next.id}` }, started ? `Continue: ${next.title}` : `Start with ${next.title}`) : h('a.btn.btn-primary', { href: '#/progress' }, 'Review your progress'),
        firstNet ? h('a.btn', { href: `#/learn/${firstNet.id}` }, 'Jump to networking') : null,
      ),
    ),
    diagnostic(p, next),
  );

  const legend = h('div.legend',
    h('span', { html: `${pip(0)} not started` }),
    h('span', { html: `${pip(0.4)} in progress` }),
    h('span', { html: `${pip(1)} done` }),
    h('span', { html: '<i class="next-swatch"></i> up next' }),
  );

  const map = h('div.roadmap');
  for (const sec of course.sections) map.append(sectionBlock(sec, next));

  main.append(
    hero,
    h('section.map-wrap', { 'aria-labelledby': 'map-title' },
      h('div.map-head', h('h2#map-title', 'The roadmap'), legend),
      h('p.muted.map-note', 'Sections run top to bottom in the order roadmap.sh suggests. Open any lesson in any order; the sidebar keeps the same list.'),
      map,
    ),
    howTo(),
  );
}

/** First lesson that is not complete, starting after the last one you opened. */
export function nextLesson(course) {
  const last = course.byId.get(store.get().last);
  const order = course.lessons;
  const start = last ? last.index : 0;
  for (let k = 0; k < order.length; k++) {
    const l = order[(start + k) % order.length];
    if (!lessonProgress(l).complete) return l;
  }
  return null;
}

function diagnostic(p, next) {
  const bar = cargoBar(p.complete / p.lessons, 20);
  const lines = [
    `<span class="d-err">error[E0382]</span><b>: borrow of moved value: <code>book</code></b>`,
    `<span class="d-blue">  --&gt;</span> src/main.rs:4:10`,
    `<span class="d-blue">   |</span>`,
    `<span class="d-blue"> 2 |</span>     let book = String::from("The Rust Book");`,
    `<span class="d-blue"> 3 |</span>     let shelf = book;`,
    `<span class="d-blue">   |</span>                 <span class="d-blue">---- value moved here</span>`,
    `<span class="d-blue"> 4 |</span>     read(&amp;book);`,
    `<span class="d-blue">   |</span>          <span class="d-err">^^^^^ value borrowed here after move</span>`,
    `<span class="d-blue">   |</span>`,
    `<span class="d-ok">help</span>: errors like this one are how Rust teaches. Each lesson`,
    `      lets you trigger them on purpose and read them calmly.`,
    ``,
    `<span class="d-ok">    Building</span> ${bar.replace(/ /g, '&nbsp;')} ${p.complete}/${p.lessons} lessons`,
    next ? `<span class="d-ok">        Next</span> ${esc(next.title)}` : `<span class="d-ok">    Finished</span> every lesson`,
  ];
  const pre = h('pre.diag', { 'aria-label': 'Example compiler error and your course progress' });
  pre.innerHTML = lines.map((l, i) => `<span class="dl" style="--i:${i}">${l}</span>`).join('\n');
  return h('div.hero-term', pre);
}

function sectionBlock(sec, next) {
  const progress = sec.items.map(lessonProgress);
  const done = progress.filter((x) => x.complete).length;
  const ratio = sec.items.length ? progress.reduce((a, x) => a + x.ratio, 0) / sec.items.length : 0;
  const half = Math.ceil(sec.items.length / 2);
  const left = sec.items.slice(0, half);
  const right = sec.items.slice(half);

  const node = (l) => {
    const pr = lessonProgress(l);
    const cls = pr.complete ? '.done' : pr.done ? '.started' : '';
    const isNext = next && next.id === l.id;
    return h('li', h('a.topic' + cls + (isNext ? '.next' : ''), {
      href: `#/learn/${l.id}`,
      title: l.nodes.length ? `Covers: ${l.nodes.join(', ')}` : l.summary,
    }, h('span', { html: pip(pr.ratio) }), h('span.t', l.title), isNext ? h('span.next-tag', 'next') : null));
  };

  return h('div.map-section' + (sec.track === 'net' ? '.net' : ''), { 'data-sec': sec.id },
    sec.track === 'net' ? h('p.track-label', 'Extra track: networking with Rust') : null,
    h('ul.side.left', left.map(node)),
    h('a.hub', { href: `#/learn/${sec.items[0].id}` },
      h('strong', sec.title),
      h('span.hub-blurb', sec.blurb),
      h('span.hub-meter', h('i', { style: { width: `${Math.round(ratio * 100)}%` } })),
      h('span.hub-count', `${done} of ${sec.items.length} done`),
    ),
    h('ul.side.right', right.map(node)),
  );
}

function howTo() {
  return h('section.howto', { 'aria-labelledby': 'howto-title' },
    h('h2#howto-title', 'How each lesson works'),
    h('ol',
      h('li', h('strong', 'Read and run. '), 'Code blocks are editors. Change a line, press Run or Ctrl+Enter, and the Playground compiles it. Blocks marked "does not compile" fail on purpose so you can read the error.'),
      h('li', h('strong', 'Step through the diagrams. '), 'Ownership, the stack and heap, TCP handshakes and async executors are drawn step by step. Use the arrows and watch what changes.'),
      h('li', h('strong', 'Prove it. '), 'Try the exercise, answer the quiz, then tick the checklist items you can honestly do. A lesson turns green when every item and question is done.'),
    ),
  );
}
