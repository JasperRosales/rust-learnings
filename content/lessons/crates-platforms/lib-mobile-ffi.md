---
title: Rust on mobile: UniFFI and friends
summary: Write shared Rust core logic once, call it from Android (Kotlin) and iOS (Swift) via UniFFI, with a look at flutter_rust_bridge for Flutter apps.
nodes: UniFFI | Mobile | FFI
---

**UniFFI** is Mozilla's multi-language bindings generator for Rust. It lets you define a Rust API once — using a Rust proc-macro or a UDL file — and generates idiomatic Kotlin for Android, Swift for iOS, plus Python and Ruby bindings. This lesson covers the proc-macro workflow end-to-end, a worked `NotesStore` example, how to build for Android and iOS, and a quick look at **flutter_rust_bridge** for Flutter teams.

## Why Rust on mobile

Mobile apps benefit from a shared core written in Rust:

- **Parsing, crypto, sync, offline storage** — the same battle-tested crates (`serde`, `ring`, `sqlx`, `rusqlite`, `redb`) run on server and mobile.
- **Thin native UIs** — Android (Kotlin/Jetpack Compose) and iOS (Swift/SwiftUI) stay thin; they only handle presentation and platform integration.
- **Proven in production** — Firefox components (Android, iOS), Bitwarden (core sync/crypto), Iroh (P2P sync), and many others ship Rust via UniFFI.

The alternative — rewriting core logic in Kotlin and Swift — duplicates bugs and diverges over time.

## The FFI problem

Rust cannot directly expose generics, traits, `String`, `Vec`, `Option`, `Result`, or closures across a C ABI boundary. Everything crossing the FFI must be *plain data* with a stable layout.

| Rust type | FFI representation |
|---|---|
| Primitive integers/floats/bool | Same (`i32`, `f64`, `bool`) |
| `String` / `&str` | `*const c_char` + length (or `RustBuffer`) |
| `Vec<T>` / `&[T]` | Pointer + length (slice) |
| `Option<T>` | Tagged union (nullable pointer for `Box<T>`) |
| `Result<T, E>` | Tagged union (success payload / error payload) |
| `Arc<T>` / `Box<T>` | Opaque handle (reference-counted object) |
| Generics / traits | **Not supported** — monomorphise in Rust, export concrete instantiations |
| Closures / async fn | **Not supported directly** — see async note below |

UniFFI generates the marshalling code so you write Rust types and get safe Kotlin/Swift equivalents.

## UniFFI: what it generates

| Target | Output |
|---|---|
| **Kotlin** | `.kt` files + JNI bindings (`.so` via `cargo-ndk`) |
| **Swift** | `.swift` files + module map + `xcframework` or static library |
| **Python** | `pyo3`-style module (`.so` / `.pyd`) |
| **Ruby** | Ruby C-extension |

Two authoring styles exist:

1. **UDL (UniFFI Definition Language)** — a separate `.udl` file, processed by `uniffi-bindgen` CLI. Good for teams wanting a language-neutral contract.
2. **Proc-macro export** — annotate Rust code with `#[uniffi::export]`, `#[derive(uniffi::Object)]`, etc. The scaffolding macro generates the UDL at build time. This lesson uses the proc-macro flow (simpler, single source of truth).

## Proc-macro flow in full

### Cargo.toml setup

```toml
[package]
name = "notes_core"
version = "0.1.0"
edition = "2021"

[lib]
name = "notes_core"
crate-type = ["lib", "cdylib"]

[dependencies]
uniffi = { version = "0.29", features = ["cli"] }
serde = { version = "1.0", features = ["derive"] }
thiserror = "1.0"
# For async: tokio = { version = "1", features = ["rt-multi-thread", "macros"] }

[build-dependencies]
uniffi = { version = "0.29", features = ["build"] }
```

`crate-type = ["lib", "cdylib"]` produces both a Rust `rlib` (for Cargo deps) and a `cdylib` (the `.so`/`.dylib`/`.dll` loaded by the mobile app). The `cli` feature pulls in `uniffi-bindgen`; the `build` feature provides the build-script helper.

