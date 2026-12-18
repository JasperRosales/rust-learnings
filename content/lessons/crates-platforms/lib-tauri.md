---
title: Tauri: desktop apps
summary: Build native desktop apps with a Rust backend and WebView frontend — commands, state, events, plugins, window config, system tray, and bundling.
nodes: Tauri | Desktop Apps | GUI
---

**Tauri 2** lets you write a native desktop application with a **Rust backend** and a **WebView frontend**. The backend runs as a native binary; the frontend renders in the OS web view (WebView2 on Windows, WebKit on Linux/macOS). This keeps binaries small (a few MB), memory low, and the attack surface minimal — the web view is sandboxed by default.

| Aspect | Tauri 2 | Electron |
|---|---|---|
| Binary size | ~3–5 MB (release) | ~100–150 MB |
| Memory (idle) | ~10–20 MB | ~80–120 MB |
| WebView | System (WebView2 / WebKit) | Bundled Chromium |
| Security model | Capability-based, sandboxed by default | Opt-in sandbox, full Node access |

## Project layout

Run `cargo tauri init` (from `cargo install tauri-cli`) inside a folder that contains your frontend, or in an empty folder to scaffold a vanilla frontend. The structure:

```
my-app/
├── src-tauri/              # Rust backend (a Cargo workspace)
│   ├── Cargo.toml
│   ├── tauri.conf.json     # App config: windows, bundle, plugins, permissions
│   ├── build.rs            # Runs tauri::build::Attributes for compile-time checks
│   ├── src/
│   │   ├── main.rs         # Entry: TauriBuilder, plugin setup, .run()
│   │   └── lib.rs          # Commands, state, event handlers
│   └── icons/              # App icons (png, icns, ico)
└── src/                    # Frontend (any framework or vanilla)
    ├── main.ts             # Boots the frontend, calls invoke()
    ├── App.vue / App.svelte / App.tsx / index.html
    └── ...
```

The frontend can be **anything that compiles to static assets** — Vue, Svelte, React, Solid, vanilla HTML/JS — because Tauri only serves `index.html` from a custom protocol (`tauri://localhost`). No dev server proxy in production.

### Cargo.toml (backend)

```toml
[package]
name = "my-app"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib", "rlib"]

[dependencies]
tauri = { version = "2", features = ["shell-open", "fs", "dialog", "http", "notification", "clipboard-manager", "updater"] }
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"
thiserror = "1.0"
tokio = { version = "1", features = ["rt-multi-thread", "macros", "fs"] }
```

Enable only the plugin features you need; each adds native code and permissions.

## Commands: Rust → Frontend

A **command** is an `async fn` marked with `#[tauri::command]`. It can take any `Serialize` arguments and must return `Result<T, E>` where `E: Into<String>` (or `anyhow::Error`). Register commands with `.invoke_handler(tauri::generate_handler![cmd_a, cmd_b])` on the builder.

```rust norun nocheck
use tauri::{command, State};
use std::sync::{Arc, Mutex};
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
struct Note {
    id: u64,
    title: String,
    body: String,
}

#[derive(Default)]
struct NotesState(Arc<Mutex<Vec<Note>>>);

#[command]
async fn create_note(state: State<'_, NotesState>, title: String, body: String) -> Result<Note, String> {
    let mut notes = state.0.lock().map_err(|e| e.to_string())?;
    let id = notes.len() as u64 + 1;
    let note = Note { id, title, body };
    notes.push(note.clone());
    Ok(note)
}

#[command]
async fn list_notes(state: State<'_, NotesState>) -> Result<Vec<Note>, String> {
    let notes = state.0.lock().map_err(|e| e.to_string())?;
    Ok(notes.clone())
}
```

Frontend invocation (vanilla TS; same shape in Vue/Svelte/React):

```text
// src/main.ts or a composable
import { invoke } from '@tauri-apps/api/core';

async function addNote(title: string, body: string) {
  const note = await invoke('create_note', { title, body });
  console.log('Created:', note);
}
```

The generated `invoke` function serializes args to JSON, sends them over an internal IPC channel, and deserializes the `Result`. On error it throws a JS `Error` with the Rust `Err` string.

