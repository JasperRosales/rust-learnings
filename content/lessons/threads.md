---
title: Threads, channels and message passing
summary: Spawn OS threads, move data into them, join their results, borrow with scoped threads, and understand the Send and Sync traits that make "fearless concurrency" a compile-time guarantee.
nodes: Threads, Channels and Message Passing
---

## Spawning threads

`std::thread::spawn` starts an OS thread running a closure and returns a `JoinHandle`. `join()` waits for it and gives back its return value (or the panic, as an `Err`).

```rust
use std::thread;
use std::time::Duration;

fn main() {
    let handle = thread::spawn(|| {
        for i in 1..=3 {
            println!("  worker step {i}");
            thread::sleep(Duration::from_millis(30));
        }
        42 // the thread's result
    });

    for i in 1..=3 {
        println!("main step {i}");
        thread::sleep(Duration::from_millis(20));
    }

    let answer = handle.join().unwrap();
    println!("worker returned {answer}");
}
```

Run it a few times: the interleaving changes. Threads run truly in parallel, and the OS decides the order.

:::warning
When `main` returns, the process exits and every other thread is killed mid-work. Always `join` threads whose work matters.
:::

## move closures

A spawned thread may outlive the function that spawned it, so its closure cannot borrow local variables. `move` transfers ownership of the captured values into the thread.

```rust fails
use std::thread;

fn main() {
    let names = vec!["ada", "grace"];
    let h = thread::spawn(|| {
        println!("{names:?}"); // borrows names, which might be dropped first
    });
    h.join().unwrap();
}
```

```rust
use std::thread;

fn main() {
    let names = vec!["ada", "grace"];
    let h = thread::spawn(move || {
        println!("thread owns {names:?}");
        names.len()
    });
    println!("count: {}", h.join().unwrap());
    // names is gone from main: it moved into the thread
}
```

## Splitting work across threads

```rust
use std::thread;

fn main() {
    let data: Vec<u64> = (1..=1_000_000).collect();
    let chunk = data.len() / 4;

    let handles: Vec<_> = data
        .chunks(chunk)
        .map(|part| {
            let part = part.to_vec(); // each thread owns its own copy
            thread::spawn(move || part.iter().map(|x| x * x % 7).sum::<u64>())
        })
        .collect();

    let total: u64 = handles.into_iter().map(|h| h.join().unwrap()).sum();
    println!("total = {total}");
}
```

## Scoped threads: borrowing safely

Copying data into each thread is wasteful. `thread::scope` guarantees every thread spawned inside it finishes before the scope ends, so the threads **can borrow** local data, even mutably (each thread a different part).

```rust
use std::thread;

fn main() {
    let mut pixels = vec![0u8; 16];
    let readings = [3, 1, 4, 1, 5, 9, 2, 6];

    thread::scope(|s| {
        for (i, chunk) in pixels.chunks_mut(4).enumerate() {
            s.spawn(move || {
                for p in chunk.iter_mut() {
                    *p = (i as u8 + 1) * 10; // each thread writes its own chunk
                }
            });
        }
        s.spawn(|| println!("sum of readings: {}", readings.iter().sum::<i32>())); // shared borrow
    }); // all threads joined here

    println!("{pixels:?}");
}
```

## Message passing

Rather than sharing memory, threads can hand data to each other through channels (see the Channels lesson for the full tour). A typical shape is a pool of workers pulling jobs and sending results back:

```rust
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

fn main() {
    let (job_tx, job_rx) = mpsc::channel::<u64>();
    let (result_tx, result_rx) = mpsc::channel::<(usize, u64, u64)>();
    let job_rx = Arc::new(Mutex::new(job_rx)); // one receiver shared by all workers

    let workers: Vec<_> = (0..3)
        .map(|id| {
            let jobs = Arc::clone(&job_rx);
            let results = result_tx.clone();
            thread::spawn(move || loop {
                let job = jobs.lock().unwrap().recv(); // lock only while taking a job
                match job {
                    Ok(n) => results.send((id, n, (1..=n).product())).unwrap(),
                    Err(_) => break, // channel closed: no more jobs
                }
            })
        })
        .collect();
    drop(result_tx);

    for n in [5, 10, 15, 20] {
        job_tx.send(n).unwrap();
    }
    drop(job_tx); // close the job queue so workers exit

    for (id, n, fact) in result_rx {
        println!("worker {id}: {n}! = {fact}");
    }
    for w in workers {
        w.join().unwrap();
    }
}
```

