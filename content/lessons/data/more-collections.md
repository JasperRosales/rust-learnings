---
title: Stacks, queues, linked lists and binary heaps
summary: Vec as a stack, VecDeque as a queue, why LinkedList is rarely the answer, and BinaryHeap for priority queues, with the cost of each operation.
nodes: Stack | Queue | LinkedList | Binary Heap
---

The standard library's `std::collections` has a small, carefully chosen set of collections. Here are the sequence-like ones beyond `Vec`, and when each one wins.

## Stack: just use Vec

A stack is last-in, first-out. `Vec` already has `push` and `pop` at the end in O(1), so it *is* the stack type.

```rust
fn balanced(input: &str) -> bool {
    let mut stack = Vec::new();
    for c in input.chars() {
        match c {
            '(' | '[' | '{' => stack.push(c),
            ')' => if stack.pop() != Some('(') { return false },
            ']' => if stack.pop() != Some('[') { return false },
            '}' => if stack.pop() != Some('{') { return false },
            _ => {}
        }
    }
    stack.is_empty()
}

fn main() {
    for s in ["fn main() { let v = vec![1, 2]; }", "{ [ ( ] ) }", "((("] {
        println!("{s:32} balanced: {}", balanced(s));
    }
}
```

## Queue: VecDeque

A queue is first-in, first-out. Removing from the front of a `Vec` is O(n) because everything shifts. `VecDeque` is a **ring buffer**: it can push and pop at both ends in O(1).

```rust
use std::collections::VecDeque;

fn main() {
    // A job queue: producers push to the back, workers take from the front.
    let mut jobs: VecDeque<&str> = VecDeque::new();
    jobs.push_back("resize image");
    jobs.push_back("send email");
    jobs.push_back("rebuild index");
    jobs.push_front("URGENT: restart worker"); // jump the line

    while let Some(job) = jobs.pop_front() {
        println!("running: {job}");
    }

    // A fixed-size window of recent values (e.g. last N latency samples).
    let mut recent: VecDeque<u32> = VecDeque::with_capacity(3);
    for sample in [12, 15, 11, 40, 13] {
        if recent.len() == 3 {
            recent.pop_front();
        }
        recent.push_back(sample);
        println!("window {:?}", recent);
    }
}
```

## Breadth-first search with a queue

Queues are the heart of BFS, for example finding the fewest hops between routers in a network.

```rust
use std::collections::{HashMap, VecDeque};

fn hops(links: &[(&'static str, &'static str)], from: &'static str, to: &'static str) -> Option<usize> {
    let mut graph: HashMap<&str, Vec<&str>> = HashMap::new();
    for &(a, b) in links {
        graph.entry(a).or_default().push(b);
        graph.entry(b).or_default().push(a);
    }
    let mut queue = VecDeque::from([(from, 0)]);
    let mut seen = vec![from];
    while let Some((node, dist)) = queue.pop_front() {
        if node == to {
            return Some(dist);
        }
        for &next in graph.get(node).into_iter().flatten() {
            if !seen.contains(&next) {
                seen.push(next);
                queue.push_back((next, dist + 1));
            }
        }
    }
    None
}

fn main() {
    let links = [("home", "isp"), ("isp", "ix"), ("ix", "cdn"), ("isp", "cdn"), ("ix", "origin")];
    println!("home -> origin: {:?} hops", hops(&links, "home", "origin"));
    println!("home -> cdn:    {:?} hops", hops(&links, "home", "cdn"));
}
```

## LinkedList: rarely the right choice

`std::collections::LinkedList` is a doubly linked list. It gives O(1) push and pop at both ends and O(1) splicing of whole lists, but every node is a separate heap allocation and walking it jumps around memory, which defeats CPU caches. In practice `Vec` or `VecDeque` is faster for almost every workload, even for inserts in the middle of small lists.

```rust
use std::collections::LinkedList;

fn main() {
    let mut a: LinkedList<u32> = LinkedList::from([1, 2, 3]);
    let mut b: LinkedList<u32> = LinkedList::from([4, 5]);
    a.append(&mut b);          // O(1): relinks nodes, b is now empty
    a.push_front(0);
    println!("{a:?} (b is empty: {})", b.is_empty());
}
```

