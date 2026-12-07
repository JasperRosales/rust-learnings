---
title: Performance and profiling
summary: Measure before you optimise. Release builds, benchmarking with criterion, profiling with flamegraphs, and the changes that usually matter in Rust - allocation, data layout, iterators, buffering and parallelism.
nodes: Performance and Profiling | Criterion.rs
---

Rust code is fast by default, but "fast by default" still leaves plenty of room. The process that works is always the same: **measure, find the hot spot, change one thing, measure again**.

## 0. Are you measuring a release build?

Debug builds (`cargo run`) skip optimisations and keep overflow checks; they can be 10 to 100 times slower. Always measure with `--release`.

```bash
$ cargo run --release
$ cargo build --release && hyperfine './target/release/tool input.txt'
```

## 1. Quick timing with Instant

For a rough comparison, `std::time::Instant` is enough. `std::hint::black_box` stops the optimiser from deleting work whose result is unused.

```rust
use std::hint::black_box;
use std::time::Instant;

fn time<T>(label: &str, f: impl Fn() -> T) {
    let start = Instant::now();
    for _ in 0..20 {
        black_box(f());
    }
    println!("{label:28} {:>8.2?}", start.elapsed() / 20);
}

fn main() {
    let n = 200_000;

    time("push without capacity", || {
        let mut v = Vec::new();
        for i in 0..n {
            v.push(i);
        }
        v
    });
    time("push with_capacity", || {
        let mut v = Vec::with_capacity(n);
        for i in 0..n {
            v.push(i);
        }
        v
    });
    time("collect from range", || (0..n).collect::<Vec<_>>());

    let words: Vec<String> = (0..20_000).map(|i| format!("word{i}")).collect();
    time("format! in a loop", || {
        let mut s = String::new();
        for w in &words {
            s = format!("{s}{w},"); // allocates a new String every time: O(n^2)
        }
        s.len()
    });
    time("push_str into one String", || {
        let mut s = String::with_capacity(words.len() * 10);
        for w in &words {
            s.push_str(w);
            s.push(',');
        }
        s.len()
    });
}
```

The Playground runs debug builds, so absolute numbers are slow, but the ratios tell the story. The quadratic `format!` loop is the kind of thing profiling finds in real code.

## 2. Benchmarks with Criterion

Single timings are noisy. **Criterion.rs** runs a function many times, warms up, applies statistics, and tells you whether a change is a real improvement or noise.

```toml file=Cargo.toml
[dev-dependencies]
criterion = "0.7"

[[bench]]
name = "framing"
harness = false
```

```rust norun nocheck
// benches/framing.rs
use criterion::{criterion_group, criterion_main, Criterion, Throughput};
use std::hint::black_box;

fn bench_decode(c: &mut Criterion) {
    let data = tinyframe::encode_many(&vec![b"hello".to_vec(); 1000]);
    let mut group = c.benchmark_group("decode");
    group.throughput(Throughput::Bytes(data.len() as u64));
    group.bench_function("1000 frames", |b| b.iter(|| tinyframe::decode_all(black_box(&data))));
    group.finish();
}

criterion_group!(benches, bench_decode);
criterion_main!(benches);
```

```bash
$ cargo bench
decode/1000 frames      time:   [11.284 µs 11.301 µs 11.320 µs]
                        thrpt:  [758.41 MiB/s 759.68 MiB/s 760.84 MiB/s]
                        change: [-31.2% -30.9% -30.6%] (p = 0.00 < 0.05)
                        Performance has improved.
```

`divan` is a lighter alternative with a similar purpose.

## 3. Profiling: where does the time go?

A **profiler** samples the running program to show which functions use the time. A **flamegraph** draws it: each box is a function, its width the share of time, stacked by caller.

```bash
$ cargo install flamegraph
$ cargo flamegraph --release -- input.txt   # writes flamegraph.svg
```

| Tool | Platform | Notes |
|---|---|---|
| `perf` + `cargo flamegraph` | Linux | The standard; needs `debug = true` in `[profile.release]` for good symbols |
| `samply` | Linux, macOS, Windows | Opens results in the Firefox Profiler UI |
| Instruments | macOS | Time profiler, allocations |
| `dhat-rs`, `heaptrack` | Any / Linux | Count allocations and find who makes them |
| `tokio-console` | Any | Async task stalls and busy tasks |
| `cargo bloat`, `cargo llvm-lines` | Any | What makes the binary and compile times big |

## 4. Changes that usually matter

**Allocate less.** Reuse buffers (`clear()` keeps the capacity), use `with_capacity`, pass `&str`/`&[T]` instead of owned values, and avoid `clone()` in loops.

**Buffer I/O.** Every unbuffered `write` on a socket or file is a system call. `BufWriter` and `BufReader` batch them, often a 10 to 50 times speed-up for many small writes.

