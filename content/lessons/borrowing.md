---
title: Borrowing, references and slices
summary: Use a value without taking ownership. Shared references let many readers in; a mutable reference allows exactly one writer. Slices borrow part of a collection.
nodes: Borrowing, References and Slices
---

Passing ownership in and out of every function would be exhausting. A **reference** lets code use a value that someone else owns. Creating a reference is called **borrowing**: you get to use the thing, and you must give it back (stop using the reference) before the owner can do certain things with it.

## Shared references: &T

```rust
fn length(s: &String) -> usize {  // borrows, does not own
    s.len()
} // s goes out of scope, but it owns nothing, so nothing is dropped

fn main() {
    let text = String::from("borrow me");
    let n = length(&text);           // &text creates a reference
    println!("{text} has {n} bytes"); // text is still ours
}
```

A `&T` lets you read but not modify. You can have **as many shared references as you like** at the same time.

## Mutable references: &mut T

```rust
fn add_suffix(s: &mut String) {
    s.push_str(".rs");
}

fn main() {
    let mut file = String::from("main");
    add_suffix(&mut file);       // the binding must be mut to lend it mutably
    println!("{file}");
}
```

## The borrowing rules

At any moment, for a given value, you can have **either**:

- any number of shared references (`&T`), **or**
- exactly one mutable reference (`&mut T`),

and every reference must be valid: it can never outlive the value it points to.

This is "many readers or one writer", enforced at compile time. It rules out data races and iterator invalidation. Pick a program below and see where borrows live; bars that overlap illegally turn red.

::viz[borrow-timeline]

:::note
A borrow lasts until the reference's **last use**, not until the end of the block. This is called non-lexical lifetimes (NLL), and it is why the first program in the diagram compiles.
:::

## Seeing the errors for yourself

Two mutable borrows at once:

```rust fails
fn main() {
    let mut score = 10;
    let a = &mut score;
    let b = &mut score;
    *a += 1;
    *b += 1;
    println!("{score}");
}
```

A shared borrow still alive when a mutable one starts:

```rust fails
fn main() {
    let mut names = vec![String::from("ada")];
    let first = &names[0];
    names.push(String::from("grace"));
    println!("{first}");
}
```

A reference that outlives its value (a "dangling reference"):

```rust fails
fn dangle() -> &String {
    let s = String::from("temporary");
    &s
}

fn main() {
    let r = dangle();
    println!("{r}");
}
```

The fix for `dangle` is to return the `String` itself, moving ownership to the caller.

## Dereferencing

`*r` follows a reference to the value. Method calls and comparisons usually dereference for you (auto-deref), so you mostly need `*` when assigning through a `&mut` or doing arithmetic.

```rust
fn main() {
    let mut x: i32 = 5;
    {
        let r = &mut x;
        *r += 10;              // write through the reference
    }
    let r = &x;
    println!("{} {}", *r + 1, r.pow(2)); // r.pow auto-derefs
}
```

## Slices: borrowing part of a collection

A slice references a contiguous range inside an array, `Vec` or `String`, without copying. `&str` is a string slice; `&[T]` is a slice of anything else.

```rust
fn first_word(s: &str) -> &str {
    match s.find(' ') {
        Some(i) => &s[..i],
        None => s,
    }
}

fn main() {
    let sentence = String::from("borrow checker says hi");
    let word = first_word(&sentence);  // borrows from sentence
    println!("first word: {word}");

    let packet = [0x45u8, 0x00, 0x00, 0x54, 0xab, 0xcd];
    let header: &[u8] = &packet[..4];
    let rest = &packet[4..];
    println!("header {header:02x?} rest {rest:02x?}");
}
```

Because `word` borrows from `sentence`, trying to `sentence.clear()` while `word` is still in use is a compile error: the slice would point at freed text. Uncomment one line to see it:

```rust fails
fn first_word(s: &str) -> &str {
    s.split(' ').next().unwrap_or("")
}

fn main() {
    let mut sentence = String::from("hello world");
    let word = first_word(&sentence);
    sentence.clear(); // needs &mut while `word` still borrows
    println!("{word}");
}
```

## Mutable slices and splitting borrows

You can borrow different parts of the same collection mutably at once, as long as the compiler can see they do not overlap. `split_at_mut` gives you two non-overlapping `&mut` slices.

```rust
fn main() {
    let mut buf = [1, 2, 3, 4, 5, 6];
    let (left, right) = buf.split_at_mut(3);
    left[0] = 100;
    right[0] = 400;
    println!("{buf:?}");

    // Borrowing different struct fields mutably at once is fine too.
    struct Pair {
        a: Vec<i32>,
        b: Vec<i32>,
    }
    let mut p = Pair { a: vec![1], b: vec![2] };
    let (ra, rb) = (&mut p.a, &mut p.b);
    ra.push(10);
    rb.push(20);
    println!("{:?} {:?}", p.a, p.b);
}
```

## Choosing a parameter type

| You want to | Parameter |
|---|---|
| Read a value | `&T` (and prefer `&str` over `&String`, `&[T]` over `&Vec<T>`) |
| Change the caller's value | `&mut T` |
| Keep the value (store it, send it to another thread) | `T`, taking ownership |
| Read cheap `Copy` values | `T` (an `i32` is cheaper to copy than to reference) |

:::exercise Fix the borrows
This function should append a greeting to every name and return how many names were long (more than 4 bytes). It does not compile. Fix the parameter types and the call, without cloning.

```rust exercise fails
fn process(names: Vec<String>) -> usize {
    let mut long = 0;
    for name in names {
        if name.len() > 4 {
            long += 1;
        }
        name.push_str("!");
    }
    long
}

fn main() {
    let mut names = vec![String::from("Ada"), String::from("Grace"), String::from("Linus")];
    let long = process(names);
    println!("{long} long names: {names:?}");
}
```

```rust solution
fn process(names: &mut Vec<String>) -> usize {
    let mut long = 0;
    for name in names.iter_mut() {
        if name.len() > 4 {
            long += 1;
        }
        name.push_str("!");
    }
    long
}

fn main() {
    let mut names = vec![String::from("Ada"), String::from("Grace"), String::from("Linus")];
    let long = process(&mut names);
    println!("{long} long names: {names:?}");
}
```
:::

:::quiz
? Which combination of borrows is allowed at the same time?
+ Three `&T` references
- One `&T` and one `&mut T`
- Two `&mut T` references
> Many readers or exactly one writer.

? When does a borrow end?
- At the end of the enclosing block
+ After the reference's last use
- When the owner is dropped
> Non-lexical lifetimes end a borrow at its last use, which lets far more correct code compile.

? Why does returning `&s` for a local `String s` fail?
- References cannot be returned
+ `s` is dropped when the function returns, so the reference would dangle
- The function needs `mut`
> Return the owned `String` instead, or borrow from a parameter.

? What type is `&my_string[0..3]`?
- `String`
+ `&str`
- `&String`
- `[u8; 3]`
> Slicing a String gives a string slice.
:::

:::checklist
- I can state the borrowing rules: many `&T` or one `&mut T`, and no dangling references
- I can read E0499, E0502 and E0106/E0597 and fix them
- I know a borrow ends at its last use (NLL)
- I can write functions that take `&str` and `&[T]` slices
- I can choose between `T`, `&T` and `&mut T` for a parameter
:::