## State: shared mutable data

Use `tauri::State<'_, T>` where `T` implements `Clone + Send + Sync + 'static`. The idiomatic wrapper is `Arc<Mutex<T>>` (or `Arc<RwLock<T>>` for read-heavy workloads). Register with `.manage(NotesState::default())` on the builder.

```rust norun nocheck
use tauri::{Manager, State};
use std::sync::{Arc, Mutex};

struct AppState {
    counter: Arc<Mutex<u32>>,
}

#[command]
async fn increment(state: State<'_, AppState>) -> Result<u32, String> {
    let mut n = state.counter.lock().map_err(|e| e.to_string())?;
    *n += 1;
    Ok(*n)
}

#[command]
async fn read_counter(state: State<'_, AppState>) -> Result<u32, String> {
    let n = state.counter.lock().map_err(|e| e.to_string())?;
    Ok(*n)
}

fn main() {
    tauri::Builder::default()
        .manage(AppState {
            counter: Arc::new(Mutex::new(0)),
        })
        .invoke_handler(tauri::generate_handler![increment, read_counter])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

`State` gives you a reference-counted handle; cloning it is cheap. The `Mutex` guards against concurrent access from multiple command invocations.

## Events: bidirectional messaging

Tauri's event system works both ways: Rust → frontend and frontend → Rust. Use `AppHandle::emit` / `AppHandle::listen` (and the `Window`/`WebviewWindow` variants for scoped events).

### Rust → Frontend

```rust norun nocheck
use tauri::{AppHandle, Emitter, Manager};

#[command]
async fn long_task(app: AppHandle) -> Result<(), String> {
    // Simulate work with progress events
    for i in 1..=5 {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        app.emit("progress", i * 20).map_err(|e| e.to_string())?;
    }
    app.emit("finished", "done").map_err(|e| e.to_string())?;
    Ok(())
}
```

Frontend listener:

```text
import { listen } from '@tauri-apps/api/event';

await listen('progress', (event) => {
  console.log('Progress:', event.payload); // 20, 40, 60, 80, 100
});

await listen('finished', (event) => {
  console.log('Result:', event.payload); // "done"
});
```

### Frontend → Rust

```text
import { emit } from '@tauri-apps/api/event';

