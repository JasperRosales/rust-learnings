---
title: Tuples and arrays
summary: Fixed-size compound types that live on the stack. Tuples mix types by position; arrays repeat one type. Slices let you borrow part of either kind of sequence.
nodes: Tuple | Array
---

## Tuples

A tuple groups a fixed number of values that can have different types. Access fields by position with `.0`, `.1`, or destructure them.

```rust
fn divide(a: i32, b: i32) -> (i32, i32) {
    (a / b, a % b)
}

fn main() {
    let http = (200, "OK", true);
    println!("{} {} keep-alive={}", http.0, http.1, http.2);

    let (quotient, remainder) = divide(17, 5);
    println!("17 / 5 = {quotient} r {remainder}");

    let nested = ((1, 2), ("x", 'y'));
    let ((a, _), (_, c)) = nested;
    println!("{a} {c}");

    let unit = (); // the empty tuple: the "no value" value
    println!("{unit:?}");
}
```

Tuples are great for small, local groupings like a function's two results. Once fields need names or the tuple travels far, make a struct.

## Arrays

An array `[T; N]` holds exactly `N` values of type `T`, contiguously, usually on the stack. The length is part of the type: `[u8; 4]` and `[u8; 5]` are different types.

```rust
fn main() {
    let weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri"];
    let mut buffer = [0u8; 8]; // eight zeros
    buffer[0] = 0xCA;
    buffer[1] = 0xFE;

    println!("{} days, first {}, last {}", weekdays.len(), weekdays[0], weekdays[weekdays.len() - 1]);
    println!("{buffer:02x?}");

    let matrix = [[1, 2, 3], [4, 5, 6]]; // [[i32; 3]; 2]
    for row in &matrix {
        println!("{row:?} sum={}", row.iter().sum::<i32>());
    }

    // Arrays of Copy types are Copy, and compare element by element.
    let a = [1, 2, 3];
    let b = a;
    println!("equal: {}", a == b);
}
```

## Bounds checking

Indexing is checked at run time. An out-of-bounds index panics instead of reading random memory, which is a whole class of security bugs gone. Use `.get()` to get an `Option` instead.

```rust panics
fn main() {
    let ports = [80, 443, 8080];
    println!("{:?}", ports.get(5)); // None, no panic
    let i = ports.len() + 2;
    println!("{}", ports[i]);       // panics: index out of bounds
}
```

## Slices: borrowing part of a sequence

A slice `&[T]` is a view into a contiguous run of elements. It is a **fat pointer**: an address plus a length. Functions that take `&[T]` work with arrays, vectors and parts of either.

```rust
fn average(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.iter().sum::<f64>() / values.len() as f64
}

fn main() {
    let samples = [3.0, 9.0, 4.0, 8.0, 6.0];
    println!("all:      {}", average(&samples));
    println!("first 3:  {}", average(&samples[..3]));
    println!("middle:   {}", average(&samples[1..4]));
    println!("from 2:   {}", average(&samples[2..]));

    let v = vec![10.0, 20.0];
    println!("vec too:  {}", average(&v));

    let (left, right) = samples.split_at(2);
    println!("{left:?} | {right:?}");
    for pair in samples.windows(2) {
        print!("{} ", pair[1] - pair[0]);
    }
    println!();
}
```

## Useful array and slice methods

| Method | Does |
|---|---|
| `len()`, `is_empty()` | Size |
| `first()`, `last()`, `get(i)` | Safe access returning `Option` |
| `contains(&x)` | Linear search |
| `iter()`, `iter_mut()` | Iterate by reference |
| `sort()`, `sort_by_key(f)`, `reverse()` | In-place reordering (needs `mut`) |
| `binary_search(&x)` | Search a sorted slice |
| `chunks(n)`, `windows(n)` | Fixed-size sub-slices |
| `split_at(i)` | Two slices at an index |
| `to_vec()` | Copy into a new `Vec` |
| `fill(x)` | Overwrite every element |

:::exercise Rotate a buffer
Write `rotate_left_by(buf: &mut [u8], n: usize)` without using the built-in `rotate_left`: shift every element `n` places to the left, wrapping around. Then compare with `buf.rotate_left(n)`.

```rust exercise
fn rotate_left_by(buf: &mut [u8], n: usize) {
    // your code
}

fn main() {
    let mut a = [1, 2, 3, 4, 5, 6];
    rotate_left_by(&mut a, 2);
    println!("{a:?}"); // expect [3, 4, 5, 6, 1, 2]
}
```

```rust solution
fn rotate_left_by(buf: &mut [u8], n: usize) {
    if buf.is_empty() {
        return;
    }
    let n = n % buf.len();
    let copy = buf.to_vec();
    for i in 0..buf.len() {
        buf[i] = copy[(i + n) % copy.len()];
    }
}

fn main() {
    let mut a = [1, 2, 3, 4, 5, 6];
    rotate_left_by(&mut a, 2);
    println!("{a:?}");
    let mut b = [1, 2, 3, 4, 5, 6];
    b.rotate_left(2);
    println!("built-in agrees: {}", a == b);
}
```
:::

:::quiz
? Are `[i32; 3]` and `[i32; 4]` the same type?
- Yes, both are arrays of i32
+ No, the length is part of the type
> Arrays carry their length in the type. Use slices (`&[i32]`) to accept any length.

? What does `arr[10]` do when `arr` has 3 elements?
- Reads garbage memory
- Returns `None`
+ Panics at run time
- Returns 0
> Indexing is bounds-checked. `arr.get(10)` returns `None` instead.

? What is inside a `&[T]` slice reference?
- Just a pointer
+ A pointer and a length
- A pointer, length and capacity
> Slices are fat pointers. Vec adds capacity because it owns and can grow its buffer.
:::

:::checklist
- I can create, index and destructure tuples
- I can create arrays with literals and `[value; n]`, and know the length is part of the type
- I can use `.get()` to avoid out-of-bounds panics
- I can take slices with ranges and write functions that accept `&[T]`
- I can use `windows`, `chunks`, `split_at` and `sort` on slices
:::
