---
title: Mutex and RwLock
summary: Shared mutable state across threads. A Mutex lets one thread in at a time; an RwLock lets many readers or one writer. Guards unlock automatically, and poisoning tells you a holder panicked.
nodes: Mutex | RwLock
---

`Arc<T>` lets threads share data, but only to read it. To change shared data you need a lock. Rust's locks are unusual in one important way: **the lock owns the data**. You cannot touch the data without holding the lock, so "forgot to lock" bugs cannot compile.

## Mutex<T>

`lock()` blocks until the mutex is free, then returns a `MutexGuard`. The guard dereferences to the data, and **unlocks when it is dropped**.

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let balance = Arc::new(Mutex::new(1_000i64));

    let handles: Vec<_> = (0..4)
        .map(|i| {
            let balance = Arc::clone(&balance);
            thread::spawn(move || {
                let mut b = balance.lock().unwrap(); // blocks until available
                *b -= 100;
                println!("thread {i} withdrew 100, balance now {}", *b);
            }) // guard dropped here: unlocked
        })
        .collect();

    for h in handles {
        h.join().unwrap();
    }
    println!("final balance: {}", balance.lock().unwrap());
}
```

Try both lock types. Note how the waiting thread wakes as soon as the holder drops its guard.

::viz[locks]

## Keep critical sections short

Hold a lock for as little time as possible. Copy out what you need, drop the guard, then do slow work. A block or an explicit `drop(guard)` ends it early.

```rust
use std::sync::Mutex;

fn main() {
    let queue = Mutex::new(vec!["job-1", "job-2", "job-3"]);

    let next = {
        let mut q = queue.lock().unwrap();
        q.pop()
    }; // lock released here, before the slow work

    if let Some(job) = next {
        println!("working on {job} without holding the lock");
    }
    println!("{} jobs left", queue.lock().unwrap().len());
}
```

:::warning
Do not hold a `std::sync::MutexGuard` across an `.await` in async code. The task may move threads or sleep while holding the lock, blocking everyone else. Use `tokio::sync::Mutex` there, or (better) restructure so the guard is dropped before awaiting.
:::

## RwLock<T>

An `RwLock` distinguishes readers from writers: any number of `read()` guards can coexist, but `write()` is exclusive. It helps when reads are frequent and long, and writes rare, such as a routing table or a configuration that reloads now and then.

```rust
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::thread;

fn main() {
    let routes = Arc::new(RwLock::new(HashMap::from([("/", "index"), ("/about", "about")])));

    let readers: Vec<_> = (0..3)
        .map(|i| {
            let routes = Arc::clone(&routes);
            thread::spawn(move || {
                let r = routes.read().unwrap(); // many readers at once
                format!("reader {i} sees {} routes", r.len())
            })
        })
        .collect();

    {
        let mut w = routes.write().unwrap(); // exclusive
        w.insert("/contact", "contact");
    }

    for h in readers {
        println!("{}", h.join().unwrap());
    }
    println!("now {} routes", routes.read().unwrap().len());
}
```

:::note
`RwLock` is not automatically faster. Its bookkeeping costs more than a `Mutex`, and for short critical sections a `Mutex` usually wins. Measure before switching.
:::

## Deadlocks

The compiler prevents data races, but it cannot prevent **deadlocks**: two threads each holding one lock and waiting for the other. The classic rule: always acquire multiple locks in the same global order.

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn transfer(from: &Mutex<i64>, to: &Mutex<i64>, amount: i64) {
    // Lock in a consistent order (by address) so two opposite transfers cannot deadlock.
    let (first, second) = if (from as *const _) < (to as *const _) { (from, to) } else { (to, from) };
    let mut a = first.lock().unwrap();
    let mut b = second.lock().unwrap();
    if std::ptr::eq(first, from) {
        *a -= amount;
        *b += amount;
    } else {
        *b -= amount;
        *a += amount;
    }
}

fn main() {
    let alice = Arc::new(Mutex::new(100));
    let bob = Arc::new(Mutex::new(100));
    let (a1, b1) = (Arc::clone(&alice), Arc::clone(&bob));
    let t1 = thread::spawn(move || for _ in 0..1000 { transfer(&a1, &b1, 1) });
    let (a2, b2) = (Arc::clone(&alice), Arc::clone(&bob));
    let t2 = thread::spawn(move || for _ in 0..1000 { transfer(&b2, &a2, 1) });
    t1.join().unwrap();
    t2.join().unwrap();
    println!("alice {} bob {}", alice.lock().unwrap(), bob.lock().unwrap());
}
```

