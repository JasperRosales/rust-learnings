---
title: Regex: pattern matching
summary: The regex crate: RE2-style linear-time guarantees, capture groups, replacement, RegexSet, Unicode, and performance tips.
nodes: Regex | Regular Expressions
---

The **regex** crate is Rust's standard regular-expression engine. It uses a RE2-style automaton that guarantees **linear-time matching** (no catastrophic backtracking) and **no backreferences or lookaround** — those features are deliberately omitted to keep the complexity bound. If you need backreferences or lookaround, use the **fancy-regex** crate instead (same API, slower worst-case).

A `Regex` is built from a pattern string:

```rust
use regex::Regex;

fn main() {
    let re = Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap();
    println!("match: {}", re.is_match("2026-12-18"));
}
```

`Regex::new` returns `Result<Regex, regex::Error>` — the error contains a human-readable description if the pattern is invalid.

## Compile once: `OnceLock<Regex>`

Compiling a regex is relatively expensive. In hot paths, compile **once** and reuse. The standard-library `std::sync::OnceLock` (stable since 1.70) is the idiomatic way — **do not** use `once_cell` (not in the checker deps).

```rust
use regex::Regex;
use std::sync::OnceLock;

fn date_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap())
}

fn main() {
    let re = date_re();
    println!("is_match: {}", re.is_match("2026-12-18"));
    println!("is_match: {}", re.is_match("not-a-date"));
}
```

The helper returns `&'static Regex`; the inner closure runs exactly once, on first call.

## `is_match` / `find` / `find_iter`: the `Match` struct

| Method | Returns | Use when |
|---|---|---|
| `is_match(haystack)` | `bool` | You only need a yes/no answer |
| `find(haystack)` | `Option<Match>` | First match, with position |
| `find_iter(haystack)` | `Matches` iterator | All non-overlapping matches |

`Match` provides `as_str()`, `start()`, `end()` (byte offsets, 0-indexed):

```rust
use regex::Regex;

fn main() {
    let re = Regex::new(r"\b\w{4}\b").unwrap(); // 4-letter words
    let haystack = "warn error info debug trace";

    // is_match
    println!("has 4-letter word: {}", re.is_match(haystack));

    // find
    if let Some(m) = re.find(haystack) {
        println!("first: '{}' at [{}, {})", m.as_str(), m.start(), m.end());
    }

    // find_iter
    println!("all:");
    for m in re.find_iter(haystack) {
        println!("  '{}' [{}, {})", m.as_str(), m.start(), m.end());
    }
}
```

Output:
```
has 4-letter word: true
first: 'warn' at [0, 4)
all:
  'warn' [0, 4)
  'info' [11, 15)
```

:::note
Use `is_match` when you don't need the match data — it can short-circuit and skip allocation.
:::

## Captures and named groups: `Captures`

`Regex::captures` / `captures_iter` return `Option<Captures>`. A `Captures` value holds the whole match (index `0`) plus each capture group. Access by **index** (`get(i)`) or **name** (`name("name")`) — names come from `(?P<name>...)` groups.

```rust
use regex::Regex;

fn main() {
    // Parse: "2026-12-18 WARN disk 91%"
    let re = Regex::new(r"(?P<date>\d{4}-\d{2}-\d{2})\s+(?P<level>\w+)\s+(?P<source>\w+)\s+(?P<pct>\d+)%").unwrap();
    let line = "2026-12-18 WARN disk 91%";

    if let Some(caps) = re.captures(line) {
        println!("full match:  '{}'", caps.get(0).unwrap().as_str());
        println!("date:        {}", caps.name("date").unwrap().as_str());
        println!("level:       {}", caps.name("level").unwrap().as_str());
        println!("source:      {}", caps.name("source").unwrap().as_str());
        println!("pct:         {}", caps.name("pct").unwrap().as_str());
        println!("group count: {}", caps.len()); // includes group 0
    }

    // Iterating all captures in a string
    let multi = "2026-12-18 WARN disk 91%\n2026-12-18 ERROR net 100%";
    for caps in re.captures_iter(multi) {
        println!("{} {} {}%", caps.name("date").unwrap().as_str(), caps.name("level").unwrap().as_str(), caps.name("pct").unwrap().as_str());
    }
}
```

