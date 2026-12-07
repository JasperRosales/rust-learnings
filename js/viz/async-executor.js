// How an async runtime runs futures: poll, Pending, wake, poll again.

import { stepper, canvas, box, text } from './kit.js';

const code = `#[tokio::main(flavor = "current_thread")]
async fn main() {
    let a = tokio::spawn(fetch("A", 200));
    let b = tokio::spawn(fetch("B", 100));
    let (ra, rb) = (a.await.unwrap(), b.await.unwrap());
    println!("{ra} {rb}");
}

async fn fetch(name: &'static str, ms: u64) -> String {
    sleep(Duration::from_millis(ms)).await;
    format!("{name} done")
}`;

const T = (main, A, B) => ({ main, A, B });

const steps = [
  { line: 3, t: 0, tasks: T('running', 'ready', null), queue: ['A'], timers: [], note: '<code>spawn</code> wraps <code>fetch("A", 200)</code> in a task and puts it on the ready queue. Nothing inside <code>fetch</code> has run yet: futures are lazy.' },
  { line: 4, t: 0, tasks: T('running', 'ready', 'ready'), queue: ['A', 'B'], timers: [], note: 'Task B joins the queue. One OS thread will run all three tasks.' },
  { line: 5, t: 0, tasks: T('pending', 'ready', 'ready'), queue: ['A', 'B'], timers: [], note: '<code>a.await</code>: A has not finished, so <code>main</code>\'s future returns <code>Poll::Pending</code> and gives the thread back to the executor. It has registered a waker with A\'s JoinHandle.' },
  { line: 10, t: 0, tasks: T('pending', 'running', 'ready'), queue: ['B'], timers: [], note: 'The executor polls A. It runs until the first <code>.await</code> that cannot finish yet...' },
  { line: 10, t: 0, tasks: T('pending', 'pending', 'ready'), queue: ['B'], timers: [['A', 200]], note: '...<code>sleep</code> registers a timer with the reactor, stores A\'s waker, and returns <code>Pending</code>. A is parked, costing no CPU.' },
  { line: 10, t: 0, tasks: T('pending', 'pending', 'pending'), queue: [], timers: [['A', 200], ['B', 100]], note: 'B is polled and parks the same way, with a 100 ms timer.' },
  { line: [], t: 0, tasks: T('pending', 'pending', 'pending'), queue: [], timers: [['A', 200], ['B', 100]], idle: true, note: '<span class="lbl note">idle:</span> the ready queue is empty. The thread sleeps inside the reactor (epoll, kqueue or IOCP plus a timer wheel) until the next deadline or socket event. No busy waiting.' },
  { line: [], t: 100, tasks: T('pending', 'pending', 'ready'), queue: ['B'], timers: [['A', 200]], note: 't = 100 ms: B\'s timer fires. The reactor calls B\'s <b>waker</b>, which pushes B back onto the ready queue.' },
  { line: 11, t: 100, tasks: T('pending', 'pending', 'done'), queue: [], timers: [['A', 200]], note: 'B is polled again and resumes right after its <code>.await</code>. It returns <code>Poll::Ready("B done")</code>. Nobody is awaiting B yet, so nothing else wakes.' },
  { line: [], t: 200, tasks: T('pending', 'ready', 'done'), queue: ['A'], timers: [], note: 't = 200 ms: A\'s timer fires and its waker queues A.' },
  { line: 11, t: 200, tasks: T('ready', 'done', 'done'), queue: ['main'], timers: [], note: 'A completes with <code>Ready("A done")</code>. Completing a task wakes whoever awaits its JoinHandle: <code>main</code> is queued.' },
  { line: 5, t: 200, tasks: T('running', 'done', 'done'), queue: [], timers: [], note: '<code>main</code> resumes at <code>a.await</code>, which is now ready. <code>b.await</code> is ready immediately too, since B already finished.' },
  { line: 6, t: 200, tasks: T('done', 'done', 'done'), queue: [], timers: [], out: 'A done B done', note: 'Total time ≈ 200 ms, not 300: the two sleeps overlapped on one thread. That is the whole trick of async I/O: while one task waits, others run.' },
];

const COLORS = { ready: 'info', running: 'oxide', pending: 'warn', done: 'ok' };

function render(stage, st) {
  const svg = canvas(440, 290, 'Executor, tasks and reactor');
  svg.append(text(436, 16, `t = ${st.t} ms`, 'bold', 'end'));

  svg.append(text(6, 16, 'ready queue', 'head'));
  svg.append(box(6, 24, 120, 120, 'frame', 6));
  if (!st.queue.length) svg.append(text(66, 88, st.idle ? 'empty: sleep' : 'empty', 'tiny', 'middle'));
  st.queue.forEach((q, i) => {
    svg.append(box(16, 34 + i * 34, 100, 26, 'info', 13));
    svg.append(text(66, 51 + i * 34, q, 'bold', 'middle'));
  });

  svg.append(text(146, 16, 'tasks', 'head'));
  ['main', 'A', 'B'].forEach((name, i) => {
    const s = st.tasks[name];
    const y = 24 + i * 40;
    if (!s) {
      svg.append(box(146, y, 140, 32, 'dead'));
      svg.append(text(156, y + 20, `${name}: not spawned`, 'tiny'));
      return;
    }
    svg.append(box(146, y, 140, 32, COLORS[s]));
    svg.append(text(156, y + 20, name, 'bold'));
    svg.append(text(278, y + 20, s === 'pending' ? 'Pending' : s === 'done' ? 'Ready ✓' : s, 'small', 'end'));
  });

  svg.append(text(306, 16, 'reactor', 'head'));
  svg.append(box(306, 24, 128, 120, 'frame', 6));
  if (!st.timers.length) svg.append(text(370, 88, 'no timers', 'tiny', 'middle'));
  st.timers.forEach(([task, at], i) => {
    svg.append(box(314, 34 + i * 34, 112, 26, 'warn', 4));
    svg.append(text(370, 51 + i * 34, `⏲ ${task} @ ${at} ms`, 'small', 'middle'));
  });

  svg.append(text(6, 172, 'legend', 'head'));
  [['ready', 'info'], ['running', 'oxide'], ['Pending', 'warn'], ['Ready (done)', 'ok']].forEach(([l, c], i) => {
    svg.append(box(6 + i * 108, 182, 14, 14, c, 3));
    svg.append(text(26 + i * 108, 194, l, 'tiny'));
  });

  svg.append(text(6, 230, 'stdout', 'head'));
  svg.append(box(6, 238, 428, 30, st.out ? 'ok' : 'frame', 4));
  svg.append(text(16, 257, st.out || '', 'small'));
  stage.innerHTML = '';
  stage.append(svg);
}

export function mount(frame) {
  stepper(frame, { title: 'Inside an async executor', code, steps, render });
}