### Build script (`build.rs`)

```rust norun nocheck
fn main() {
    uniffi::setup_scaffolding!("src/lib.rs");
}
```

### Root module (`src/lib.rs`)

```rust norun nocheck
use uniffi::setup_scaffolding;

setup_scaffolding!();

mod notes;
pub use notes::*;
```

The macro expands to a `build.rs` that runs `uniffi-bindgen generate` on the crate, producing the UDL and foreign bindings in `target/.../uniffi/`.

### Exporting an object (class-like)

```rust norun nocheck
use std::sync::Arc;
use uniffi::Object;

#[derive(Object)]
pub struct NotesStore {
    inner: Arc<Inner>,
}

struct Inner {
    db: rusqlite::Connection,
}

#[uniffi::export]
impl NotesStore {
    #[uniffi::constructor]
    pub fn new(path: String) -> Result<Arc<Self>, NotesError> {
        let conn = rusqlite::Connection::open(path)?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)",
            [],
        )?;
        Ok(Arc::new(Self { inner: Arc::new(Inner { db: conn }) }))
    }

    pub fn add(&self, text: String) -> Result<i64, NotesError> {
        let mut stmt = self.inner.db.prepare("INSERT INTO notes (text) VALUES (?)")?;
        stmt.insert([text])?;
        Ok(self.inner.db.last_insert_rowid())
    }

    pub fn get(&self, id: i64) -> Result<Option<String>, NotesError> {
        let mut stmt = self.inner.db.prepare("SELECT text FROM notes WHERE id = ?")?;
        let mut rows = stmt.query([id])?;
        Ok(rows.next()?.map(|r| r.get(0)).transpose()?)
    }

    pub fn list(&self) -> Result<Vec<Note>, NotesError> {
        let mut stmt = self.inner.db.prepare("SELECT id, text FROM notes ORDER BY id DESC")?;
        let rows = stmt.query_map([], |r| Ok(Note { id: r.get(0)?, text: r.get(1)? }))?;
        rows.collect()
    }
}
```

- `#[derive(uniffi::Object)]` makes the type an **arc-backed handle** (`Arc<NotesStore>` in Rust, a Kotlin/Swift class with reference counting).
- `#[uniffi::constructor]` marks a static factory method.
- `#[uniffi::export]` on the `impl` block exports all public methods.
- Methods take/return Rust types; UniFFI marshals them.

### Records (structs) and Enums

```rust norun nocheck
#[derive(uniffi::Record)]
pub struct Note {
    pub id: i64,
    pub text: String,
}

#[derive(uniffi::Enum)]
pub enum SyncState {
    Idle,
    Syncing { progress: u8 },
    Synced { at: String },
    Failed { reason: String },
}
```

- `Record` → Kotlin `data class` / Swift `struct` (value semantics, copied).
- `Enum` → Kotlin `sealed class` / Swift `enum` with associated values.

### Errors

```rust norun nocheck
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum NotesError {
    #[error("database: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("note not found: {0}")]
    NotFound(i64),
    #[error("invalid input: {0}")]
    Invalid(String),
}
```

`#[derive(uniffi::Error)]` makes the error cross the boundary as a **thrown exception** in Kotlin/Swift. The `thiserror` impl is optional but recommended.

### Free functions and async

```rust norun nocheck
#[uniffi::export]
pub fn greet(name: String) -> String {
    format!("Hello, {name}!")
}

#[uniffi::export]
pub async fn fetch_remote(url: String) -> Result<String, NotesError> {
    // Requires tokio + `uniffi = { features = ["async"] }` in Cargo.toml
    let resp = reqwest::get(url).await?.text().await?;
    Ok(resp)
}
```

:::warning
Async functions require the `async` feature on the `uniffi` crate and a running Tokio runtime on the host. On Android/iOS the generated bindings drive a Tokio runtime internally; you **must not** call async Rust from a synchronous context without the generated glue.
:::

