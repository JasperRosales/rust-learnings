// Moves, copies, clones and drops, one line at a time.

import { stepper } from './kit.js';
import { drawMemory } from './memdraw.js';

const code = `fn main() {
    let n = 5;
    let m = n;
    let s1 = String::from("hi");
    let s2 = s1;
    let s3 = s2.clone();
    takes(s3);
    println!("{n} {m} {s2}");
}

fn takes(s: String) {
    println!("{s}");
}`;

const str = (name, to, state = 'live') => ({ name, type: 'String', val: 'ptr len=2 cap=2', to, state });
const int = (name, state = 'live') => ({ name, type: 'i32', val: '5', state });

const steps = [
  {
    line: 2,
    note: '<code>n</code> is an <code>i32</code>. Its four bytes live directly in <code>main</code>\'s stack frame. Nothing on the heap.',
    frames: [{ name: 'main', vars: [{ ...int('n'), state: 'new' }] }],
  },
  {
    line: 3,
    note: '<code>i32</code> implements <code>Copy</code>, so <code>let m = n</code> copies the bits. Both <code>n</code> and <code>m</code> stay usable.',
    frames: [{ name: 'main', vars: [int('n'), { ...int('m'), state: 'new' }] }],
  },
  {
    line: 4,
    note: 'A <code>String</code> is three words on the stack (pointer, length, capacity) that point at a heap buffer holding the bytes. <code>s1</code> <b>owns</b> that buffer.',
    frames: [{ name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'new')] }],
    heap: [{ id: 'h1', label: '"hi"', sub: '2 bytes, owner: s1', state: 'new' }],
  },
  {
    line: 5,
    note: '<span class="lbl warn">move:</span> <code>let s2 = s1</code> copies the three stack words, not the heap bytes. Two owners would mean two frees, so the compiler marks <code>s1</code> as moved. Using <code>s1</code> now is <code>error[E0382]</code>.',
    frames: [{ name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1', 'new')] }],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }],
  },
  {
    line: 6,
    note: '<code>.clone()</code> is an explicit deep copy: a second heap buffer with its own owner. Clones are visible in the code, so the cost never hides.',
    frames: [{ name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1'), str('s3', 'h2', 'new')] }],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }, { id: 'h2', label: '"hi"', sub: 'owner: s3', state: 'new' }],
  },
  {
    line: [7, 11],
    note: 'Passing <code>s3</code> by value moves it into <code>takes</code>. A new stack frame appears; its parameter <code>s</code> is now the owner.',
    frames: [
      { name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1'), str('s3', 'h2', 'moved')] },
      { name: 'takes', state: 'new', vars: [str('s', 'h2', 'new')] },
    ],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }, { id: 'h2', label: '"hi"', sub: 'owner: s (in takes)' }],
  },
  {
    line: 12,
    note: '<code>takes</code> prints its string. It may read, change or keep it: it owns it.',
    frames: [
      { name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1'), str('s3', 'h2', 'moved')] },
      { name: 'takes', vars: [str('s', 'h2')] },
    ],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }, { id: 'h2', label: '"hi"', sub: 'owner: s (in takes)' }],
  },
  {
    line: 13,
    note: '<span class="lbl ok">drop:</span> at the closing brace the owner <code>s</code> goes out of scope. Rust calls <code>drop</code>, the heap buffer is freed and the frame is popped. No garbage collector, no manual <code>free</code>.',
    frames: [{ name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1'), str('s3', 'h2', 'moved')] }],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }, { id: 'h2', label: '"hi"', state: 'freed' }],
  },
  {
    line: 8,
    note: '<code>n</code>, <code>m</code> and <code>s2</code> are all still valid. Writing <code>s1</code> or <code>s3</code> here would not compile: both were moved.',
    frames: [{ name: 'main', vars: [int('n'), int('m'), str('s1', 'h1', 'moved'), str('s2', 'h1'), str('s3', 'h2', 'moved')] }],
    heap: [{ id: 'h1', label: '"hi"', sub: 'owner: s2' }],
  },
  {
    line: 9,
    note: '<span class="lbl ok">drop:</span> <code>main</code> ends. Values drop in reverse order of declaration. <code>s2</code> frees its buffer; moved-from <code>s1</code> and <code>s3</code> own nothing, so nothing is freed twice.',
    frames: [{ name: 'main', vars: [] }],
    heap: [{ id: 'h1', label: '"hi"', state: 'freed' }],
  },
];

export function mount(frame) {
  stepper(frame, {
    title: 'Ownership: copy, move, clone, drop',
    code,
    steps,
    render: (stage, st) => drawMemory(stage, st),
  });
}
