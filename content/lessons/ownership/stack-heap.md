---
title: "Deep dive: stack versus heap"
summary: Where values actually live, why the stack is fast and the heap is flexible, what a function call does to memory, and how to see sizes and layouts for yourself.
nodes: "Deep Dive: Stack vs Heap"
---

Ownership rules make much more sense once you can picture memory. A running program has two main places to put data: the **stack** and the **heap**.

## The stack

Each function call pushes a **stack frame** holding its parameters and local variables. When the function returns, the frame is popped, all at once. Allocation is just moving a pointer, which is about as fast as anything gets.

The catch: everything on the stack must have a **size known at compile time**, and it only lives as long as its frame.

## The heap

The heap is a large pool managed by an **allocator**. You ask for N bytes, it finds space and returns a pointer. Heap data can be any size, can grow, and can outlive the function that created it. It costs more: the allocator has bookkeeping to do, and reading data through a pointer may miss the CPU cache.

| | Stack | Heap |
|---|---|---|
| Allocation | Move the stack pointer | Allocator call (`malloc`) |
| Size | Fixed, known at compile time | Any, can change at run time |
| Lifetime | Until the function returns | Until its owner drops it |
| Access | Very fast, cache-friendly | Through a pointer |
| Typical Rust types | `i32`, `f64`, `bool`, `char`, arrays, tuples and structs of those, references | Contents of `String`, `Vec`, `Box`, `HashMap`, `Rc`, `Arc` |

## Watch a program run

Step through this program. Each call pushes a frame; `Box` and `Vec` put their contents on the heap and keep a pointer on the stack; borrowing passes an address; returning pops the frame; drops free the heap.

::viz[stack-heap]

## Every type has a size

`String` is not "text on the heap". It is a 24-byte struct on the stack (pointer, capacity, length) that points to text on the heap. You can ask the compiler for any type's size:

```rust
use std::mem::size_of;

#[allow(dead_code)]
struct Packet {
    kind: u8,
    len: u32,
    flags: u16,
}

fn main() {
    println!("u8            {}", size_of::<u8>());
    println!("char          {}", size_of::<char>());
    println!("&str          {}", size_of::<&str>());
    println!("String        {}", size_of::<String>());
    println!("Vec<u64>      {}", size_of::<Vec<u64>>());
    println!("Box<[u8; 1000]> {}", size_of::<Box<[u8; 1000]>>());
    println!("Option<Box<u8>> {}", size_of::<Option<Box<u8>>>());
    println!("Packet        {} (fields add up to 7)", size_of::<Packet>());
}
```

The extra byte in `Packet` is **padding**: the compiler aligns each field to its natural boundary. Explore layouts here:

::viz[memory-layout]

## Unsized types and why they hide behind pointers

Some types have no compile-time size: `str` (text of any length), `[T]` (a slice of any length) and `dyn Trait` (any type implementing a trait). You can only hold them behind a pointer that records the missing information: `&str`, `&[T]`, `Box<dyn Trait>`. Those are **fat pointers**, two words wide.

```rust
fn main() {
    let words: [&str; 3] = ["stack", "heap", "static"];
    let boxed: Box<str> = "owned text".into(); // a heap str with no capacity field
    let slice: &[&str] = &words[1..];
    println!("{} {:?} {}", boxed, slice, std::mem::size_of_val(&boxed));
}
```

## Moving puts the stack part somewhere new

When you move a `String`, the 24-byte stack part is copied to the new owner (a `memcpy`), while the heap bytes stay exactly where they were. That is why moves are cheap regardless of string length, and why the old owner must be invalidated.

```rust
fn main() {
    let a = String::from("a long string that lives on the heap");
    let heap_ptr = a.as_ptr();
    let b = a; // move
    println!("same heap buffer after move: {}", heap_ptr == b.as_ptr());

    let c = b.clone(); // clone: new heap buffer
    println!("same heap buffer after clone: {}", c.as_ptr() == b.as_ptr());
}
```

## Large values and the stack

Stacks are small (8 MB for the main thread on Linux, 2 MB for spawned threads by default). A huge array as a local variable can overflow it. Put big buffers on the heap with `vec!` or `Box`:

```rust
fn main() {
    let big = vec![0u8; 50 * 1024 * 1024]; // 50 MB on the heap: fine
    println!("allocated {} MB", big.len() / (1024 * 1024));
    // let huge = [0u8; 50 * 1024 * 1024]; // a local array this size would overflow the stack
}
```

:::help
Rule of thumb: let the types decide. Use plain values and arrays for small fixed data; use `Vec`, `String` and `Box` when the size is dynamic or large, or the value must outlive the current function.
:::

:::exercise Predict the sizes
Before running, write down what each line prints on a 64-bit machine. Then run it and compare. Which ones surprised you?

```rust exercise
use std::mem::size_of;

fn main() {
    println!("{}", size_of::<(u8, u16, u8)>());
    println!("{}", size_of::<[u16; 5]>());
    println!("{}", size_of::<Option<u32>>());
    println!("{}", size_of::<Option<&u32>>());
    println!("{}", size_of::<Box<Vec<u8>>>());
    println!("{}", size_of::<&[u8]>());
    println!("{}", size_of::<()>());
}
```

```rust solution
use std::mem::size_of;

fn main() {
    println!("{}", size_of::<(u8, u16, u8)>());   // 4: reordered to u16, u8, u8
    println!("{}", size_of::<[u16; 5]>());        // 10: no padding inside arrays
    println!("{}", size_of::<Option<u32>>());     // 8: separate tag plus padding
    println!("{}", size_of::<Option<&u32>>());    // 8: references are never null (niche)
    println!("{}", size_of::<Box<Vec<u8>>>());    // 8: one pointer to a heap Vec
    println!("{}", size_of::<&[u8]>());           // 16: pointer + length
    println!("{}", size_of::<()>());              // 0: zero-sized type
}
```
:::

:::quiz
? Where are a `String`'s bytes stored?
- On the stack, inline
+ On the heap; the stack holds a pointer, length and capacity
- In the binary's read-only data
> Literals (`&'static str`) live in the binary; `String` contents are heap-allocated.

? Why can't a plain `str` be a local variable?
- It is always on the heap
+ Its size is not known at compile time, so it must sit behind a pointer such as `&str` or `Box<str>`
- `str` is deprecated
> Unsized types (`str`, `[T]`, `dyn Trait`) are used through fat pointers.

? What happens to a function's local variables when it returns?
+ Its stack frame is popped; owned heap data is dropped unless it was moved out
- They stay until the garbage collector runs
- They leak
> Frames are freed in one step, and Drop runs for owners going out of scope.
:::

:::checklist
- I can explain what lives on the stack and what lives on the heap, with examples
- I can describe what a function call and return do to the stack
- I can use `size_of` and explain padding and the niche optimisation
- I know why unsized types like `str` need fat pointers
- I know why a move is cheap and why huge arrays belong on the heap
:::
