// The practice area at the end of a lesson: exercise, quiz, checklist.

import { h } from '../dom.js';
import { inline } from '../md.js';
import { store, itemKey, lessonProgress } from '../store.js';

export function exercisesSection(lesson, mountCodes) {
  const sec = h('section.practice', { id: 'practice-exercise' }, h('h2', lesson.exercises.length > 1 ? 'Exercises' : 'Exercise'));
  sec.append(h('p.muted', 'Edit the code below, then run it. Your edits are saved in this browser. Peek at a solution only after an honest try.'));
  for (const ex of lesson.exercises) {
    const box = h('div.exercise', h('h3', { html: inline(ex.title) }));
    const content = h('div.prose', { html: ex.html });
    mountCodes(content);
    box.append(content);
    sec.append(box);
  }
  return sec;
}

export function quizSection(lesson) {
  const sec = h('section.practice', { id: 'practice-quiz' },
    h('h2', 'Quiz'),
    h('p.muted', 'Pick an answer. A wrong pick tells you so without giving the answer away; try again or reveal it.'),
  );
  const answered = store.get().quiz;
  lesson.quiz.forEach((q, qi) => sec.append(question(lesson, q, qi, !!answered[`${lesson.id}:${qi}`])));
  return sec;
}

function question(lesson, q, qi, alreadyRight) {
  const opts = h('div.quiz-opts', { role: 'group', 'aria-label': `Question ${qi + 1}` });
  const why = h('div.quiz-why', { hidden: true, 'aria-live': 'polite' });
  const wrap = h('div.quiz-q', h('p.q', { html: `${qi + 1}. ${inline(q.q)}` }), opts, why);
  const buttons = q.options.map((o, oi) => {
    const b = h('button', { type: 'button', html: `<span class="k">${String.fromCharCode(97 + oi)})</span><span>${inline(o)}</span>` });
    b.addEventListener('click', () => choose(oi));
    opts.append(b);
    return b;
  });

  function reveal(verdictHtml, good) {
    why.hidden = false;
    why.className = 'quiz-why ' + (good ? 'is-right' : 'is-wrong');
    why.innerHTML = `${verdictHtml} ${q.why ? inline(q.why) : ''}`;
  }

  function lock(answerIdx, picked) {
    buttons.forEach((b, i) => {
      b.disabled = true;
      b.classList.toggle('right', i === answerIdx);
      b.classList.toggle('wrong', i === picked && picked !== answerIdx);
    });
  }

  function choose(oi) {
    if (oi === q.answer) {
      lock(q.answer, oi);
      reveal('<span class="verdict">Correct.</span>', true);
      store.setQuiz(lesson.id, qi, true);
      return;
    }
    lock(-1, oi);
    why.hidden = false;
    why.className = 'quiz-why is-wrong';
    why.innerHTML = '<span class="verdict">Not quite.</span> Re-read the section above, then try again.';
    const retry = h('button.btn.btn-ghost.quiz-retry', { type: 'button' }, 'Try again');
    const show = h('button.btn.btn-ghost.quiz-retry', { type: 'button' }, 'Show the answer');
    retry.addEventListener('click', () => {
      buttons.forEach((b) => { b.disabled = false; b.classList.remove('right', 'wrong'); });
      why.hidden = true;
    });
    show.addEventListener('click', () => {
      lock(q.answer, oi);
      reveal('<span class="verdict">Answer shown.</span> Try this question again later to count it.', false);
      const again = h('button.btn.btn-ghost.quiz-retry', { type: 'button' }, 'Reset question');
      again.addEventListener('click', () => {
        buttons.forEach((b) => { b.disabled = false; b.classList.remove('right', 'wrong'); });
        why.hidden = true;
      });
      why.append(h('div', again));
    });
    why.append(h('div', retry, show));
  }

  if (alreadyRight) {
    lock(q.answer, q.answer);
    reveal('<span class="verdict">Correct.</span>', true);
  }
  return wrap;
}

export function checklistSection(lesson) {
  const tally = h('span.tally');
  const list = h('ul.checklist');
  const doneMsg = h('p.lesson-done', { hidden: true, role: 'status' });
  const sec = h('section.practice', { id: 'practice-checklist' },
    h('h2', 'Checklist'),
    h('p.muted', 'Tick each item only when you could do it without looking. ', tally),
    list,
    doneMsg,
  );
  const checks = store.get().checks;
  for (const text of lesson.checklist) {
    const key = itemKey(lesson.id, text);
    const box = h('input', { type: 'checkbox', checked: !!checks[key] });
    box.addEventListener('change', () => store.setCheck(key, box.checked));
    list.append(h('li', h('label', box, h('span', { html: inline(text) }))));
  }
  const paint = () => {
    const p = lessonProgress(lesson);
    const ticked = p.checks.filter(Boolean).length;
    tally.textContent = `${ticked} of ${p.checks.length} ticked.`;
    doneMsg.hidden = !p.complete;
    doneMsg.innerHTML = `<b>Finished</b> ${lesson.id.replace(/-/g, '_')}: every checklist item and quiz question is done.`;
  };
  paint();
  const unsub = store.subscribe(() => {
    if (!document.body.contains(sec)) return unsub();
    paint();
  });
  return sec;
}