Output:
```
full match:  '2026-12-18 WARN disk 91%'
date:        2026-12-18
level:       WARN
source:      disk
pct:         91
group count: 5
2026-12-18 WARN 91%
2026-12-18 ERROR 100%
```

## Pattern syntax essentials

The crate's syntax is documented at <https://docs.rs/regex/latest/regex/#syntax>. Key points:

| Feature | Example | Meaning |
|---|---|---|
| **Lazy quantifiers** | `*?`, `+?`, `??`, `{n,m}?` | Match as few as possible |
| **Alternation** | `cat\|dog` | `cat` or `dog` |
| **Character classes** | `[a-z]`, `[^0-9]`, `\d`, `\s`, `\w` | Ranges, negation, shorthands |
| **Anchors** | `^`, `$`, `\A`, `\z` | Start/end of string (`^`/`$` are start/end of line in multiline mode) |
| **Word boundary** | `\b`, `\B` | Word/non-word boundary |
| **Unicode classes** | `\p{L}`, `\p{N}`, `\p{Sc}` | Letter, Number, Currency Symbol, etc. |

A small demonstration:

```rust
use regex::Regex;

fn main() {
    // Lazy vs greedy
    let greedy = Regex::new(r"<.*>").unwrap();
    let lazy = Regex::new(r"<.*?>").unwrap();
    let s = "<a> <b>";
    println!("greedy: '{}'", greedy.find(s).unwrap().as_str()); // <a> <b>
    println!("lazy:   '{}'", lazy.find(s).unwrap().as_str());   // <a>

    // Alternation and classes
    let re = Regex::new(r"(cat|dog)\s+\w+").unwrap();
    println!("alt: {}", re.find("cat meows").unwrap().as_str());

    // Unicode property
    let re = Regex::new(r"\p{Sc}+").unwrap(); // currency symbols
    println!("currency: {}", re.find("$100 €50").unwrap().as_str());

    // Word boundary
    let re = Regex::new(r"\bcat\b").unwrap();
    println!("word cat: {}", re.is_match("cat"));   // true
    println!("not cat: {}", re.is_match("cater"));  // false
}
```

Output:
```
greedy: '<a> <b>'
lazy:   '<a>'
alt: cat meows
currency: $
word cat: true
not cat: false
```

## `replace` / `replace_all`: literal, `$1`/`${name}`, `$$`, and `Replacer`

| Method | Replacement | Notes |
|---|---|---|
| `replace(haystack, repl)` | First match only | `repl` can be `&str` or a `Replacer` closure |
| `replace_all(haystack, repl)` | All non-overlapping matches | Same `repl` options |

In a literal replacement string, `$1` … `$9` and `${name}` expand to capture groups; `$$` produces a literal `$`.

```rust
use regex::Regex;

fn main() {
    let re = Regex::new(r"(?P<year>\d{4})-(?P<month>\d{2})-(?P<day>\d{2})").unwrap();
    let s = "2026-12-18 and 2025-01-01";

    // Literal replacement with group references
    let swapped = re.replace_all(s, "${month}/${day}/${year}");
    println!("swap: {}", swapped); // 12/18/2026 and 01/01/2025

    // $$ -> literal $
    let prices = "$100 $200";
    let re2 = Regex::new(r"\$(\d+)").unwrap();
    let doubled = re2.replace_all(prices, "$${$1}"); // ${100} ${200}
    println!("doubled: {}", doubled);

    // Replacer closure: arbitrary logic per match
    let re3 = Regex::new(r"\b(\w+)\b").unwrap();
    let capped = re3.replace_all("hello world", |caps: &regex::Captures| {
        caps.get(1).unwrap().as_str().to_uppercase()
    });
    println!("capped: {}", capped); // HELLO WORLD
}
```

Output:
```
swap: 12/18/2026 and 01/01/2025
doubled: ${100} ${200}
capped: HELLO WORLD
```

## `RegexSet`: many patterns, one haystack

`RegexSet` matches **many patterns against one input** in a single pass. It returns a `SetMatches` with `matched(i)` (bool) and `iter()` (indices of matching patterns). This is faster than running each `Regex` separately.

