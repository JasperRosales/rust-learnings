---
title: Functions and method syntax
summary: Parameters always have types, the last expression is the return value, methods take self in three flavours, and closures capture their surroundings.
nodes: Functions and Method Syntax
---

## Defining functions

Functions are declared with `fn`. Parameter types are **always** written out (they are the function's contract), and the return type follows `->`. A function without `->` returns `()`, the unit type.

```rust
fn area(width: f64, height: f64) -> f64 {
    width * height // last expression, no semicolon: the return value
}

fn print_area(width: f64, height: f64) {
    println!("{width} x {height} = {}", area(width, height));
}

fn main() {
    print_area(3.0, 4.5);
}
```

Functions can be declared in any order; `main` can call a function defined below it.

## Statements versus expressions

- A **statement** does something and produces no value: `let x = 5;`, or any expression followed by `;`.
- An **expression** evaluates to a value: `5`, `x + 1`, `if`, `match`, a block, a function call.

Adding a semicolon to the last line turns the return value into a statement, and the compiler will tell you the function now returns `()`:

```rust fails
fn double(n: i32) -> i32 {
    n * 2;
}

fn main() {
    println!("{}", double(4));
}
```

## Early return

`return` exits immediately. Use it for guard clauses; use the tail expression for the normal result.

```rust
fn grade(score: u32) -> char {
    if score > 100 {
        return '?';
    }
    match score {
        90..=100 => 'A',
        80..=89 => 'B',
        70..=79 => 'C',
        _ => 'F',
    }
}

fn main() {
    for s in [95, 83, 40, 120] {
        println!("{s} -> {}", grade(s));
    }
}
```

## Returning several values

Return a tuple and destructure it at the call site.

```rust
fn min_max(values: &[i32]) -> (i32, i32) {
    let mut lo = values[0];
    let mut hi = values[0];
    for &v in values {
        lo = lo.min(v);
        hi = hi.max(v);
    }
    (lo, hi)
}

fn main() {
    let (lo, hi) = min_max(&[4, -2, 17, 9]);
    println!("range {lo}..={hi}");
}
```

## Methods: functions attached to a type

Methods live in an `impl` block and take `self` as the first parameter. The three forms decide what the method can do with the value:

| Receiver | Meaning | Caller keeps the value? |
|---|---|---|
| `&self` | Borrow to read | Yes |
| `&mut self` | Borrow to modify | Yes |
| `self` | Take ownership (consume) | No, it moved into the method |

Functions in an `impl` without `self` are **associated functions**, called with `Type::name()`. `new` is the conventional constructor name.

```rust
struct Counter {
    count: u32,
    step: u32,
}

impl Counter {
    fn new(step: u32) -> Self {      // associated function
        Counter { count: 0, step }
    }
    fn value(&self) -> u32 {         // read
        self.count
    }
    fn tick(&mut self) {             // modify
        self.count += self.step;
    }
    fn finish(self) -> String {      // consume
        format!("finished at {}", self.count)
    }
}

fn main() {
    let mut c = Counter::new(5);
    c.tick();
    c.tick();
    println!("value = {}", c.value());
    let summary = c.finish();         // c is moved here
    println!("{summary}");
}
```

Rust automatically borrows the receiver for you: `c.tick()` is really `Counter::tick(&mut c)`. This is called **auto-referencing**.

## Closures

A closure is an anonymous function that can **capture** variables from where it is defined. Parameter types are usually inferred.

```rust
fn main() {
    let threshold = 10;
    let is_big = |n: &i32| *n > threshold;    // captures threshold by reference

    let numbers = vec![3, 14, 7, 21, 10];
    let big: Vec<i32> = numbers.iter().copied().filter(|n| is_big(n)).collect();
    println!("{big:?}");

    let mut total = 0;
    let mut add = |n: i32| total += n;        // captures total mutably
    add(5);
    add(7);
    println!("total = {total}");

    let name = String::from("Ferris");
    let greet = move || println!("hi {name}"); // move: takes ownership of name
    greet();
}
```

Closures implement one or more of the traits `Fn` (only reads captures), `FnMut` (mutates captures) and `FnOnce` (consumes captures, callable once). Functions that accept closures say which one they need:

```rust
fn apply_twice<F: Fn(i32) -> i32>(f: F, x: i32) -> i32 {
    f(f(x))
}

fn make_adder(n: i32) -> impl Fn(i32) -> i32 {
    move |x| x + n
}

fn main() {
    let add5 = make_adder(5);
    println!("{}", apply_twice(&add5, 1));       // 11
    println!("{}", apply_twice(|x| x * 3, 2));   // 18
}
```

:::exercise Bank account
Finish the `Account` type: `deposit` adds to the balance, `withdraw` returns `false` and changes nothing when funds are short, and `close` consumes the account and returns the final balance.

```rust exercise
struct Account {
    owner: String,
    balance: u64,
}

impl Account {
    fn open(owner: &str) -> Self {
        Account { owner: owner.to_string(), balance: 0 }
    }
    // fn deposit(...)
    // fn withdraw(...) -> bool
    // fn close(...) -> u64
}

fn main() {
    let mut acc = Account::open("Ferris");
    // acc.deposit(100);
    // println!("withdraw 30: {}", acc.withdraw(30));
    // println!("withdraw 500: {}", acc.withdraw(500));
    // println!("{} closes with {}", acc.owner.clone(), acc.close());
    println!("{} has {}", acc.owner, acc.balance);
}
```

```rust solution
struct Account {
    owner: String,
    balance: u64,
}

impl Account {
    fn open(owner: &str) -> Self {
        Account { owner: owner.to_string(), balance: 0 }
    }
    fn deposit(&mut self, amount: u64) {
        self.balance += amount;
    }
    fn withdraw(&mut self, amount: u64) -> bool {
        if amount > self.balance {
            return false;
        }
        self.balance -= amount;
        true
    }
    fn close(self) -> u64 {
        self.balance
    }
}

fn main() {
    let mut acc = Account::open("Ferris");
    acc.deposit(100);
    println!("withdraw 30: {}", acc.withdraw(30));
    println!("withdraw 500: {}", acc.withdraw(500));
    let owner = acc.owner.clone();
    println!("{owner} closes with {}", acc.close());
}
```
:::

:::quiz
? What does a function with no `->` return?
- Nothing at all
+ `()`, the unit type
- `None`
- The last expression
> Without a return type, the function returns `()`. A tail expression of another type would be a type error.

? Which receiver lets a method change the value but leaves it usable afterwards?
- `self`
- `&self`
+ `&mut self`
> `&mut self` is a mutable borrow. `self` consumes the value; `&self` can only read.

? What does `move` before a closure do?
- Makes the closure run on another thread
+ Moves captured variables into the closure instead of borrowing them
- Makes the closure callable only once
> `move` changes how captures are taken. It is required when the closure must outlive the current scope, for example in `thread::spawn`.
:::

:::checklist
- I can write functions with typed parameters and a return type
- I can explain why a trailing semicolon changes what a function returns
- I can write an `impl` block with `&self`, `&mut self`, `self` and associated functions
- I can write closures, capture variables, and use `move`
- I can accept a closure as a parameter with `Fn`, `FnMut` or `FnOnce` bounds
:::
