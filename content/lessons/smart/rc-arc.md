---
title: Rc, Arc, and interior mutability
summary: Shared ownership through reference counting. Rc for one thread, Arc across threads, Weak to break cycles, and RefCell or Mutex when shared data must change.
nodes: RC | Arc
---

Ownership says one owner per value. Sometimes data genuinely has several owners: a graph node referenced by many edges, a config shared by every connection handler. For that, Rust offers **reference-counted** pointers.

## Rc<T>: shared ownership on one thread

`Rc::new` puts the value on the heap next to a counter. `Rc::clone` does not copy the value: it increments the counter and returns another pointer. Dropping an `Rc` decrements the counter; when it reaches zero the value is freed.

::viz[rc-count]

```rust
use std::rc::Rc;

#[derive(Debug)]
struct Config {
    name: String,
    max_connections: u32,
}

struct Worker {
    id: u32,
    config: Rc<Config>,
}

fn main() {
    let config = Rc::new(Config { name: "prod".into(), max_connections: 100 });
    println!("count after new: {}", Rc::strong_count(&config));

    let workers: Vec<Worker> = (1..=3)
        .map(|id| Worker { id, config: Rc::clone(&config) })
        .collect();
    println!("count with 3 workers: {}", Rc::strong_count(&config));

    for w in &workers {
        println!("worker {} uses {} (max {})", w.id, w.config.name, w.config.max_connections);
    }
    drop(workers);
    println!("count after dropping workers: {}", Rc::strong_count(&config));
}
```

:::note
Write `Rc::clone(&x)` rather than `x.clone()`. Both work, but the explicit form tells readers this is a cheap counter bump, not a deep copy.
:::

## Rc gives shared, read-only access

An `Rc<T>` only hands out `&T`. If several owners could all get `&mut T`, the borrowing rules would be broken. To mutate shared data you need **interior mutability**: a type that checks the borrow rules at run time instead of compile time.

## RefCell<T>: borrow checking at run time

`RefCell` lets you call `.borrow()` (shared) or `.borrow_mut()` (exclusive) through a `&RefCell`. Break the rules and it **panics** instead of failing to compile. `Rc<RefCell<T>>` is the standard "shared and mutable, single thread" combination.

```rust
use std::cell::RefCell;
use std::rc::Rc;

fn main() {
    let log = Rc::new(RefCell::new(Vec::<String>::new()));

    let a = Rc::clone(&log);
    let b = Rc::clone(&log);
    a.borrow_mut().push("connected".into());
    b.borrow_mut().push("sent hello".into());

    println!("{} entries: {:?}", log.borrow().len(), log.borrow());
}
```

```rust panics
use std::cell::RefCell;

fn main() {
    let cell = RefCell::new(5);
    let reader = cell.borrow();
    let mut writer = cell.borrow_mut(); // panics: already borrowed
    *writer += 1;
    println!("{reader}");
}
```

For `Copy` values, `Cell<T>` is lighter: `get()` and `set()` with no borrow tracking at all.

## Weak<T>: references that do not keep the value alive

Two `Rc`s pointing at each other never reach zero, so they leak. Break cycles by making the back-pointer a `Weak`, which does not count as an owner. `upgrade()` returns `Some(Rc)` while the value lives and `None` after.

```rust
use std::cell::RefCell;
use std::rc::{Rc, Weak};

struct Node {
    name: String,
    parent: RefCell<Weak<Node>>,
    children: RefCell<Vec<Rc<Node>>>,
}

fn main() {
    let root = Rc::new(Node { name: "root".into(), parent: RefCell::new(Weak::new()), children: RefCell::new(vec![]) });
    let leaf = Rc::new(Node { name: "leaf".into(), parent: RefCell::new(Weak::new()), children: RefCell::new(vec![]) });

    *leaf.parent.borrow_mut() = Rc::downgrade(&root);
    root.children.borrow_mut().push(Rc::clone(&leaf));

    let parent_name = leaf.parent.borrow().upgrade().map(|p| p.name.clone());
    println!("leaf's parent: {parent_name:?}, root has {} child", root.children.borrow().len());
    println!("root strong={} weak={}", Rc::strong_count(&root), Rc::weak_count(&root));
}
```

## Arc<T>: the thread-safe Rc

`Rc` uses a plain counter, so two threads updating it at once could corrupt it. The compiler stops you: `Rc` is not `Send`. `Arc` (atomically reference counted) uses atomic instructions for the count and can cross threads. Pair it with `Mutex` or `RwLock` (next lessons) for shared mutable state.