This is the same structure the networking track uses for a thread-pool TCP server.

## Send and Sync: how the compiler knows

Two marker traits, implemented automatically by the compiler, make thread safety a type-level property:

| Trait | Meaning | Not implemented by |
|---|---|---|
| `Send` | Ownership of the value can move to another thread | `Rc<T>`, raw pointers |
| `Sync` | `&T` can be shared between threads (`T: Sync` iff `&T: Send`) | `Cell<T>`, `RefCell<T>`, `Rc<T>` |

`thread::spawn` requires its closure to be `Send + 'static`. Try sending an `Rc` across threads and the compiler refuses, naming the exact type that is not `Send`. That is "fearless concurrency": data races are compile errors, not 3 a.m. pages.

```rust fails
use std::cell::RefCell;
use std::sync::Arc;
use std::thread;

fn main() {
    let shared = Arc::new(RefCell::new(0)); // RefCell is not Sync
    let s = Arc::clone(&shared);
    thread::spawn(move || *s.borrow_mut() += 1).join().unwrap();
}
```

## Thread builder, names and parallelism

```rust
use std::thread;

fn main() {
    let cores = thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    println!("this machine can run {cores} threads in parallel");

    let h = thread::Builder::new()
        .name("io-worker".into())
        .stack_size(4 * 1024 * 1024)
        .spawn(|| format!("hello from {}", thread::current().name().unwrap()))
        .unwrap();
    println!("{}", h.join().unwrap());
}
```

:::help
For data-parallel loops, the `rayon` crate turns `.iter()` into `.par_iter()` and spreads the work over a thread pool automatically. For I/O-heavy work with thousands of connections, prefer async (two lessons ahead) over one thread per connection.
:::

:::exercise Parallel prime count
Count primes below 200 000 using 4 scoped threads, each checking a quarter of the range. Compare the result with a single-threaded count.

```rust exercise
fn is_prime(n: u32) -> bool {
    if n < 2 {
        return false;
    }
    let mut d = 2;
    while d * d <= n {
        if n % d == 0 {
            return false;
        }
        d += 1;
    }
    true
}

fn main() {
    let limit = 200_000;
    let single = (0..limit).filter(|&n| is_prime(n)).count();
    // let parallel = ... use std::thread::scope
    println!("single: {single}");
}
```

```rust solution
use std::thread;

fn is_prime(n: u32) -> bool {
    if n < 2 {
        return false;
    }
    let mut d = 2;
    while d * d <= n {
        if n % d == 0 {
            return false;
        }
        d += 1;
    }
    true
}

fn main() {
    let limit = 200_000;
    let single = (0..limit).filter(|&n| is_prime(n)).count();

    let step = limit / 4;
    let parallel: usize = thread::scope(|s| {
        let handles: Vec<_> = (0..4)
            .map(|i| s.spawn(move || (i * step..(i + 1) * step).filter(|&n| is_prime(n)).count()))
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).sum()
    });
    println!("single: {single}, parallel: {parallel}");
}
```
:::

:::quiz
? Why does a closure passed to `thread::spawn` usually need `move`?
+ The thread may outlive the current function, so it must own what it uses
- `move` makes the thread start faster
- Closures cannot capture variables otherwise
> `spawn` requires a `'static` closure: no borrows of local data.

? What does `thread::scope` allow that `thread::spawn` does not?
- More threads
+ Borrowing local variables, because all scoped threads are joined before the scope returns
- Returning values from threads
> Scoped threads cannot outlive the borrowed data, so borrowing is safe.

? `Rc<T>` is not `Send`. What happens if you move one into `thread::spawn`?
- It panics at run time
+ Compile error naming `Rc` as not `Send`
- The count becomes atomic automatically
> Thread-safety is checked by the type system.
:::

:::checklist
- I can spawn threads, join them, and get their return values
- I know why `move` is needed and what happens to threads when `main` returns
- I can borrow data across threads with `thread::scope`
- I can build a worker pool with channels and `Arc<Mutex<Receiver>>`
- I can explain `Send` and `Sync` and read the errors they produce
:::
