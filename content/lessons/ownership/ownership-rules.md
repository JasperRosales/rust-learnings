---
title: Ownership rules and memory safety
summary: Three rules, checked at compile time, replace both the garbage collector and manual free. Learn them here and most later compiler errors will make sense.
nodes: Ownership Rules & Memory Safety
---

Every language has to answer one question: **when is it safe to free memory?** C hands the job to you, which leads to double frees, use-after-free and leaks. Java, Go and Python run a garbage collector, which costs memory and pause time. Rust answers it at compile time, with ownership.

## The three rules

1. Each value in Rust has exactly one **owner**, a variable or another value that holds it.
2. There can only be one owner at a time.
3. When the owner goes out of scope, the value is **dropped**: its destructor runs and its memory is freed.

That is the whole system. Borrowing (next lesson) adds a way to *use* a value without owning it.

```rust
fn main() {
    {                                   // s is not valid here, not declared yet
        let s = String::from("hello");  // s is valid from this point on
        println!("{s}");                // use s
    }                                   // scope ends: s is dropped, memory freed
    // println!("{s}"); // error[E0425]: cannot find value `s` in this scope
}
```

## Moves

Assigning a heap-owning value to another variable, or passing it to a function, **moves** it. The old name can no longer be used. Step through the diagram to see why: a `String` is a small struct on the stack that points at heap bytes. Copying only the struct would leave two owners of one buffer, so Rust invalidates the first.

::viz[ownership]

Try the error yourself. This example does not compile; press **Compile** and read the message, then fix it by using `s2` or by cloning.

```rust fails
fn main() {
    let s1 = String::from("hello");
    let s2 = s1;
    println!("{s1}, world!");
}
```

:::note
A move is cheap: it copies 24 bytes (pointer, length, capacity) no matter how long the string is. What it changes is who is responsible for freeing.
:::

## Copy types

Types whose values are entirely on the stack and are cheap to duplicate implement the `Copy` trait. Assignment copies them and both variables stay valid.

| Copy | Not Copy (they move) |
|---|---|
| `i32`, `u8`, `f64` and every other integer and float | `String`, `Vec<T>`, `Box<T>` |
| `bool`, `char` | `HashMap<K, V>` and other collections |
| shared references `&T` | mutable references `&mut T` |
| tuples and arrays of Copy types, like `(i32, f64)` or `[u8; 4]` | any type with a `Drop` implementation |

```rust
fn main() {
    let a = 42;
    let b = a;              // copy
    println!("{a} {b}");    // both fine

    let point = (1.5, 2.5); // tuple of f64: Copy
    let other = point;
    println!("{point:?} {other:?}");
}
```

## Functions take and give ownership

Passing a value to a function works exactly like assignment. Returning a value moves it out to the caller.

```rust
fn main() {
    let s = String::from("ferris");
    let len = calculate_length(s);    // s moves into the function...
    // println!("{s}");               // ...so this would not compile

    let s = give_back(String::from("crab")); // ownership flows out again
    println!("{s} has length {len}");
}

fn calculate_length(text: String) -> usize {
    text.len()
} // text is dropped here

fn give_back(text: String) -> String {
    text // moved out to the caller, not dropped
}
```

Passing ownership back and forth gets tedious quickly. That is exactly the problem borrowing solves.

## Clone when you mean it

`.clone()` makes a deep copy: new heap memory, same contents. It is always explicit, so a reader can spot every expensive copy.

```rust
fn main() {
    let original = vec![1, 2, 3];
    let copy = original.clone();
    println!("{original:?} and {copy:?} are separate vectors");
}
```

:::help
When the compiler says *value used here after move*, ask what you actually want. Read only? Borrow with `&`. Change it? Borrow with `&mut`. Two independent copies? `.clone()`. Shared ownership? `Rc` or `Arc` (later lessons).
:::

## Drop runs automatically

You can watch drops happen by implementing the `Drop` trait. Values are dropped in reverse order of declaration.

```rust
struct Noisy(&'static str);

impl Drop for Noisy {
    fn drop(&mut self) {
        println!("dropping {}", self.0);
    }
}

fn main() {
    let _a = Noisy("a");
    let _b = Noisy("b");
    {
        let _c = Noisy("c");
        println!("inner scope ends");
    }
    let d = Noisy("d");
    drop(d); // drop early, explicitly
    println!("main ends");
}
```

This pattern is called RAII (resource acquisition is initialisation). Files, sockets, locks and database connections in Rust all close themselves when their owner goes out of scope. You will lean on it heavily in the networking lessons.

## What ownership prevents

| Bug in other languages | Why it cannot happen in safe Rust |
|---|---|
| Use after free | You cannot use a name after its value moved or dropped. |
| Double free | Only the single owner frees, exactly once. |
| Memory leak from a forgotten free | Drop runs automatically at the end of scope. |
| Data race | Ownership plus borrowing rules forbid shared mutation across threads. |

:::exercise Make it compile without cloning
The program below moves `name` into `greet`, then uses it again. Change `greet` so it **borrows** the string instead of taking ownership. You will only need to change two places.

```rust exercise fails
fn greet(name: String) {
    println!("Hello, {name}!");
}

fn main() {
    let name = String::from("Ferris");
    greet(name);
    println!("{name} was greeted");
}
```

```rust solution
fn greet(name: &str) {
    println!("Hello, {name}!");
}

fn main() {
    let name = String::from("Ferris");
    greet(&name); // lend it, keep ownership
    println!("{name} was greeted");
}
```
:::

:::quiz
? What happens to `a` after `let b = a;` when `a` is a `String`?
- It is copied, and both are usable
+ It is moved; using `a` afterwards is a compile error
- It becomes an empty string
- It is dropped immediately
> `String` is not `Copy`. The stack part is copied and the compiler marks `a` as moved, so there is still exactly one owner.

? Which of these types is `Copy`?
- `String`
- `Vec<u8>`
+ `(u32, char)`
- `Box<i32>`
> A tuple is `Copy` when every field is `Copy`. The other three own heap memory.

? When is the heap memory of a `String` freed?
- When the garbage collector runs
- When you call `free`
+ When its owner goes out of scope (or is passed to `drop`)
- When the program exits
> Rust inserts the drop call at the end of the owner's scope, at compile time.
:::

:::checklist
- I can state the three ownership rules from memory
- I can explain why `let b = a;` moves a `String` but copies an `i32`
- I can read and fix `error[E0382]: borrow of moved value`
- I know when to reach for `.clone()` and that it costs a heap allocation
- I can implement `Drop` and predict the order values are dropped
:::