```rust
use regex::RegexSet;

fn main() {
    let set = RegexSet::new([
        r"\bERROR\b",
        r"\bWARN\b",
        r"\bDEBUG\b",
        r"\bINFO\b",
    ]).unwrap();

    let line = "2026-12-18 WARN disk 91%";
    let matches = set.matches(line);

    println!("matched any: {}", matches.matched_any());
    for i in matches.iter() {
        println!("pattern {} matched", i);
    }

    // Check specific patterns by index
    if matches.matched(1) { // WARN is index 1
        println!("-> warning detected");
    }
}
```

Output:
```
matched any: true
pattern 1 matched
-> warning detected
```

## Unicode and bytes

By default, `Regex` works on **Unicode strings** (`&str`). The pattern `\w`, `\d`, `\s`, and `.` are Unicode-aware. For raw byte matching, use **`regex::bytes::Regex`** over `&[u8]` — it has the same API but no Unicode interpretation (`.` matches any byte, `\w` is `[A-Za-z0-9_]`, etc.).

```rust
use regex::bytes::Regex;

fn main() {
    let re = Regex::new(r"\w+").unwrap(); // ASCII word chars only
    let haystack = b"hello \xe2\x98\x83 world"; // "hello ☃ world" in UTF-8
    for m in re.find_iter(haystack) {
        println!("bytes: {:?} -> {:?}", m.as_bytes(), std::str::from_utf8(m.as_bytes()));
    }
}
```

Output:
```
bytes: [104, 101, 108, 108, 111] -> Ok("hello")
bytes: [119, 111, 114, 108, 100] -> Ok("world")
```

The snowman (☃, 3 bytes) is not matched because `\w` in bytes mode is ASCII-only.

## Performance and style notes

- **Prefer `is_match`** when you don't need captures — it can stop at the first match and avoids allocating a `Captures`.
- **Never recompile in a loop** — use `OnceLock` (or a `const`/`static` if the pattern is a literal) to compile once.
- **Inline flags**: `(?i)pattern` for case-insensitive, `(?m)` for multi-line `^`/`$`, `(?s)` for `.` matches newline. These are scoped to the group they appear in.
- **Anchors make patterns faster**: `^foo` or `foo$` can be optimized to a prefix/suffix check. Unanchored `foo` scans the whole string.
- **Avoid `.*` at the start** — `.*foo` forces a scan; `foo` (unachored) or `^foo` is faster.
- **Use `RegexSet`** when matching many patterns against the same input (e.g., log-level detection, keyword filtering).
- **Byte regex** (`regex::bytes::Regex`) is faster for ASCII-only data (protocols, binary formats) because it skips Unicode decoding.

```rust
use regex::Regex;
use std::sync::OnceLock;

// Compile once, case-insensitive flag inline
fn level_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\b(ERROR|WARN|INFO|DEBUG)\b").unwrap())
}

fn main() {
    let re = level_re();
    println!("match: {}", re.is_match("error"));   // true (case-insensitive)
    println!("match: {}", re.is_match("Error"));   // true
    println!("match: {}", re.is_match("notice"));  // false
}
```

---

:::exercise Parse a web-server log line
Parse a single Common Log Format line into its components: IP, identity, user, timestamp, request line, status, size.

Example line:
```
127.0.0.1 - frank [10/Oct/2026:13:55:36 +0000] "GET /api/health HTTP/1.1" 200 512
```

Return a `Result<LogEntry, String>` where `LogEntry` has fields:
- `ip: String`
- `identity: Option<String>` (`-` → `None`)
- `user: Option<String>` (`-` → `None`)
- `timestamp: String` (the bracketed part, keep as-is)
- `request: String` (the quoted part)
- `status: u16`
- `size: u64` (`-` → `0`)

Use named capture groups. Handle the optional `-` fields.

