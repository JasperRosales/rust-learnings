---
title: HashMap and HashSet
summary: Key-value lookup and unique membership in average constant time. The entry API, ownership of keys and values, custom key types, and when to choose a BTreeMap instead.
nodes: Hashmap | Hashset
---

## HashMap<K, V>

A `HashMap` stores values by key. Insert, look up and remove take O(1) on average. Iteration order is **unspecified** and can change between runs.

```rust
use std::collections::HashMap;

fn main() {
    let mut ports: HashMap<&str, u16> = HashMap::new();
    ports.insert("http", 80);
    ports.insert("https", 443);
    ports.insert("ssh", 22);

    println!("https is {}", ports["https"]);               // panics if missing
    println!("ftp is {:?}", ports.get("ftp"));              // Option<&V>
    println!("has ssh: {}", ports.contains_key("ssh"));

    let old = ports.insert("http", 8080);                   // replaces, returns old value
    println!("replaced {old:?}");
    ports.remove("ssh");

    for (name, port) in &ports {
        println!("{name:>6} -> {port}");
    }

    // Build a map from pairs:
    let codes: HashMap<u16, &str> = [(200, "OK"), (404, "Not Found")].into_iter().collect();
    println!("{codes:?}");
}
```

## The entry API

`entry` looks the key up once and gives you a handle to either the existing value or an empty slot. It is the idiomatic way to count, group and cache.

```rust
use std::collections::HashMap;

fn main() {
    let log = ["GET /", "POST /login", "GET /", "GET /about", "GET /", "POST /login"];

    let mut hits: HashMap<&str, u32> = HashMap::new();
    for line in log {
        *hits.entry(line).or_insert(0) += 1;          // count
    }

    let mut by_method: HashMap<&str, Vec<&str>> = HashMap::new();
    for line in log {
        let (method, path) = line.split_once(' ').unwrap();
        by_method.entry(method).or_default().push(path); // group
    }

    let mut sorted: Vec<_> = hits.iter().collect();
    sorted.sort_by(|a, b| b.1.cmp(a.1));
    println!("{sorted:?}");
    println!("GET paths: {:?}", by_method["GET"]);
}
```

## Ownership of keys and values

`insert` **moves** owned keys and values into the map. Lookups take a borrowed form of the key: a `HashMap<String, V>` can be queried with a `&str`.

```rust
use std::collections::HashMap;

fn main() {
    let mut users: HashMap<String, u32> = HashMap::new();
    let name = String::from("ferris");
    users.insert(name, 9);
    // println!("{name}"); // error: name was moved into the map

    println!("{:?}", users.get("ferris")); // &str works for String keys

    if let Some(age) = users.get_mut("ferris") {
        *age += 1;
    }
    println!("{users:?}");
}
```

## Custom key types

Any type that implements `Eq` and `Hash` can be a key. Derive them:

```rust
use std::collections::HashMap;

#[derive(Debug, PartialEq, Eq, Hash, Clone, Copy)]
struct Endpoint {
    ip: [u8; 4],
    port: u16,
}

fn main() {
    let mut latency_ms: HashMap<Endpoint, u32> = HashMap::new();
    let db = Endpoint { ip: [10, 0, 0, 5], port: 5432 };
    let cache = Endpoint { ip: [10, 0, 0, 6], port: 6379 };
    latency_ms.insert(db, 3);
    latency_ms.insert(cache, 1);
    println!("db: {} ms", latency_ms[&db]);
}
```

`f64` cannot be a key because it is not `Eq` (NaN again).

## HashSet<T>

A `HashSet` is a `HashMap` with only keys: it stores unique values and answers "is this in the set?" fast. It also supports set algebra.

```rust
use std::collections::HashSet;

fn main() {
    let mut seen = HashSet::new();
    for ip in ["10.0.0.1", "10.0.0.2", "10.0.0.1", "10.0.0.3", "10.0.0.2"] {
        if !seen.insert(ip) {
            println!("duplicate {ip}");      // insert returns false if already present
        }
    }
    println!("{} unique", seen.len());

    let backend: HashSet<&str> = ["auth", "db", "cache"].into();
    let frontend: HashSet<&str> = ["auth", "cdn"].into();
    let mut both: Vec<_> = backend.intersection(&frontend).collect();
    let mut all: Vec<_> = backend.union(&frontend).collect();
    let mut only_back: Vec<_> = backend.difference(&frontend).collect();
    both.sort();
    all.sort();
    only_back.sort();
    println!("both {both:?}, all {all:?}, backend only {only_back:?}");
}
```

## Choosing a map or set

| Need | Use |
|---|---|
| Fast lookup, order does not matter | `HashMap` / `HashSet` |
| Keys kept sorted, range queries, deterministic output | `BTreeMap` / `BTreeSet` (Smart Pointers section) |
| Small, fixed set of keys known up front | A struct or an array indexed by an enum |
| Few items (under about 20) | A `Vec` of pairs can be just as fast |

:::note
The default hasher, SipHash 1-3, resists hash-flooding attacks where an attacker sends keys that all collide. For non-adversarial workloads, faster hashers like `ahash` or `rustc-hash` (FxHash) are popular.
:::

:::exercise Anagram groups
Group the words into anagram families: words with the same letters in a different order. Use a `HashMap` whose key is the word's letters sorted.

```rust exercise
use std::collections::HashMap;

fn main() {
    let words = ["listen", "silent", "enlist", "google", "tinsel", "banana", "gogole"];
    let mut groups: HashMap<String, Vec<&str>> = HashMap::new();
    // fill groups
    println!("{groups:?}");
}
```

```rust solution
use std::collections::HashMap;

fn main() {
    let words = ["listen", "silent", "enlist", "google", "tinsel", "banana", "gogole"];
    let mut groups: HashMap<String, Vec<&str>> = HashMap::new();
    for w in words {
        let mut letters: Vec<char> = w.chars().collect();
        letters.sort_unstable();
        let key: String = letters.into_iter().collect();
        groups.entry(key).or_default().push(w);
    }
    let mut families: Vec<Vec<&str>> = groups.into_values().filter(|g| g.len() > 1).collect();
    families.sort();
    println!("{families:?}");
}
```
:::

:::quiz
? What does `map.insert(k, v)` return when `k` was already present?
- `false`
+ `Some(old_value)`
- It panics
- `None`
> The old value is returned so you can tell an insert from a replace.

? What is the idiomatic way to count occurrences?
- `if map.contains_key(k) { ... } else { ... }`
+ `*map.entry(k).or_insert(0) += 1`
- `map.count(k)`
> The entry API does one lookup and handles both the present and absent cases.

? Which type cannot be a `HashMap` key?
- `String`
- `(u32, u32)`
+ `f64`
- `char`
> Keys need `Eq + Hash`. Floats are only `PartialEq` because of NaN.
:::

:::checklist
- I can insert, get, update and remove entries in a `HashMap`
- I can count and group with the entry API
- I know that `insert` moves owned keys and values, and lookups take a borrowed key
- I can derive `Hash` and `Eq` to use my own types as keys
- I can use `HashSet` for uniqueness and set operations, and know when to pick a `BTreeMap`
:::