Also never call `lock()` twice on the same `Mutex` in one thread: `std::sync::Mutex` is not re-entrant, so the second call waits forever.

## Poisoning

If a thread panics while holding a guard, the mutex becomes **poisoned**: later `lock()` calls return `Err`, warning you the data may be half-updated. That is why you see `.lock().unwrap()`. You can recover the data anyway with `into_inner()` on the error.

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let data = Arc::new(Mutex::new(vec![1, 2, 3]));
    let d = Arc::clone(&data);
    let _ = thread::spawn(move || {
        let mut v = d.lock().unwrap();
        v.push(4);
        panic!("crashed while holding the lock");
    })
    .join();

    match data.lock() {
        Ok(v) => println!("fine: {v:?}"),
        Err(poisoned) => {
            let v = poisoned.into_inner();
            println!("poisoned, but recovered {v:?}");
        }
    }
}
```

## Other tools in std::sync

| Type | Use it for |
|---|---|
| `Mutex<T>` | General shared mutable state |
| `RwLock<T>` | Read-heavy shared state |
| `AtomicUsize`, `AtomicBool`, ... | Single counters and flags, no lock at all |
| `OnceLock<T>` / `LazyLock<T>` | Initialise a global exactly once |
| `Condvar` | Wait until a condition on locked data becomes true |
| `Barrier` | Make N threads wait for each other |
| `mpsc` channels | Send data instead of sharing it (next lesson) |

:::exercise Thread-safe hit counter
Count page hits from several threads into a `Arc<Mutex<HashMap<String, u32>>>`. Each of 4 threads records 250 hits for `"/"` and 250 for `"/api"`. Print the totals.

```rust exercise
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let hits: Arc<Mutex<HashMap<String, u32>>> = Arc::new(Mutex::new(HashMap::new()));
    // spawn 4 threads, join them, print the map
}
```

```rust solution
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let hits: Arc<Mutex<HashMap<String, u32>>> = Arc::new(Mutex::new(HashMap::new()));
    let handles: Vec<_> = (0..4)
        .map(|_| {
            let hits = Arc::clone(&hits);
            thread::spawn(move || {
                for i in 0..500 {
                    let path = if i % 2 == 0 { "/" } else { "/api" };
                    *hits.lock().unwrap().entry(path.to_string()).or_insert(0) += 1;
                }
            })
        })
        .collect();
    for h in handles {
        h.join().unwrap();
    }
    let map = hits.lock().unwrap();
    let mut totals: Vec<_> = map.iter().collect();
    totals.sort();
    println!("{totals:?}");
}
```
:::

:::quiz
? When is a `Mutex` unlocked?
- When you call `unlock()`
+ When the `MutexGuard` returned by `lock()` is dropped
- At the end of the thread
> Unlocking is tied to the guard's lifetime: RAII again.

? What can an `RwLock` allow that a `Mutex` cannot?
+ Several readers holding the lock at the same time
- Several writers at the same time
- Access without locking
> Writers are still exclusive.

? What does a poisoned mutex mean?
- The data was freed
+ A thread panicked while holding the lock, so the data may be inconsistent
- Too many threads are waiting
> `lock()` returns `Err(PoisonError)`; you can still get at the data with `into_inner()`.

? Which bug can safe Rust NOT rule out at compile time?
- Data races
+ Deadlocks
- Use after free
> Locking discipline (a consistent lock order, short critical sections) is still on you.
:::

:::checklist
- I can share mutable state across threads with `Arc<Mutex<T>>`
- I know the guard unlocks on drop and how to release it early
- I can use `RwLock` for read-heavy data and know it is not automatically faster
- I can explain deadlock and avoid it with a consistent lock order
- I can handle a poisoned mutex
:::