```rust fails
use std::rc::Rc;
use std::thread;

fn main() {
    let data = Rc::new(vec![1, 2, 3]);
    let d = Rc::clone(&data);
    thread::spawn(move || println!("{d:?}")).join().unwrap();
}
```

```rust
use std::sync::{Arc, Mutex};
use std::thread;

fn main() {
    let hits = Arc::new(Mutex::new(0u32));
    let mut handles = Vec::new();
    for _ in 0..8 {
        let hits = Arc::clone(&hits);
        handles.push(thread::spawn(move || {
            for _ in 0..1000 {
                *hits.lock().unwrap() += 1;
            }
        }));
    }
    for h in handles {
        h.join().unwrap();
    }
    println!("total hits: {}", *hits.lock().unwrap());
}
```

## Choosing a pointer

| Situation | Use |
|---|---|
| One owner, value on the heap | `Box<T>` |
| Several owners, one thread, read-only | `Rc<T>` |
| Several owners, one thread, mutable | `Rc<RefCell<T>>` (or `Rc<Cell<T>>` for Copy values) |
| Several owners, many threads, read-only | `Arc<T>` |
| Several owners, many threads, mutable | `Arc<Mutex<T>>` or `Arc<RwLock<T>>` |
| Back-pointers and caches that must not keep things alive | `Weak<T>` |

:::exercise Shared inventory
Two "shops" share one inventory. Model it with `Rc<RefCell<HashMap<String, u32>>>`. Write `sell(&self, item, qty) -> Result<(), String>` that fails if stock is short, then sell from both shops and print the remaining stock.

```rust exercise
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

struct Shop {
    name: &'static str,
    stock: Rc<RefCell<HashMap<String, u32>>>,
}

fn main() {
    let stock = Rc::new(RefCell::new(HashMap::from([("crab".to_string(), 5)])));
    let a = Shop { name: "north", stock: Rc::clone(&stock) };
    let b = Shop { name: "south", stock: Rc::clone(&stock) };
    // implement Shop::sell and try selling 3 from a, then 3 from b
    println!("{} and {} share {:?}", a.name, b.name, stock.borrow());
}
```

```rust solution
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

struct Shop {
    name: &'static str,
    stock: Rc<RefCell<HashMap<String, u32>>>,
}

impl Shop {
    fn sell(&self, item: &str, qty: u32) -> Result<(), String> {
        let mut stock = self.stock.borrow_mut();
        let have = stock.get_mut(item).ok_or(format!("{item} not stocked"))?;
        if *have < qty {
            return Err(format!("{}: only {have} {item} left", self.name));
        }
        *have -= qty;
        Ok(())
    }
}

fn main() {
    let stock = Rc::new(RefCell::new(HashMap::from([("crab".to_string(), 5)])));
    let a = Shop { name: "north", stock: Rc::clone(&stock) };
    let b = Shop { name: "south", stock: Rc::clone(&stock) };
    println!("{:?}", a.sell("crab", 3));
    println!("{:?}", b.sell("crab", 3));
    println!("left: {:?}", stock.borrow());
}
```
:::

:::quiz
? What does `Rc::clone(&rc)` do?
- Deep-copies the value
+ Increments the reference count and returns another pointer to the same value
- Moves the value
> Cloning an Rc is cheap: no heap allocation, no copy of the data.

? Why can't you send an `Rc<T>` to another thread?
+ Its counter is not atomic, so `Rc` is not `Send`
- Threads cannot share heap data
- `Rc` lives on the stack
> Use `Arc<T>` for sharing across threads.

? What happens if you call `borrow_mut()` on a `RefCell` that is already borrowed?
- Compile error
+ Panic at run time
- It waits until the other borrow ends
> RefCell enforces the borrowing rules dynamically. `try_borrow_mut` returns a `Result` instead.

? How do you avoid memory leaks from reference cycles?
- Use `Box` everywhere
+ Make one direction of the cycle a `Weak` pointer
- Call `Rc::free`
> Weak references do not keep the value alive.
:::

:::checklist
- I can share data with `Rc` and read the strong count
- I can mutate shared data with `Rc<RefCell<T>>` and know RefCell panics on conflicting borrows
- I can break reference cycles with `Weak` and `upgrade`
- I can explain why `Rc` is not `Send` and use `Arc<Mutex<T>>` across threads
- I can pick between `Box`, `Rc`, `Arc`, `RefCell` and `Mutex` for a situation
:::