```rust
use std::io::{BufWriter, Write};
use std::time::Instant;

struct CountingSink {
    syscalls: usize,
}

impl Write for CountingSink {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.syscalls += 1; // pretend each call is a system call
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn main() -> std::io::Result<()> {
    let start = Instant::now();
    let mut raw = CountingSink { syscalls: 0 };
    for i in 0..10_000 {
        writeln!(raw, "line {i}")?;
    }
    println!("unbuffered: {} write calls", raw.syscalls);

    let mut buffered = BufWriter::new(CountingSink { syscalls: 0 });
    for i in 0..10_000 {
        writeln!(buffered, "line {i}")?;
    }
    let inner = buffered.into_inner().map_err(|e| e.into_error())?;
    println!("buffered:   {} write calls ({:?} total)", inner.syscalls, start.elapsed());
    Ok(())
}
```

**Choose data layout for access patterns.** Contiguous `Vec`s beat linked structures because of CPU caches. A `HashMap` with the default SipHash is DoS-resistant but slower; for trusted keys `rustc-hash` (FxHashMap) or `ahash` can be several times faster.

**Iterators are free.** Iterator chains compile to the same loops as hand-written indexing, often with bounds checks removed. Prefer them.

**Parallelise data work** with `rayon`: change `.iter()` to `.par_iter()`.

```rust
use rayon::prelude::*;
use std::time::Instant;

fn is_prime(n: u64) -> bool {
    n >= 2 && (2..).take_while(|d| d * d <= n).all(|d| n % d != 0)
}

fn main() {
    let t = Instant::now();
    let seq = (0..300_000u64).filter(|&n| is_prime(n)).count();
    let t_seq = t.elapsed();

    let t = Instant::now();
    let par = (0..300_000u64).into_par_iter().filter(|&n| is_prime(n)).count();
    let t_par = t.elapsed();

    println!("sequential {seq} primes in {t_seq:.2?}");
    println!("rayon      {par} primes in {t_par:.2?} on {} threads", rayon::current_num_threads());
}
```

## 5. Compiler settings

```toml file=Cargo.toml
[profile.release]
lto = "fat"          # optimise across crates
codegen-units = 1    # better optimisation, slower build
panic = "abort"      # no unwinding tables
debug = "line-tables-only"   # keep enough symbols for profiling
```

`RUSTFLAGS="-C target-cpu=native"` lets the compiler use every instruction your CPU has (the binary may not run on older CPUs). Profile-guided optimisation (`cargo pgo`) can add another 10 to 20 percent for large programs.

:::warning
Do not reach for `unsafe` to remove bounds checks until a profile shows they matter. Usually iterators or one `assert!(i < v.len())` before a loop let the compiler remove them safely.
:::

:::exercise Speed up word counting
`count_words` is slow because it allocates a lowercase `String` for every word and clones keys. Rewrite it to reduce allocation (hint: `entry`, avoid the second lookup, and reuse one buffer for lowercasing). Check the result stays the same.

```rust exercise
use std::collections::HashMap;
use std::time::Instant;

fn count_words(text: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for word in text.split_whitespace() {
        let w = word.to_lowercase();
        if counts.contains_key(&w) {
            let c = counts.get(&w).unwrap() + 1;
            counts.insert(w.clone(), c);
        } else {
            counts.insert(w.clone(), 1);
        }
    }
    counts
}

fn main() {
    let text = "The quick brown fox jumps over the lazy dog THE END ".repeat(20_000);
    let t = Instant::now();
    let c = count_words(&text);
    println!("{} distinct, 'the' = {}, took {:?}", c.len(), c["the"], t.elapsed());
}
```

```rust solution
use std::collections::HashMap;
use std::time::Instant;

fn count_words(text: &str) -> HashMap<String, usize> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut buf = String::new();
    for word in text.split_whitespace() {
        buf.clear();
        buf.extend(word.chars().flat_map(char::to_lowercase));
        if let Some(c) = counts.get_mut(buf.as_str()) {
            *c += 1; // common case: no allocation at all
        } else {
            counts.insert(buf.clone(), 1); // allocate only for new words
        }
    }
    counts
}

fn main() {
    let text = "The quick brown fox jumps over the lazy dog THE END ".repeat(20_000);
    let t = Instant::now();
    let c = count_words(&text);
    println!("{} distinct, 'the' = {}, took {:?}", c.len(), c["the"], t.elapsed());
}
```
:::

:::quiz
? What should you check first when Rust code seems slow?
+ That you are running a `--release` build
- Whether to rewrite it with `unsafe`
- The CPU temperature
> Debug builds are unoptimised and can be dramatically slower.

? What does a flamegraph's box width represent?
- How deep the call stack is
+ The share of sampled time spent in that function (including its callees)
- The function's source code size
> Wide boxes near the top are where to look first.

? Why does `BufWriter` speed up many small writes?
+ It batches them into fewer system calls
- It compresses data
- It writes on another thread
> Each system call has a fixed overhead; batching amortises it.
:::

:::checklist
- I always measure release builds and change one thing at a time
- I can time code with `Instant` and `black_box`, and benchmark with Criterion
- I can produce and read a flamegraph
- I know the usual wins: fewer allocations, buffered I/O, cache-friendly data, iterators, rayon
- I know the release-profile settings that trade build time for speed
:::