## Worked example: `NotesStore` end-to-end

The full crate structure:

```
notes_core/
├── Cargo.toml
├── build.rs
└── src/
    ├── lib.rs
    └── notes.rs   # the code above
```

### Build for Android (arm64)

```bash
# Install cargo-ndk once:
cargo install cargo-ndk

# Build the cdylib for Android arm64
cargo ndk -t arm64-v8a -o ./jniLibs build --release

# Generate Kotlin bindings (run from crate root)
cargo run --features=uniffi/cli -- uniffi-bindgen generate \
    --library target/aarch64-linux-android/release/libnotes_core.so \
    --language kotlin \
    --out-dir ../app/src/main/java
```

- `-t arm64-v8a` targets 64-bit Android (add `x86_64` for emulators).
- `-o ./jniLibs` puts `libnotes_core.so` under `jniLibs/arm64-v8a/` where Gradle expects it.
- The `uniffi-bindgen` call uses the **built cdylib** to generate Kotlin sources.

In `app/build.gradle.kts` ensure `jniLibs.srcDirs = listOf("src/main/jniLibs")`.

### Build for iOS (arm64)

```bash
# Add the target once:
rustup target add aarch64-apple-ios

# Build static library
cargo build --target aarch64-apple-ios --release

# Generate Swift bindings
cargo run --features=uniffi/cli -- uniffi-bindgen generate \
    --library target/aarch64-apple-ios/release/libnotes_core.a \
    --language swift \
    --out-dir ../ios/NotesCore
```

- For device: `aarch64-apple-ios` (arm64). For simulator: `aarch64-apple-ios-sim`.
- The Swift output includes `NotesCore.swift`, `NotesCoreModuleMap.modulemap`, and a `NotesCoreFFI.modulemap`.
- Wrap the `.a` + generated Swift into an `xcframework` for Xcode, or add the `.a` and Swift files directly to the Xcode project.

### Consuming from Kotlin

```text
// app/src/main/java/com/example/notes/NotesRepository.kt
package com.example.notes

import com.example.notes.core.NotesStore
import com.example.notes.core.Note
import com.example.notes.core.NotesError

class NotesRepository(private val store: NotesStore) {
    suspend fun addNote(text: String): Long = store.add(text)

    suspend fun getNote(id: Long): String? = store.get(id)

    suspend fun listNotes(): List<Note> = store.list()
}

// Usage in a ViewModel:
val store = NotesStore.new(filesDir.absolutePath + "/notes.db")
val repo = NotesRepository(store)
val id = repo.addNote("First note!")
val notes = repo.listNotes()
```

The generated Kotlin API mirrors the Rust: `NotesStore` is a class, `Note` a `data class`, `NotesError` a checked exception.

### Consuming from Swift

```text
// NotesViewModel.swift
import Foundation
import NotesCore

@MainActor
final class NotesViewModel: ObservableObject {
    private let store: NotesStore
    @Published var notes: [Note] = []

    init() throws {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dbURL = docs.appendingPathComponent("notes.db")
        self.store = try NotesStore.new(path: dbURL.path)
        refresh()
    }

    func refresh() {
        notes = try store.list()
    }

    func add(_ text: String) throws {
        _ = try store.add(text: text)
        refresh()
    }
}
```

The generated Swift uses `throws` for `Result` returns, `Optional` for `Option`, and value types for `Record`.

## flutter_rust_bridge: when your UI is Flutter

**flutter_rust_bridge** (frb) generates Dart bindings instead of Kotlin/Swift. It differs from UniFFI in three ways:

| Aspect | UniFFI | flutter_rust_bridge |
|---|---|---|
| **Primary target** | Native Android (Kotlin) / iOS (Swift) | Flutter (Dart) |
| **Codegen** | UDL (proc-macro or CLI) | `#[frb]` attributes + `frb_codegen` |
| **Async** | Tokio-backed, `async fn` | Dart `Future` / `Stream`, async generators |
| **Streams** | Not directly supported | `Stream<T>` ↔ `async fn*()` / `yield` |
| **Setup** | `cargo-ndk` + `uniffi-bindgen` | `flutter_rust_bridge_codegen` crate + `frb` CLI |

