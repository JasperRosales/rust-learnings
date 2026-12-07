---
title: Serialization with serde
summary: serde separates your data types from data formats. Derive Serialize and Deserialize once, then read and write JSON, TOML, YAML and binary formats, shaping the output with attributes.
nodes: Serialization/Deserialization | Serde | json-rust | toml-rs
---

**serde** (SERialize/DEserialize) is one of the most used crates in Rust. Its trick is separating two concerns:

- **Your types** derive `Serialize` and `Deserialize`, describing their structure once.
- **Format crates** (`serde_json`, `toml`, `serde_yaml`, `bincode`, `postcard`, `rmp-serde` for MessagePack, `csv`...) know how to write and read that structure in their format.

Any type works with any format, and the code is generated at compile time: no reflection, no runtime cost.

## Derive and round-trip

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, PartialEq)]
struct ServerConfig {
    name: String,
    port: u16,
    tls: bool,
    allowed: Vec<String>,
}

fn main() {
    let cfg = ServerConfig {
        name: "chat".into(),
        port: 7878,
        tls: false,
        allowed: vec!["127.0.0.1".into(), "10.0.0.0/8".into()],
    };

    let json = serde_json::to_string_pretty(&cfg).unwrap();
    println!("JSON:\n{json}");

    let toml_text = toml::to_string(&cfg).unwrap();
    println!("TOML:\n{toml_text}");

    let back: ServerConfig = toml::from_str(&toml_text).unwrap();
    assert_eq!(back, cfg);
    println!("round trip ok");
}
```

## Shaping the output with attributes

Real formats rarely match Rust naming. Attributes adjust the mapping without changing your types.

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct User {
    user_id: u64,
    display_name: String,
    #[serde(default)]                                   // missing -> Default::default()
    is_admin: bool,
    #[serde(skip_serializing_if = "Option::is_none")]   // omit when None
    avatar_url: Option<String>,
    #[serde(rename = "e-mail")]
    email: String,
    #[serde(skip)]                                      // never (de)serialized
    session_cache: Vec<u8>,
}

fn main() {
    let input = r#"{ "userId": 7, "displayName": "Ferris", "e-mail": "crab@example.com" }"#;
    let u: User = serde_json::from_str(input).unwrap();
    println!("{u:?}");
    println!("{}", serde_json::to_string(&u).unwrap());

    let bad = r#"{ "userId": 7, "displayName": "x", "e-mail": "y", "role": "root" }"#;
    println!("{}", serde_json::from_str::<User>(bad).unwrap_err());
}
```

| Attribute | Effect |
|---|---|
| `rename_all = "camelCase"` (also `snake_case`, `kebab-case`, `SCREAMING_SNAKE_CASE`) | Rename every field |
| `rename = "name"` | Rename one field or variant |
| `default` / `default = "path"` | Fill missing fields |
| `skip_serializing_if = "path"` | Omit a field conditionally |
| `skip` | Ignore a field entirely |
| `flatten` | Inline a nested struct's fields |
| `deny_unknown_fields` | Reject input with extra keys |
| `with = "module"` | Custom (de)serialization for one field |

## Enums: choosing a representation

Enums are where formats differ most. serde offers four layouts; this matters for network protocols, where every message is usually one enum.

```rust
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")] // internally tagged
enum ClientMsg {
    Join { room: String },
    Say { room: String, text: String },
    Leave,
}

#[derive(Debug, Serialize, Deserialize)]
enum Externally {
    Ping,
    Data(Vec<u8>),
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "t", content = "c")] // adjacently tagged
enum Adjacent {
    Number(i64),
    Text(String),
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(untagged)] // no tag: the first variant that fits wins
enum Id {
    Num(u64),
    Name(String),
}

fn main() {
    let msgs = vec![
        ClientMsg::Join { room: "rust".into() },
        ClientMsg::Say { room: "rust".into(), text: "hi".into() },
        ClientMsg::Leave,
    ];
    for m in &msgs {
        println!("internal:  {}", serde_json::to_string(m).unwrap());
    }
    println!("external:  {}", serde_json::to_string(&Externally::Data(vec![1, 2])).unwrap());
    println!("adjacent:  {}", serde_json::to_string(&Adjacent::Text("x".into())).unwrap());
    println!("untagged:  {} {}", serde_json::to_string(&Id::Num(5)).unwrap(), serde_json::to_string(&Id::Name("ada".into())).unwrap());

    let incoming: ClientMsg = serde_json::from_str(r#"{"type":"say","room":"rust","text":"yo"}"#).unwrap();
    println!("parsed: {incoming:?}");
}
```

