// Progress lives in localStorage: ticked checklist items, correctly answered
// quiz questions, exercise drafts, and the last lesson you opened.

const KEY = 'rl-progress-v1';
const listeners = new Set();

function blank() {
  return { checks: {}, quiz: {}, drafts: {}, visited: {}, last: null };
}

function load() {
  try {
    return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return blank();
  }
}

let state = load();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or disabled: progress stays for this visit only */
  }
  listeners.forEach((fn) => fn(state));
}

/** Stable key for a checklist item, so editing other items never shuffles progress. */
export function itemKey(lessonId, text) {
  let x = 5381;
  for (let i = 0; i < text.length; i++) x = ((x << 5) + x + text.charCodeAt(i)) >>> 0;
  return `${lessonId}:${x.toString(36)}`;
}

export const store = {
  get: () => state,
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setCheck(key, on) {
    if (on) state.checks[key] = Date.now();
    else delete state.checks[key];
    save();
  },
  setQuiz(lessonId, qi, correct) {
    const k = `${lessonId}:${qi}`;
    if (correct) state.quiz[k] = Date.now();
    else delete state.quiz[k];
    save();
  },
  setDraft(key, code) {
    if (code == null) delete state.drafts[key];
    else state.drafts[key] = code;
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
  },
  visit(lessonId) {
    state.visited[lessonId] = Date.now();
    state.last = lessonId;
    save();
  },
  exportJSON: () => JSON.stringify({ app: 'rust-learnings', version: 1, ...state }, null, 2),
  importJSON(text) {
    const data = JSON.parse(text);
    if (data.app !== 'rust-learnings') throw new Error('That file is not a rust-learnings progress export.');
    state = { ...blank(), checks: data.checks || {}, quiz: data.quiz || {}, drafts: data.drafts || {}, visited: data.visited || {}, last: data.last || null };
    save();
  },
  reset() {
    state = blank();
    save();
  },
};

/** Progress of one parsed lesson: checklist items + quiz questions answered right. */
export function lessonProgress(lesson) {
  const s = state;
  const checks = lesson.checklist.map((t) => !!s.checks[itemKey(lesson.id, t)]);
  const quiz = lesson.quiz.map((_, i) => !!s.quiz[`${lesson.id}:${i}`]);
  const total = checks.length + quiz.length;
  const done = checks.filter(Boolean).length + quiz.filter(Boolean).length;
  return {
    checks, quiz, total, done,
    ratio: total ? done / total : 0,
    complete: total > 0 && done === total,
  };
}

export function courseProgress(lessons) {
  let done = 0;
  let total = 0;
  let complete = 0;
  for (const l of lessons) {
    const p = lessonProgress(l);
    done += p.done;
    total += p.total;
    if (p.complete) complete++;
  }
  return { done, total, complete, lessons: lessons.length, ratio: total ? done / total : 0 };
}