```rust exercise norun
use regex::Regex;

#[derive(Debug, PartialEq)]
struct LogEntry {
    ip: String,
    identity: Option<String>,
    user: Option<String>,
    timestamp: String,
    request: String,
    status: u16,
    size: u64,
}

fn parse_clf(line: &str) -> Result<LogEntry, String> {
    // Build a Regex with named groups, match, extract, convert
    todo!()
}

fn main() {
    let line = r#"127.0.0.1 - frank [10/Oct/2026:13:55:36 +0000] "GET /api/health HTTP/1.1" 200 512"#;
    match parse_clf(line) {
        Ok(entry) => println!("{:#?}", entry),
        Err(e) => eprintln!("parse error: {}", e),
    }
}
```

```rust solution
use regex::Regex;

#[derive(Debug, PartialEq)]
struct LogEntry {
    ip: String,
    identity: Option<String>,
    user: Option<String>,
    timestamp: String,
    request: String,
    status: u16,
    size: u64,
}

fn parse_clf(line: &str) -> Result<LogEntry, String> {
    // Common Log Format:
    // IP identity user [timestamp] "request" status size
    // identity and user can be "-" meaning absent
    // size can be "-" meaning 0
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(
            r#"(?P<ip>\S+)\s+(?P<ident>\S+)\s+(?P<user>\S+)\s+\[(?P<ts>[^\]]+)\]\s+"(?P<req>[^"]+)"\s+(?P<status>\d+)\s+(?P<size>\S+)"#
        ).unwrap()
    });

    let caps = re.captures(line).ok_or("line does not match CLF")?;

    let ip = caps.name("ip").unwrap().as_str().to_string();
    let identity = match caps.name("ident").unwrap().as_str() {
        "-" => None,
        s => Some(s.to_string()),
    };
    let user = match caps.name("user").unwrap().as_str() {
        "-" => None,
        s => Some(s.to_string()),
    };
    let timestamp = caps.name("ts").unwrap().as_str().to_string();
    let request = caps.name("req").unwrap().as_str().to_string();
    let status = caps.name("status").unwrap().as_str().parse().map_err(|e| format!("status: {e}"))?;
    let size = match caps.name("size").unwrap().as_str() {
        "-" => 0,
        s => s.parse().map_err(|e| format!("size: {e}"))?,
    };

    Ok(LogEntry { ip, identity, user, timestamp, request, status, size })
}

use std::sync::OnceLock;

fn main() {
    let line = r#"127.0.0.1 - frank [10/Oct/2026:13:55:36 +0000] "GET /api/health HTTP/1.1" 200 512"#;
    match parse_clf(line) {
        Ok(entry) => println!("{:#?}", entry),
        Err(e) => eprintln!("parse error: {}", e),
    }
}
```
:::

:::quiz
? What does `Regex::new(r"(?i)foo")` do?
+ Enables case-insensitive matching for `foo`
- Enables multi-line mode for `foo`
- Makes `.` match newlines in `foo`
> The `(?i)` flag enables case-insensitive matching; `(?m)` is multi-line, `(?s)` is dot-matches-newline.

? Which method returns an iterator over all non-overlapping matches with their byte offsets?
+ `find_iter`
- `captures_iter`
- `matches`
> `find_iter` yields `Match` objects (with `as_str`, `start`, `end`); `captures_iter` yields `Captures`; `matches` doesn't exist on `Regex`.

? How do you produce a literal `$` in a replacement string passed to `replace_all`?
+ Use `$$`
- Use `\$`
- Use `$0`
> In replacement strings, `$1`…`$9` and `${name}` are capture references; `$$` escapes to a literal `$`.
:::

:::checklist
- I can compile a `Regex` once with `OnceLock` and reuse it via a helper function
- I can use `is_match`, `find`, `find_iter`, and the `Match` struct (`as_str`, `start`, `end`)
- I can extract capture groups by index and by name using `Captures` and `(?P<name>...)`
- I can write patterns with lazy quantifiers, alternation, character classes, anchors, `\b`, and Unicode properties
- I can use `replace` and `replace_all` with `$1`/`${name}` expansion, `$$`, and a `Replacer` closure
- I can use `RegexSet` to match many patterns against one input efficiently
- I know when to use `regex::bytes::Regex` for ASCII/byte-oriented matching
- I prefer `is_match` when captures aren't needed, avoid recompiling in loops, and use anchors for speed
:::