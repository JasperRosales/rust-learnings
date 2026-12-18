---
title: WebAssembly
summary: Compile Rust to WebAssembly and run it in the browser or on servers. wasm-bindgen for calling between Rust and JavaScript, wasm-pack and Trunk for building, and wasmtime or wasmer for running Wasm outside the browser.
nodes: WebAssembly (WASM) | wasm-bindgen | wasm-pack | wasmer
---

**WebAssembly** (Wasm) is a compact binary instruction format that browsers and standalone runtimes execute at near-native speed in a sandbox. Rust is one of the best languages for it: no garbage collector to ship, small binaries, and first-class tooling.

## Targets

```bash
$ rustup target add wasm32-unknown-unknown   # browsers and JS hosts
$ rustup target add wasm32-wasip2            # WASI: standalone runtimes with files, clocks, sockets
$ cargo build --target wasm32-wasip2 --release
$ wasmtime target/wasm32-wasip2/release/app.wasm
```

## Calling between Rust and JavaScript: wasm-bindgen

Wasm itself only understands numbers. **wasm-bindgen** generates the glue so you can pass strings, structs, closures and JS objects across the boundary.

```rust norun nocheck
use wasm_bindgen::prelude::*;

// Import a JS function into Rust
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(s: &str);
}

// Export a Rust function to JS
#[wasm_bindgen]
pub fn checksum(data: &[u8]) -> u32 {
    data.iter().fold(0u32, |acc, &b| acc.rotate_left(5) ^ b as u32)
}

// Export a struct with methods; JS sees a class
#[wasm_bindgen]
pub struct Counter { n: u32 }

#[wasm_bindgen]
impl Counter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Counter { Counter { n: 0 } }
    pub fn tick(&mut self) -> u32 {
        self.n += 1;
        log(&format!("tick {}", self.n));
        self.n
    }
}
```

```js
// In the browser, after `wasm-pack build --target web`
import init, { checksum, Counter } from './pkg/my_wasm.js';

await init();
console.log(checksum(new TextEncoder().encode('hello')));
const c = new Counter();
c.tick(); c.tick();
```

The pure logic inside is ordinary Rust, so you can test it natively before compiling to Wasm:

```rust
pub fn checksum(data: &[u8]) -> u32 {
    data.iter().fold(0u32, |acc, &b| acc.rotate_left(5) ^ b as u32)
}

fn main() {
    for s in ["hello", "hellp", ""] {
        println!("{s:6} -> {:08x}", checksum(s.as_bytes()));
    }
}
```

## The tool chain

| Tool | What it does |
|---|---|
| **wasm-bindgen** | Generates JS/Rust glue from `#[wasm_bindgen]` annotations |
| **wasm-pack** | Builds, runs wasm-bindgen and packages an npm-ready `pkg/` folder |
| **Trunk** | Builds and serves a Rust web app (with assets) like a bundler, with live reload |
| `web-sys`, `js-sys` | Bindings to every Web API (DOM, fetch, WebSocket, canvas) and JS built-ins |
| `wasm-opt` (Binaryen) | Shrinks and optimises `.wasm` files |
| `gloo` | Friendlier wrappers over web-sys: timers, events, storage |

## Front-end frameworks

Full web apps can be written in Rust and compiled to Wasm: **Leptos** and **Dioxus** (fine-grained reactive, with server-side rendering), and **Yew** (component-based, React-like). They pair naturally with an Axum back end sharing the same types.

## Wasm outside the browser

Wasm's sandbox and portability make it useful on servers too:

| Runtime | Use |
|---|---|
| **wasmtime** | Bytecode Alliance reference runtime; WASI and the component model |
| **wasmer** | Runtime with a package registry (`wasmer run`) and many language embeddings |
| `wasmi` | Interpreter for constrained or deterministic environments |

Typical uses: plugin systems (run untrusted user code safely), edge functions (Cloudflare Workers, Fastly Compute), and portable CLI tools.

```rust norun nocheck
// Embedding: run a plugin's exported `add` function from a Rust host with wasmtime
use wasmtime::*;

let engine = Engine::default();
let module = Module::from_file(&engine, "plugin.wasm")?;
let mut store = Store::new(&engine, ());
let instance = Instance::new(&mut store, &module, &[])?;
let add = instance.get_typed_func::<(i32, i32), i32>(&mut store, "add")?;
println!("{}", add.call(&mut store, (2, 3))?);
```

## Keeping binaries small

```toml file=Cargo.toml
[profile.release]
opt-level = "z"     # optimise for size
lto = true
codegen-units = 1
panic = "abort"
strip = true
```

Avoid pulling in heavy formatting and regex code paths you do not need, and run `wasm-opt -Oz`. A simple wasm-bindgen module can be a few tens of kilobytes.

:::quiz
? What does wasm-bindgen do?
+ Generates the glue for passing strings, structs and JS objects between Rust and JavaScript
- Compiles Rust to Wasm by itself
- Runs Wasm on servers
> rustc compiles to Wasm; wasm-bindgen handles the boundary.

? Which target gives Wasm access to files and clocks through standard interfaces outside the browser?
- `wasm32-unknown-unknown`
+ `wasm32-wasip2` (WASI)
- `x86_64-unknown-linux-gnu`
> WASI defines system interfaces for standalone runtimes.

? Why use Wasm for a plugin system?
+ Plugins run sandboxed, so untrusted code cannot touch the host beyond what you expose
- Wasm plugins are always faster than native code
- Wasm needs no runtime
> Capabilities are granted explicitly by the host.
:::

:::checklist
- I can add Wasm targets and build for the browser or WASI
- I can export Rust functions and structs to JS and import JS functions with wasm-bindgen
- I know what wasm-pack, Trunk, web-sys and wasm-opt do
- I can explain uses of Wasm outside the browser with wasmtime or wasmer
:::