:::note
Writing your own linked list in safe Rust is famously awkward, because each node is pointed to from two places. It is a great exercise once you know `Box`, `Rc` and `RefCell`; see "Learning Rust With Entirely Too Many Linked Lists".
:::

## BinaryHeap: a priority queue

`BinaryHeap<T>` always gives you the **largest** item first. Push and pop are O(log n), peek is O(1). Internally it is a complete binary tree stored in a `Vec`. Push and pop to watch it keep that order:

::viz[binary-heap]

```rust
use std::cmp::Reverse;
use std::collections::BinaryHeap;

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Task {
    priority: u8,       // compared first, because it is the first field
    name: &'static str,
}

fn main() {
    let mut heap = BinaryHeap::new();
    heap.push(Task { priority: 2, name: "write docs" });
    heap.push(Task { priority: 9, name: "fix outage" });
    heap.push(Task { priority: 5, name: "review PR" });
    while let Some(task) = heap.pop() {
        println!("{} ({})", task.name, task.priority);
    }

    // Wrap in Reverse for a min-heap: smallest first.
    let mut timers = BinaryHeap::new();
    for deadline_ms in [300, 100, 200] {
        timers.push(Reverse(deadline_ms));
    }
    println!("next timer fires at {:?} ms", timers.peek().map(|r| r.0));
}
```

Async runtimes use exactly this min-heap trick to know which timer fires next.

## Cost summary

| Operation | `Vec` | `VecDeque` | `LinkedList` | `BinaryHeap` |
|---|---|---|---|---|
| Push / pop back | O(1)* | O(1)* | O(1) | push O(log n) |
| Push / pop front | O(n) | O(1)* | O(1) | pop max O(log n) |
| Index `[i]` | O(1) | O(1) | O(n) | no |
| Insert in middle | O(n) | O(n) | O(1) once found | no |
| Peek max | O(n) | O(n) | O(n) | O(1) |

Entries marked * are amortised: occasionally a reallocation costs O(n).

:::exercise Merge sorted streams
Merge several sorted lists into one sorted list using a `BinaryHeap` of `Reverse((value, list_index, position))`. This is how databases merge sorted runs.

```rust exercise
use std::cmp::Reverse;
use std::collections::BinaryHeap;

fn merge(lists: &[Vec<i32>]) -> Vec<i32> {
    let mut out = Vec::new();
    // seed the heap with the first item of each list, then pop and refill
    out
}

fn main() {
    let lists = vec![vec![1, 4, 9], vec![2, 3, 10], vec![0, 7]];
    println!("{:?}", merge(&lists));
}
```

```rust solution
use std::cmp::Reverse;
use std::collections::BinaryHeap;

fn merge(lists: &[Vec<i32>]) -> Vec<i32> {
    let mut heap = BinaryHeap::new();
    for (i, list) in lists.iter().enumerate() {
        if let Some(&first) = list.first() {
            heap.push(Reverse((first, i, 0)));
        }
    }
    let mut out = Vec::new();
    while let Some(Reverse((value, i, pos))) = heap.pop() {
        out.push(value);
        if let Some(&next) = lists[i].get(pos + 1) {
            heap.push(Reverse((next, i, pos + 1)));
        }
    }
    out
}

fn main() {
    let lists = vec![vec![1, 4, 9], vec![2, 3, 10], vec![0, 7]];
    println!("{:?}", merge(&lists));
}
```
:::

:::quiz
? Which type should you use for a FIFO queue?
- `Vec`, removing with `remove(0)`
+ `VecDeque`
- `LinkedList`
- `BinaryHeap`
> `VecDeque::pop_front` is O(1). `Vec::remove(0)` shifts every element.

? `BinaryHeap::pop` returns...
+ The largest item
- The smallest item
- The most recently pushed item
> It is a max-heap. Wrap items in `std::cmp::Reverse` to get the smallest first.

? Why is `LinkedList` usually slower than `Vec` in practice?
- It has worse big-O for push
+ Each node is a separate allocation, so traversal misses the CPU cache
- It is not in the standard library
> Contiguous memory wins on modern hardware for most workloads.
:::

:::checklist
- I can use `Vec` as a stack and `VecDeque` as a queue or ring buffer
- I can implement breadth-first search with a queue
- I can explain why `LinkedList` is rarely the right choice
- I can use `BinaryHeap` as a max-heap and as a min-heap with `Reverse`
- I can pick the right collection from the cost table
:::
