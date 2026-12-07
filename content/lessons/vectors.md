---
title: Vectors
summary: Vec<T> is the growable array you will use more than any other collection. Create, read, change and iterate it, understand capacity and reallocation, and avoid the classic borrow mistakes.
nodes: Vector
---

`Vec<T>` stores any number of values of one type, contiguously on the heap. It is the default collection in Rust: reach for something else only when you have a reason.

## Creating and reading

```rust
fn main() {
    let mut v: Vec<i32> = Vec::new();
    v.push(10);
    v.push(20);
    v.push(30);

    let w = vec![1, 2, 3];               // macro with initial values
    let zeros = vec![0u8; 5];            // five zeros
    let squares: Vec<u64> = (1..=5).map(|n| n * n).collect();

    println!("{v:?} {w:?} {zeros:?} {squares:?}");
    println!("third: {}", v[2]);         // panics if out of bounds
    println!("tenth: {:?}", v.get(9));   // None instead
    println!("first {:?}, last {:?}, len {}", v.first(), v.last(), v.len());
}
```

## Changing a vector

```rust
fn main() {
    let mut tasks = vec!["write", "test", "ship"];
    tasks.insert(1, "review");        // shift right: O(n)
    let removed = tasks.remove(0);    // shift left: O(n)
    tasks.push("celebrate");          // amortised O(1)
    let last = tasks.pop();           // Option<T>, O(1)
    println!("{tasks:?} removed={removed} popped={last:?}");

    let mut nums = vec![5, 3, 8, 1, 9, 2];
    nums.sort();
    nums.dedup();
    nums.retain(|&n| n != 8);         // keep only matching items
    nums.extend([20, 30]);
    nums.truncate(5);
    nums.swap(0, 1);
    println!("{nums:?} contains 9: {}", nums.contains(&9));

    let drained: Vec<i32> = nums.drain(..2).collect(); // remove a range and take it
    println!("drained {drained:?}, left {nums:?}");
}
```

## Iterating

| Loop | Item type | Vector afterwards |
|---|---|---|
| `for x in &v` (or `v.iter()`) | `&T` | Unchanged and still usable |
| `for x in &mut v` (or `v.iter_mut()`) | `&mut T` | Changed in place |
| `for x in v` (or `v.into_iter()`) | `T` | Moved, gone |

```rust
fn main() {
    let mut prices = vec![100, 250, 75];
    for p in &mut prices {
        *p = *p * 110 / 100; // add 10%: dereference to write through the &mut
    }
    for (i, p) in prices.iter().enumerate() {
        println!("item {i}: {p}");
    }
    let total: i32 = prices.iter().sum();
    let expensive: Vec<&i32> = prices.iter().filter(|&&p| p > 100).collect();
    println!("total {total}, expensive {expensive:?}");

    for p in prices {
        // prices is moved into the loop
        let _ = p;
    }
    // println!("{prices:?}"); // error: value used after move
}
```

## Length, capacity and reallocation

A Vec stores three words: a pointer to its heap buffer, its **length** (items in use) and its **capacity** (items that fit before it must grow). When a push exceeds capacity, Vec allocates a bigger buffer, roughly double, and moves everything over. Push a few items:

::viz[vec-growth]

```rust
fn main() {
    let mut v = Vec::new();
    let mut last_cap = v.capacity();
    for i in 0..100 {
        v.push(i);
        if v.capacity() != last_cap {
            println!("len {:3} -> capacity grew to {}", v.len(), v.capacity());
            last_cap = v.capacity();
        }
    }
    let mut known = Vec::with_capacity(100); // one allocation, no regrowth
    known.extend(0..100);
    println!("with_capacity: len {} cap {}", known.len(), known.capacity());
}
```

:::help
If you know roughly how many items you will push, use `Vec::with_capacity(n)`. It avoids repeated reallocation and copying.
:::

## The classic borrow mistake

Holding a reference into a vector and then pushing is rejected. A push may reallocate the buffer, which would leave the reference dangling. In C++ this compiles and corrupts memory; in Rust it is error E0502.

```rust fails
fn main() {
    let mut v = vec![1, 2, 3];
    let first = &v[0];
    v.push(4);
    println!("first is {first}");
}
```

Fixes: copy the value out (`let first = v[0];`), finish using the reference before the push, or store an index instead of a reference.

## Vectors of different types

A Vec holds one type. To store mixed values, wrap them in an enum (closed set, known up front) or use trait objects like `Vec<Box<dyn Trait>>` (open set).

```rust
#[derive(Debug)]
enum Cell {
    Int(i64),
    Text(String),
    Empty,
}

fn main() {
    let row = vec![Cell::Int(42), Cell::Text("rust".into()), Cell::Empty];
    for c in &row {
        match c {
            Cell::Int(n) => println!("number {n}"),
            Cell::Text(s) => println!("text {s}"),
            Cell::Empty => println!("(empty)"),
        }
    }
}
```

:::exercise Moving average
Write `moving_average(data: &[f64], window: usize) -> Vec<f64>` that returns the average of every run of `window` consecutive values. Hint: `windows`.

```rust exercise
fn moving_average(data: &[f64], window: usize) -> Vec<f64> {
    Vec::new()
}

fn main() {
    let latency_ms = [12.0, 15.0, 11.0, 40.0, 13.0, 12.0];
    println!("{:?}", moving_average(&latency_ms, 3));
}
```

```rust solution
fn moving_average(data: &[f64], window: usize) -> Vec<f64> {
    if window == 0 {
        return Vec::new();
    }
    data.windows(window)
        .map(|w| w.iter().sum::<f64>() / window as f64)
        .collect()
}

fn main() {
    let latency_ms = [12.0, 15.0, 11.0, 40.0, 13.0, 12.0];
    println!("{:?}", moving_average(&latency_ms, 3));
}
```
:::

:::quiz
? What is the difference between `len()` and `capacity()`?
+ `len` is the number of items stored; `capacity` is how many fit before reallocating
- They are always equal
- `capacity` counts bytes
> Capacity is at least the length. Growth happens when length would exceed it.

? Why does `let first = &v[0]; v.push(4); use(first);` fail to compile?
- Vectors cannot hold references
+ `push` needs `&mut v` while `first` still borrows `v`, and a reallocation could invalidate `first`
- `v[0]` returns an Option
> This is the borrow checker preventing a real use-after-free.

? Which loop lets you change each element in place?
- `for x in v.iter()`
+ `for x in &mut v`
- `for x in v.clone()`
> `&mut v` yields `&mut T`; write through it with `*x = ...`.
:::

:::checklist
- I can create vectors with `Vec::new`, `vec![]`, `with_capacity` and `collect`
- I can push, pop, insert, remove, retain, sort and dedup
- I know the three ways to iterate (`&v`, `&mut v`, `v`) and what each does to the vector
- I can explain length versus capacity and why reallocation invalidates references
- I can store mixed data in a Vec using an enum
:::
