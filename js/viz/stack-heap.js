// Stack frames come and go with calls; heap allocations live until dropped.

import { stepper } from './kit.js';
import { drawMemory } from './memdraw.js';

const code = `fn main() {
    let x = 10;
    let b = Box::new(20);
    let v = vec![1, 2, 3];
    let total = sum(&v, x);
    println!("{total} {b}");
}

fn sum(items: &Vec<i32>, start: i32) -> i32 {
    let mut acc = start;
    for i in items {
        acc += i;
    }
    acc
}`;

const X = { name: 'x', type: 'i32', val: '10' };
const B = { name: 'b', type: 'Box<i32>', val: 'ptr', to: 'hb' };
const V = { name: 'v', type: 'Vec<i32>', val: 'ptr len=3 cap=3', to: 'hv' };
const HB = { id: 'hb', label: '20', sub: 'i32 in a Box' };
const HV = { id: 'hv', label: '[1, 2, 3]', sub: '12 bytes' };
const sumFrame = (acc, extra = {}) => ({
  name: 'sum',
  ...extra,
  vars: [
    { name: 'items', type: '&Vec<i32>', val: 'addr of v', to: 'v:v', ref: true },
    { name: 'start', type: 'i32', val: '10' },
    ...(acc != null ? [{ name: 'acc', type: 'i32', val: String(acc), state: extra.accNew ? 'new' : 'live' }] : []),
  ],
});

const steps = [
  {
    line: 2,
    note: 'Calling <code>main</code> pushed a stack frame. <code>x</code> is a fixed-size <code>i32</code>, so it lives in that frame.',
    frames: [{ name: 'main', vars: [{ ...X, state: 'new' }] }],
  },
  {
    line: 3,
    note: '<code>Box::new(20)</code> asks the allocator for 4 bytes on the heap and stores 20 there. The stack only holds a pointer.',
    frames: [{ name: 'main', vars: [X, { ...B, state: 'new' }] }],
    heap: [{ ...HB, state: 'new' }],
  },
  {
    line: 4,
    note: 'A <code>Vec</code> can grow, so its elements go on the heap. The stack part is a fixed 24 bytes: pointer, length, capacity.',
    frames: [{ name: 'main', vars: [X, B, { ...V, state: 'new' }] }],
    heap: [HB, { ...HV, state: 'new' }],
  },
  {
    line: [5, 9],
    note: 'Calling <code>sum</code> pushes a new frame. <code>&amp;v</code> is a <b>borrow</b>: <code>items</code> stores the address of <code>v</code>, nothing is copied or moved. <code>x</code> is copied into <code>start</code>.',
    frames: [{ name: 'main', vars: [X, B, V] }, sumFrame(null, { state: 'new' })],
    heap: [HB, HV],
  },
  {
    line: 10,
    note: '<code>acc</code> is a local of <code>sum</code>. Locals are cheap: making room for them is one stack-pointer adjustment.',
    frames: [{ name: 'main', vars: [X, B, V] }, sumFrame(10, { accNew: true })],
    heap: [HB, HV],
  },
  {
    line: [11, 12],
    note: 'The loop reads the heap elements through the borrowed reference: 10 + 1 + 2 + 3.',
    frames: [{ name: 'main', vars: [X, B, V] }, sumFrame(16, { accNew: true })],
    heap: [HB, HV],
  },
  {
    line: 14,
    note: '<code>acc</code> is the tail expression, so it is the return value. Then the whole <code>sum</code> frame is popped at once. The borrow ends; <code>v</code> was never moved.',
    frames: [{ name: 'main', vars: [X, B, V, { name: 'total', type: 'i32', val: '16', state: 'new' }] }],
    heap: [HB, HV],
  },
  {
    line: 6,
    note: 'Printing <code>b</code> follows the pointer to the heap. <code>Box</code> implements <code>Display</code> by forwarding to the value inside.',
    frames: [{ name: 'main', vars: [X, B, V, { name: 'total', type: 'i32', val: '16' }] }],
    heap: [HB, HV],
  },
  {
    line: 7,
    note: '<span class="lbl ok">drop:</span> <code>main</code> returns. <code>v</code> and <code>b</code> are dropped in reverse order, freeing both heap allocations. The stack frame disappears in one step.',
    frames: [{ name: 'main', vars: [] }],
    heap: [{ ...HB, state: 'freed' }, { ...HV, state: 'freed' }],
  },
];

export function mount(frame) {
  stepper(frame, {
    title: 'Stack frames and heap allocations',
    code,
    steps,
    render: (stage, st) => drawMemory(stage, st),
  });
}