await emit('frontend-action', { action: 'save', data: '...' });
```

Rust listener (in `main.rs` or a setup hook):

```rust norun nocheck
use tauri::{Listener, Manager};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let app_handle = app.handle().clone();
            app_handle.listen("frontend-action", move |event| {
                if let Ok(payload) = serde_json::from_str::<serde_json::Value>(event.payload()) {
                    println!("Frontend said: {}", payload);
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

Use `emit_to` / `emit_filter` for window-scoped events; `listen_any` / `once` for one-shot handlers.

## Plugins: official capabilities

Tauri 2 ships functionality as **plugins** behind Cargo features. Each plugin adds a permission entry in `tauri.conf.json` (or `capabilities/*.json`) so the sandbox only grants what you declare.

| Plugin | Feature flag | What it exposes | Typical permission key |
|---|---|---|---|
| `tauri-plugin-shell` | `shell-open`, `shell-command` | `open(url)`, `Command::new("...").spawn()` | `shell:allow-open`, `shell:allow-execute` |
| `tauri-plugin-fs` | `fs` | `readFile`, `writeFile`, `readDir`, `mkdir`, `remove`, `exists` | `fs:allow-read`, `fs:allow-write`, `fs:allow-read-recursive` |
| `tauri-plugin-dialog` | `dialog` | `open`, `save`, `message`, `ask`, `confirm` | `dialog:allow-open`, `dialog:allow-save` |
| `tauri-plugin-http` | `http` | `fetch` from Rust (reqwest-based) | `http:allow-request` |
| `tauri-plugin-updater` | `updater` | Auto-update checks, download, install | `updater:allow-check`, `updater:allow-download` |
| `tauri-plugin-notification` | `notification` | System tray / toast notifications | `notification:allow-send` |
| `tauri-plugin-clipboard-manager` | `clipboard-manager` | `readText`, `writeText`, `readImage`, `writeImage` | `clipboard:allow-read`, `clipboard:allow-write` |
| `tauri-plugin-global-shortcut` | `global-shortcut` | Register OS-level hotkeys | `global-shortcut:allow-register` |
| `tauri-plugin-process` | `process` | `exit`, `restart`, `launch` | `process:allow-exit`, `process:allow-restart` |
| `tauri-plugin-positioner` | `positioner` | Smart window positioning (tray center, cursor, etc.) | — |

Enable a plugin in `Cargo.toml` features, then add its permissions to a capability file (Tauri 2 uses `src-tauri/capabilities/default.json` by default):

```json
{
  "identifier": "default",
  "description": "Default capabilities",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "shell:allow-open",
    "fs:allow-read-text-file",
    "fs:allow-write-text-file",
    "dialog:allow-open",
    "dialog:allow-save",
    "http:allow-request",
    "notification:allow-send",
    "clipboard:allow-read-text",
    "clipboard:allow-write-text"
  ]
}
```

Fine-grained permissions (e.g., `fs:allow-read-text-file` vs `fs:allow-read-recursive`) keep the sandbox tight.

## Window configuration in `tauri.conf.json`

Window properties live under `app.windows[]` (or `tauri.conf.json > windows` in Tauri v1). Key fields:

```json
{
  "app": {
    "windows": [
      {
        "label": "main",
        "title": "My App",
        "width": 1024,
        "height": 768,
        "minWidth": 600,
        "minHeight": 400,
        "maxWidth": 1920,
        "maxHeight": 1080,
        "resizable": true,
        "decorations": true,
        "transparent": false,
        "fullscreen": false,
        "visible": true,
        "center": true,
        "alwaysOnTop": false,
        "skipTaskbar": false
      }
    ]
  }
}
```

- `label` — unique ID; use with `WebviewWindowBuilder` for multi-window apps.
- `transparent: true` + `decorations: false` → custom titlebar / frameless.
- `visible: false` → create hidden, show later via `window.show()`.
- Multi-window: `WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into())).build()` — each window gets its own JS context but shares the Rust backend.

## System tray & menu

Add a tray icon with a context menu using `SystemTrayBuilder`. Handle clicks in `on_tray_icon_event`.

```rust norun nocheck
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{TrayIconBuilder, TrayIconEvent},
    Manager,
};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let show = MenuItem::with_id(app, "show", "Show", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&show, &separator, &quit])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button, .. } = event {
                        if button == tauri::tray::MouseButton::Left {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                    }
                })
                .build(app)?;

            app.on_menu_event(|app, event| {
                match event.id().as_ref() {
                    "quit" => app.exit(0),
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

Left-click the tray icon → show main window. Right-click → context menu with Show / Quit.

## Bundling: installers for every platform

The `bundle` section of `tauri.conf.json` controls output artifacts. Run `cargo tauri build` (release by default) to produce installers.

```json
{
  "bundle": {
    "active": true,
    "targets": "all",
    "identifier": "com.example.myapp",
    "publisher": "Example Corp",
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"],
    "copyright": "© 2025 Example Corp",
    "category": "DeveloperTool",
    "shortDescription": "A tiny Tauri demo",
    "longDescription": "Shows commands, state, events, plugins, tray, and bundling.",
    "deb": {
      "depends": ["libwebkit2gtk-4.1-0", "libayatana-appindicator3-1"],
      "section": "utils"
    },
    "rpm": {
      "depends": ["webkit2gtk4.1", "libayatana-appindicator3-1"],
      "license": "MIT",
      "release": "1"
    },
    "msi": {
      "upgradeCode": "{12345678-1234-1234-1234-123456789012}",
      "wix": {
        "language": "en-US",
        "template": "default.wxs"
      }
    },
    "appimage": {
      "bundleMediaFramework": false
    },
    "dmg": {
      "window": { "width": 540, "height": 380 },
      "contents": [
        { "x": 180, "y": 170, "type": "file" },
        { "x": 360, "y": 170, "type": "link", "path": "/Applications" }
      ]
    },
    "externalBin": [],
    "resources": []
  }
}
```

Outputs (release):
- **Linux**: `.deb`, `.rpm`, `.AppImage` (and `.tar.gz` raw bundle)
- **Windows**: `.msi` (via WiX), `.exe` (NSIS if configured)
- **macOS**: `.dmg`, `.app` (signed/notarized if you provide Apple credentials)

Set `TAURI_SIGNING_*` env vars or use the updater plugin for code signing / notarization automation.

## GUI alternatives: pick your paradigm

| Crate | Paradigm | Best when | Trade-off |
|---|---|---|---|
| **egui** | Immediate mode (Rust-only, no DOM) | Tools, debug UIs, embedded, games | No CSS/layout engine; everything is code |
| **iced** | Elm-like (Model/View/Update) | Cross-platform (WASM + native), pure Rust | Smaller ecosystem; custom widgets need work |
| **slint** | Declarative markup (`.slint` files) + native backend | Product UIs, design-tool workflow, Qt alternative | Proprietary-ish license for some features |
| **dioxus** | Reactive, Virtual DOM in Rust | React devs wanting Rust; WASM + desktop + mobile | Compile times; RSX macro magic |
| **leptos** | Fine-grained reactive + SSR + WASM | Full-stack (SSR + hydration) + desktop via Tauri | Still maturing; complex mental model |
| **tauri** | WebView + any frontend framework | You want web tech (Vue/Svelte/React) + native | WebView quirks per OS; two languages |

:::exercise Add a command that reads a file with tauri-plugin-fs
Create a Tauri command `read_text_file(path: String) -> Result<String, String>` that uses `tauri-plugin-fs` to read a file and return its contents as UTF-8 text. Register the command, add the required permission to `capabilities/default.json`, and show the frontend invocation.

```rust norun nocheck exercise
use tauri::{command, AppHandle};
use tauri_plugin_fs::FileExt;

#[command]
async fn read_text_file(app: AppHandle, path: String) -> Result<String, String> {
    // TODO: use app.fs().read_to_string(&path).await
    unimplemented!()
}
```

```rust norun nocheck solution
use tauri::{command, AppHandle};
use tauri_plugin_fs::FileExt;

#[command]
async fn read_text_file(app: AppHandle, path: String) -> Result<String, String> {
    let content = app
        .fs()
        .read_to_string(&path)
        .await
        .map_err(|e| e.to_string())?;
    Ok(content)
}

// In main.rs:
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![read_text_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// capabilities/default.json add:
// "fs:allow-read-text-file"

// Frontend:
// import { invoke } from '@tauri-apps/api/core';
// const text = await invoke('read_text_file', { path: 'notes/todo.txt' });
```
:::

:::quiz
? What does `tauri::State<'_, T>` require `T` to implement?
+ `Clone + Send + Sync + 'static`
- `Copy + Send + 'static`
- `Serialize + Deserialize + 'static`
> `State` is a cheap cloneable handle; the inner type must be thread-safe and live for the app lifetime.

? Which plugin feature enables `app.fs().read_to_string(...).await`?
+ `fs` on `tauri-plugin-fs`
- `shell-command` on `tauri-plugin-shell`
- `http` on `tauri-plugin-http`
> `tauri_plugin_fs::FileExt` adds `fs()` to `AppHandle`; enable the `fs` feature.

? In `tauri.conf.json`, what does `transparent: true` combined with `decorations: false` produce?
+ A frameless window suitable for custom titlebars
- A window that ignores all mouse events
- A window that renders behind other windows
> Use this pair for custom chrome; you must handle drag regions via CSS `-webkit-app-region: drag`.
:::

:::checklist
- I can scaffold a Tauri 2 project with `cargo tauri init` and explain the `src-tauri/` layout.
- I can write `#[tauri::command]` functions that take arguments, access `State`, and return `Result<T, String>`.
- I can register shared mutable state with `.manage(Arc<Mutex<T>>)` and mutate it safely from commands.
- I can emit events from Rust to the frontend and listen for frontend events in Rust.
- I can enable plugins via Cargo features, add their permissions to a capability file, and use them in commands.
- I can configure window properties in `tauri.conf.json` and create additional windows with `WebviewWindowBuilder`.
- I can add a system tray icon with a context menu and handle click events.
- I can configure `bundle` settings and run `cargo tauri build` to produce platform installers.
:::