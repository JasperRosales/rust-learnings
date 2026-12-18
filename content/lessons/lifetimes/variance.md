---
title: Covariant and contravariant lifetimes
summary: Variance decides when a type with a longer lifetime may stand in for one with a shorter lifetime. Why &'static str fits where &'a str is expected, why &mut T is stricter, and where it bites.
nodes: Covariant & Contravariant Lifetimes
---

This is the most theoretical lesson in the course. You can write a lot of Rust without it, but it explains a family of confusing borrow errors, especially around `&mut` and generic containers.

## Subtyping between lifetimes

If `'long` outlives `'short` (written `'long: 'short`), then a `&'long T` is usable anywhere a `&'short T` is expected: a reference that is valid for longer is certainly valid for less time. In type-theory terms, `&'long T` is a **subtype** of `&'short T`.

```rust
fn print_both<'a>(x: &'a str, y: &'a str) {
    println!("{x} {y}");
}

fn main() {
    let forever: &'static str = "literal";
    let local = String::from("local");
    print_both(forever, &local); // 'static shrinks to the shorter 'a: fine
}
```

**Variance** describes how that subtyping passes through other types. If `F<'long>` can stand in for `F<'short>`, `F` is covariant in that lifetime.

| Variance | Meaning | Examples |
|---|---|---|
| **Covariant** | Longer can stand in for shorter | `&'a T`, `Box<T>`, `Vec<T>`, `Option<T>`, `fn() -> T` |
| **Invariant** | Must match exactly | `&'a mut T` (in `T`), `Cell<T>`, `RefCell<T>`, `*mut T` |
| **Contravariant** | Shorter can stand in for longer (reversed) | `fn(T)`: the argument position of function pointers |

## Why &mut T must be invariant

If `&mut T` were covariant in `T`, you could write a short-lived reference into a place that promises a long-lived one:

```rust fails
fn overwrite<'a>(slot: &mut &'a str, value: &'a str) {
    *slot = value;
}

fn main() {
    let mut keep: &'static str = "static text";
    {
        let temp = String::from("temporary");
        overwrite(&mut keep, &temp); // would store a short-lived &str in a &'static slot
    }
    println!("{keep}"); // would read freed memory
}
```

The compiler refuses: through `&mut &'static str`, the inner lifetime is invariant, so `'a` must be exactly `'static`, and `&temp` is not. Reading the error message, you will see it says `temp` "does not live long enough" because it would need to be borrowed for `'static`.

Shared references are safe to be covariant because nobody can write through them.

## Contravariance: function arguments

A function that accepts **any** `&str`, however short-lived, can be used where a function accepting only `&'static str` is expected. It is more general. That reversal is contravariance.

```rust
fn takes_any(s: &str) -> usize {
    s.len()
}

fn apply(f: fn(&'static str) -> usize) -> usize {
    f("only static strings are passed here")
}

fn main() {
    // takes_any works for every lifetime, so it fits fn(&'static str) -> usize.
    println!("{}", apply(takes_any));
}
```

In practice you meet contravariance through higher-ranked bounds like `for<'a> Fn(&'a str)`, which the compiler writes for you when you say `Fn(&str)`.

## Where variance bites in real code

**Interior mutability containers are invariant.** A `Cell<&'static str>` cannot be passed where a `Cell<&'a str>` is expected:

```rust fails
use std::cell::Cell;

fn set_short<'a>(c: &Cell<&'a str>, s: &'a str) {
    c.set(s);
}

fn main() {
    let cell: Cell<&'static str> = Cell::new("static");
    let local = String::from("local");
    set_short(&cell, &local); // invariance: 'a must be 'static, local is not
    println!("{}", cell.get());
}
```

**Your own structs inherit variance from their fields.** A struct holding `&'a T` is covariant in `'a`; holding `&'a mut T` or `Cell<&'a T>` makes it invariant. `PhantomData` lets you pick: `PhantomData<&'a ()>` for covariance, `PhantomData<fn(&'a ()) -> &'a ()>` or `PhantomData<Cell<&'a ()>>` for invariance.

```rust
use std::marker::PhantomData;

// Covariant in 'a: a Parser<'static> can be used as a Parser<'short>.
struct Parser<'a> {
    input: &'a str,
    pos: usize,
}

// Invariant in 'id: used for "branded" indices that cannot be mixed between containers.
#[allow(dead_code)]
struct Brand<'id>(PhantomData<fn(&'id ()) -> &'id ()>);

fn shorten<'short>(p: Parser<'static>) -> Parser<'short> {
    p // allowed thanks to covariance
}

fn main() {
    let p = Parser { input: "GET / HTTP/1.1", pos: 0 };
    let q = shorten(p);
    println!("{} at {}", q.input, q.pos);
}
```

## A practical checklist for confusing borrow errors

1. Is a `&mut` involved, around a type that itself contains a lifetime (`&mut Vec<&'a str>`, `&mut &'a T`)? Invariance is likely forcing two lifetimes to be equal.
2. Is there a `Cell`, `RefCell` or `Mutex` around a reference? Same story.
3. Can you store owned data (`String`, `Arc<str>`) instead of references? That makes the lifetime disappear.
4. Can you shorten the borrow, or split the function so the long-lived and short-lived data never meet in one `&mut`?

:::quiz
? Why can `&'static str` be passed where `&'a str` is expected?
+ `&'a T` is covariant: a longer-lived reference can stand in for a shorter one
- `'static` converts automatically to any type
- Literals are copied
> Covariance lets lifetimes shrink safely through shared references.

? Why is `&mut T` invariant in `T`?
- For performance
+ Otherwise you could write a shorter-lived value into a slot that promises a longer lifetime
- Because mutable references are unique
> Invariance stops writes from smuggling short lifetimes into long-lived places.

? Which position of a function pointer is contravariant?
+ The argument types
- The return type
- Neither
> A function accepting more general inputs can replace one accepting more specific inputs.
:::

:::checklist
- I can explain lifetime subtyping: `'long: 'short`
- I can define covariance, invariance and contravariance with an example of each
- I can explain why `&mut T` and `Cell<T>` are invariant
- I can use `PhantomData` to choose a struct's variance
- I have a strategy for borrow errors caused by invariance
:::