### Quick frb snippet

```rust norun nocheck
use flutter_rust_bridge::frb;

#[frb(sync)] // synchronous Dart call
pub fn greet(name: String) -> String {
    format!("Hello, {name}!")
}

#[frb]
pub async fn fetch_json(url: String) -> Result<serde_json::Value, String> {
    reqwest::get(url).await.map_err(|e| e.to_string())?
        .json().await.map_err(|e| e.to_string())
}

#[frb]
pub fn watch_counter() -> impl futures::Stream<Item = i32> {
    futures::stream::iter(0..10)
}
```

### Pick-it-when

| Choose UniFFI when… | Choose flutter_rust_bridge when… |
|---|---|
| Building native Android/iOS apps with Kotlin/Swift UI | Building a Flutter app (single Dart UI) |
| Need Python/Ruby bindings too | Need Dart `Stream` ↔ Rust async streams |
| Team prefers UDL as a contract | Team wants `#[frb]` attributes in Rust |

## Glue tools table

| Tool | Purpose | Key command |
|---|---|---|
| **cargo-ndk** | Cross-compile cdylib for Android ABIs | `cargo ndk -t arm64-v8a build --release` |
| **cargo-mobile2** | Higher-level workflow: `cargo mobile init`, `cargo mobile build` for Android/iOS | `cargo mobile build --release` |
| **uniffi-bindgen** | Generate Kotlin/Swift/Python/Ruby from cdylib | `uniffi-bindgen generate --library … --language swift` |
| **flutter_rust_bridge** | Generate Dart + glue for Flutter | `frb_codegen` (build.rs) + `frb` CLI |
| **tauri** | Desktop apps (WebView + Rust); see [lib-tauri](#/learn/crates-platforms/lib-tauri) | `cargo tauri build` |
| **wasm** | Browser/WASI; see [eco-wasm](#/learn/ecosystem/eco-wasm) | `wasm-pack build` |

:::note
`cargo-mobile2` wraps `cargo-ndk`, `xcodebuild`, and `uniffi-bindgen` into a single `xtask`-style workflow. Use it when you want one command for both platforms. UniFFI's `swift` language needs the `swift` feature on the crate (`uniffi = { features = ["swift"] }`).
:::

## Gotchas callout

:::warning
| Gotcha | Mitigation |
|---|---|
| **Panics across FFI** | Panics abort the process. Wrap entry points in `std::panic::catch_unwind` or `uniffi::unexpected_unwind_handler` (aborts by default). |
| **Blocking the UI thread** | Never call synchronous Rust from the main thread. Use the generated async wrappers or `spawn_blocking` inside Rust. |
| **Logging back to host** | Android: `tracing-android` → logcat. iOS: `os_log` via `tracing-oslog` or `oslog`. Initialize once in a constructor. |
| **Binary size** | `cargo build --release`, `strip` the `.so`/`.a`, enable `lto = "thin"` in `Cargo.toml`, prefer `cdylib` over `staticlib`. |
| **Types at the boundary** | Keep them simple: primitives, `String`, `Vec`, `Record`, `Enum`, `Object`. No generics, no trait objects, no lifetimes. |
:::

## Exercise: Minimal FFI surface

Design the Rust FFI surface for a **`PasswordVault`** object with these requirements:
- `new(master_key: String)` → constructor, returns `Arc<PasswordVault>` or error.
- `store(service: String, username: String, password: String)` → saves an entry.
- `get(service: String, username: String)` → returns `Option<Credential>`.
- `list() → Vec<CredentialSummary>` (id, service, username only).
- `Credential` record: `id: i64`, `service: String`, `username: String`, `password: String`.
- `CredentialSummary` record: `id: i64`, `service: String`, `username: String`.
- `VaultError` enum: `Crypto`, `NotFound`, `InvalidInput`.

Write the Rust definitions (no implementation bodies needed). Use `norun nocheck`.

```rust norun nocheck exercise
use uniffi::{Object, Record, Enum, Error};

#[derive(Object)]
pub struct PasswordVault { /* ... */ }

#[uniffi::export]
impl PasswordVault {
    #[uniffi::constructor]
    pub fn new(master_key: String) -> Result<Arc<Self>, VaultError> { unimplemented!() }

    pub fn store(&self, service: String, username: String, password: String) -> Result<(), VaultError> { unimplemented!() }

    pub fn get(&self, service: String, username: String) -> Result<Option<Credential>, VaultError> { unimplemented!() }

    pub fn list(&self) -> Result<Vec<CredentialSummary>, VaultError> { unimplemented!() }
}

#[derive(Record)]
pub struct Credential { /* ... */ }

#[derive(Record)]
pub struct CredentialSummary { /* ... */ }

#[derive(Enum, Error)]
pub enum VaultError { /* ... */ }
```

```rust norun nocheck solution
use std::sync::Arc;
use uniffi::{Object, Record, Enum, Error};

#[derive(Object)]
pub struct PasswordVault {
    inner: Arc<()>, // placeholder
}

#[uniffi::export]
impl PasswordVault {
    #[uniffi::constructor]
    pub fn new(master_key: String) -> Result<Arc<Self>, VaultError> {
        // Validate master_key, derive encryption key, open DB
        Ok(Arc::new(Self { inner: Arc::new(()) }))
    }

    pub fn store(&self, service: String, username: String, password: String) -> Result<(), VaultError> {
        // Encrypt password, upsert row
        Ok(())
    }

    pub fn get(&self, service: String, username: String) -> Result<Option<Credential>, VaultError> {
        // Query, decrypt, map to Credential
        Ok(None)
    }

    pub fn list(&self) -> Result<Vec<CredentialSummary>, VaultError> {
        // Query all, map to summaries
        Ok(vec![])
    }
}

#[derive(Record)]
pub struct Credential {
    pub id: i64,
    pub service: String,
    pub username: String,
    pub password: String,
}

#[derive(Record)]
pub struct CredentialSummary {
    pub id: i64,
    pub service: String,
    pub username: String,
}

#[derive(Enum, Error, Debug)]
pub enum VaultError {
    #[error("crypto failure: {0}")]
    Crypto(String),
    #[error("entry not found")]
    NotFound,
    #[error("invalid input: {0}")]
    InvalidInput(String),
}
```

## Quiz

? What does `#[derive(uniffi::Object)]` produce on the Kotlin/Swift side?
+ A reference-counted class (Arc-backed handle)
- A value-type struct copied on every call
- A sealed interface with no implementation
> `Object` means the Rust side holds `Arc<T>` and the foreign side gets a class with shared ownership.

? Which Cargo.toml setting is required to produce the dynamic library loaded by Android/iOS?
+ `crate-type = ["cdylib"]`
- `crate-type = ["staticlib"]`
- `crate-type = ["rlib"]`
> `cdylib` emits a `.so` (Android), `.dylib` (iOS/macOS), or `.dll` (Windows) with a C-compatible entry point.

? What happens if a Rust `async fn` exported via UniFFI panics?
+ The panic is caught and translated into a Kotlin/Swift exception (if `async` feature is on)
- The whole process crashes immediately
- The future resolves to `Err(Panic)`
> UniFFI's async glue wraps the future in `catch_unwind` and maps panics to the host's error type.

## Checklist

- I can set up a Cargo crate with `crate-type = ["lib", "cdylib"]` and the `uniffi` proc-macro scaffolding.
- I can define `Object`, `Record`, `Enum`, and `Error` types that UniFFI marshals to Kotlin/Swift.
- I know how to build the cdylib for Android (`cargo-ndk`) and iOS (`cargo build --target aarch64-apple-ios`).
- I can run `uniffi-bindgen generate` to produce Kotlin and Swift bindings from the built library.
- I understand the trade-offs between UniFFI and flutter_rust_bridge for a given mobile stack.