## Untyped data: serde_json::Value

When you do not know the shape ahead of time, parse into `Value` and navigate it. The `json!` macro builds values with JSON syntax.

```rust
use serde_json::{json, Value};

fn main() {
    let v: Value = serde_json::from_str(r#"{"rooms":[{"name":"rust","users":3},{"name":"go","users":1}]}"#).unwrap();
    for room in v["rooms"].as_array().unwrap() {
        println!("{} has {} users", room["name"].as_str().unwrap(), room["users"]);
    }
    println!("missing keys are Null: {}", v["nope"]["deeper"]);
    println!("pointer: {:?}", v.pointer("/rooms/1/name"));

    let reply = json!({ "ok": true, "count": v["rooms"].as_array().map(|a| a.len()) });
    println!("{reply}");
}
```

## Binary formats

For network protocols and caches, binary formats are smaller and faster than JSON:

| Format crate | Notes |
|---|---|
| `bincode` | Fast, compact, Rust-to-Rust |
| `postcard` | Tiny, `no_std`, great for embedded and wire protocols |
| `rmp-serde` | MessagePack, cross-language |
| `ciborium` | CBOR, cross-language, used in WebAuthn and IoT |
| `prost` (not serde) | Protocol Buffers, used by gRPC |

```rust norun nocheck
let bytes: Vec<u8> = postcard::to_allocvec(&msg)?;
let back: ClientMsg = postcard::from_bytes(&bytes)?;
```

:::warning
Deserializing untrusted network input: set size limits before parsing (bound the frame length), prefer `deny_unknown_fields` for strict APIs, and never deserialize into types whose `Drop` or constructors have side effects you do not expect.
:::

:::exercise A protocol message enum
Define `ServerMsg` as an internally tagged enum (`tag = "kind"`) with variants `Welcome { user: String, online: u32 }`, `Message { from: String, text: String }` and `Error { reason: String }`. Serialize one of each to JSON, then parse `{"kind":"Error","reason":"room full"}`.

```rust exercise
use serde::{Deserialize, Serialize};

fn main() {
}
```

```rust solution
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind")]
enum ServerMsg {
    Welcome { user: String, online: u32 },
    Message { from: String, text: String },
    Error { reason: String },
}

fn main() {
    let msgs = [
        ServerMsg::Welcome { user: "ferris".into(), online: 3 },
        ServerMsg::Message { from: "ada".into(), text: "hi".into() },
        ServerMsg::Error { reason: "slow down".into() },
    ];
    for m in &msgs {
        println!("{}", serde_json::to_string(m).unwrap());
    }
    let parsed: ServerMsg = serde_json::from_str(r#"{"kind":"Error","reason":"room full"}"#).unwrap();
    println!("{parsed:?}");
}
```
:::

:::quiz
? How does serde support many formats without each type knowing about them?
+ Types describe their structure through `Serialize`/`Deserialize`; format crates map that structure to bytes
- Each format crate uses runtime reflection
- Types implement one trait per format
> That separation is why one derive works with JSON, TOML, YAML and binary formats.

? Which attribute produces `{"type":"join","room":"rust"}` from `Join { room }`?
- `#[serde(untagged)]`
+ `#[serde(tag = "type", rename_all = "snake_case")]`
- `#[serde(flatten)]`
> Internally tagged enums put the variant name inside the object.

? When is `serde_json::Value` the right choice?
+ When the shape of the data is not known ahead of time
- Always, because it is faster
- Never; it is deprecated
> Typed structs give validation and speed; `Value` gives flexibility.
:::

:::checklist
- I can derive `Serialize`/`Deserialize` and round-trip JSON and TOML
- I can rename, default, skip and flatten fields with attributes
- I can choose an enum representation for a protocol
- I can work with untyped JSON through `Value` and `json!`
- I know the common binary formats and the safety rules for untrusted input
:::
