---
title: BTreeMap and BTreeSet
summary: Ordered maps and sets. Keys stay sorted, iteration is deterministic, and you can ask for ranges, the first or last key, or the nearest neighbour.
nodes: BTreeMap | BTreeSet
---

`BTreeMap` and `BTreeSet` have nearly the same API as their hash-based cousins, but they keep keys **sorted**. Operations are O(log n) instead of O(1) average, and in exchange you get ordering for free.

## When to choose a B-tree

- You need to iterate in key order (reports, deterministic output, tests that compare printed maps).
- You need **range queries**: "all events between 10:00 and 10:05", "every key starting with `user:`".
- You need the smallest or largest key, or the nearest key to some value.
- Your key type implements `Ord` but not `Hash`.

## BTreeMap basics

```rust
use std::collections::BTreeMap;

fn main() {
    let mut scores = BTreeMap::new();
    scores.insert("zoe", 71);
    scores.insert("adam", 92);
    scores.insert("mia", 85);
    *scores.entry("adam").or_insert(0) += 1; // same entry API as HashMap

    for (name, score) in &scores {
        println!("{name}: {score}"); // always alphabetical
    }
    println!("first: {:?}", scores.first_key_value());
    println!("last:  {:?}", scores.last_key_value());
}
```

## Range queries

```rust
use std::collections::BTreeMap;

fn main() {
    // A time series: milliseconds -> event
    let mut events = BTreeMap::new();
    events.insert(1_000, "connect");
    events.insert(1_250, "handshake done");
    events.insert(4_900, "request");
    events.insert(5_100, "response");
    events.insert(9_000, "disconnect");

    println!("between 1s and 5s:");
    for (t, e) in events.range(1_000..5_000) {
        println!("  {t:>5} ms  {e}");
    }

    // The latest event at or before 5_050 ms:
    let before = events.range(..=5_050).next_back();
    println!("last event before 5050 ms: {before:?}");

    // Prefix search on string keys.
    let mut keys = BTreeMap::new();
    for k in ["user:1", "user:2", "post:9", "user:10", "session:a"] {
        keys.insert(k.to_string(), ());
    }
    let users: Vec<_> = keys.range("user:".to_string().."user;".to_string()).map(|(k, _)| k).collect();
    println!("{users:?}");
}
```

The `"user;"` upper bound works because `;` is the character right after `:` in ASCII. Note also that `user:10` sorts before `user:2`: strings compare byte by byte, not numerically.

## BTreeSet

```rust
use std::collections::BTreeSet;

fn main() {
    let free_ports: BTreeSet<u16> = [8080, 3000, 5432, 8000, 9000].into_iter().collect();
    println!("sorted: {free_ports:?}");
    println!("lowest free port: {:?}", free_ports.first());
    println!("first free port >= 8001: {:?}", free_ports.range(8001..).next());

    let a: BTreeSet<char> = "socket".chars().collect();
    let b: BTreeSet<char> = "stream".chars().collect();
    println!("common letters: {:?}", a.intersection(&b).collect::<String>());
}
```

## Custom ordering

A B-tree orders keys by their `Ord` implementation. Derive it (fields compare in declaration order), or wrap keys in `Reverse` for descending order.

```rust
use std::cmp::Reverse;
use std::collections::BTreeMap;

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Version(u32, u32, u32);

fn main() {
    let mut releases = BTreeMap::new();
    releases.insert(Version(1, 9, 0), "stable");
    releases.insert(Version(1, 10, 2), "latest");
    releases.insert(Version(0, 8, 5), "legacy");
    println!("newest: {:?}", releases.last_key_value());

    let mut leaderboard = BTreeMap::new();
    for (name, pts) in [("ana", 40), ("bo", 75), ("cy", 60)] {
        leaderboard.insert(Reverse(pts), name);
    }
    for (Reverse(pts), name) in &leaderboard {
        println!("{name} {pts}");
    }
}
```

## Why a B-tree and not a binary tree?

Each node of a B-tree holds several keys (up to 11 in the standard library) in a small sorted array. Fewer, fatter nodes mean fewer pointer jumps and better use of CPU caches than a binary search tree with one key per node.

| | `HashMap` | `BTreeMap` |
|---|---|---|
| Lookup / insert | O(1) average | O(log n) |
| Iteration order | Unspecified | Sorted by key |
| Range queries | No | Yes |
| Key requirement | `Eq + Hash` | `Ord` |
| Worst case | Degrades with bad hashes | Always O(log n) |

:::exercise Rate limiter window
Record request timestamps in a `BTreeMap<u64, u32>` (millisecond → count). Write `count_since(&self, now, window_ms)` that returns how many requests arrived in the last `window_ms` milliseconds, using `range`.

```rust exercise
use std::collections::BTreeMap;

struct Limiter {
    hits: BTreeMap<u64, u32>,
}

impl Limiter {
    fn record(&mut self, t: u64) {
        *self.hits.entry(t).or_insert(0) += 1;
    }
    fn count_since(&self, now: u64, window_ms: u64) -> u32 {
        0
    }
}

fn main() {
    let mut l = Limiter { hits: BTreeMap::new() };
    for t in [100, 150, 150, 900, 1_200, 1_250, 1_300] {
        l.record(t);
    }
    println!("{}", l.count_since(1_300, 500)); // expect 4 (900..=1300)
}
```

```rust solution
use std::collections::BTreeMap;

struct Limiter {
    hits: BTreeMap<u64, u32>,
}

impl Limiter {
    fn record(&mut self, t: u64) {
        *self.hits.entry(t).or_insert(0) += 1;
    }
    fn count_since(&self, now: u64, window_ms: u64) -> u32 {
        let start = now.saturating_sub(window_ms);
        self.hits.range(start..=now).map(|(_, n)| n).sum()
    }
}

fn main() {
    let mut l = Limiter { hits: BTreeMap::new() };
    for t in [100, 150, 150, 900, 1_200, 1_250, 1_300] {
        l.record(t);
    }
    println!("{}", l.count_since(1_300, 500));
}
```
:::

:::quiz
? You must print a map's contents in a stable, sorted order. Which type?
- `HashMap`
+ `BTreeMap`
- `Vec<(K, V)>` sorted after every insert
> A BTreeMap iterates in key order every time.

? What does `map.range(10..20)` return?
+ An iterator over entries whose keys are in 10 up to (not including) 20, in order
- A new map
- The values only
> Ranges work with any `RangeBounds`: `..`, `a..`, `..=b` and so on.

? What does a `BTreeMap` key type need to implement?
- `Hash`
+ `Ord`
- `Copy`
- `Display`
> Ordering is what a B-tree is built on.
:::

:::checklist
- I can use `BTreeMap` and `BTreeSet` and rely on their sorted iteration
- I can run range queries and find first, last and nearest keys
- I can control ordering with derived `Ord` or `Reverse`
- I can choose between hash-based and B-tree collections with reasons
:::
