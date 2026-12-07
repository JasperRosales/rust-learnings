---
title: Web development
summary: The main Rust web frameworks, what they have in common, and how a request flows through routing, extractors, handlers and middleware. Axum in depth, with Actix Web, Rocket, Loco and Leptos for comparison.
nodes: Web Development | Axum | Actix | Rocket | Leptos | Loco
---

Rust web servers are fast, use little memory and, thanks to the type system, catch many bugs (a handler expecting JSON it never gets, a missing route parameter) at compile time. The ecosystem has settled on a few mature frameworks.

| Framework | Style | Runtime | Pick it when |
|---|---|---|---|
| **Axum** | Small, modular, built on `tower` middleware and `hyper` | Tokio | The default choice for new APIs; integrates with the whole Tokio stack |
| **Actix Web** | Mature, very fast, its own actor-inspired runtime on top of Tokio | Tokio (actix-rt) | You want batteries included and top benchmark numbers |
| **Rocket** | Macro-heavy, very ergonomic, strong request guards | Tokio | Readability and conventions matter more than flexibility |
| **Loco** | "Rails for Rust": generators, ORM (SeaORM), jobs, mailers | Tokio + Axum | Full-stack apps with conventions and scaffolding |
| **Leptos** | Full-stack reactive UI, server functions, SSR + WASM | Tokio + WASM | Building the front end in Rust too |

## The shared shape: request in, response out

Every framework does the same five things. Here they are in plain Rust (runnable), so the framework code afterwards is easy to read:

```rust
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// 1. A request, already parsed from the socket
struct Request {
    method: &'static str,
    path: String,
    body: String,
}

// 2. Typed data the handlers work with
#[derive(Deserialize)]
struct NewNote {
    text: String,
}

#[derive(Serialize, Clone)]
struct Note {
    id: u32,
    text: String,
}

// 3. Shared application state
#[derive(Default)]
struct AppState {
    notes: HashMap<u32, Note>,
    next_id: u32,
}

// 4. Handlers: plain functions from typed input to a response
fn create_note(state: &mut AppState, input: NewNote) -> (u16, String) {
    state.next_id += 1;
    let note = Note { id: state.next_id, text: input.text };
    state.notes.insert(note.id, note.clone());
    (201, serde_json::to_string(&note).unwrap())
}

fn get_note(state: &AppState, id: u32) -> (u16, String) {
    match state.notes.get(&id) {
        Some(n) => (200, serde_json::to_string(n).unwrap()),
        None => (404, r#"{"error":"not found"}"#.into()),
    }
}

// 5. Routing + extraction: match the path, parse params and body, call a handler
fn route(state: &mut AppState, req: Request) -> (u16, String) {
    let parts: Vec<&str> = req.path.trim_matches('/').split('/').collect();
    match (req.method, parts.as_slice()) {
        ("POST", ["notes"]) => match serde_json::from_str::<NewNote>(&req.body) {
            Ok(input) => create_note(state, input),
            Err(e) => (422, format!(r#"{{"error":"{e}"}}"#)),
        },
        ("GET", ["notes", id]) => match id.parse() {
            Ok(id) => get_note(state, id),
            Err(_) => (400, r#"{"error":"id must be a number"}"#.into()),
        },
        _ => (404, r#"{"error":"no route"}"#.into()),
    }
}

fn main() {
    let mut state = AppState::default();
    let requests = [
        Request { method: "POST", path: "/notes".into(), body: r#"{"text":"learn axum"}"#.into() },
        Request { method: "GET", path: "/notes/1".into(), body: String::new() },
        Request { method: "GET", path: "/notes/abc".into(), body: String::new() },
        Request { method: "POST", path: "/notes".into(), body: r#"{"txt":"typo"}"#.into() },
    ];
    for r in requests {
        let line = format!("{} {}", r.method, r.path);
        let (status, body) = route(&mut state, r);
        println!("{line:16} -> {status} {body}");
    }
}
```

## The same API in Axum

In Axum, **extractors** (`State`, `Path`, `Json`, `Query`, headers...) are function arguments. Axum parses them for you and rejects the request with a proper status code if parsing fails, so your handler only runs with valid, typed data.

```rust norun nocheck
use axum::{
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::Mutex;

#[derive(Deserialize)]
struct NewNote { text: String }

#[derive(Serialize, Clone)]
struct Note { id: u32, text: String }

#[derive(Default)]
struct Db { notes: HashMap<u32, Note>, next_id: u32 }

type AppState = Arc<Mutex<Db>>;

async fn create_note(State(db): State<AppState>, Json(input): Json<NewNote>) -> (StatusCode, Json<Note>) {
    let mut db = db.lock().await;
    db.next_id += 1;
    let note = Note { id: db.next_id, text: input.text };
    db.notes.insert(note.id, note.clone());
    (StatusCode::CREATED, Json(note))
}

async fn get_note(State(db): State<AppState>, Path(id): Path<u32>) -> Result<Json<Note>, StatusCode> {
    db.lock().await.notes.get(&id).cloned().map(Json).ok_or(StatusCode::NOT_FOUND)
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/notes", post(create_note))
        .route("/notes/{id}", get(get_note))
        .with_state(AppState::default());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

```bash
$ curl -X POST localhost:3000/notes -H 'content-type: application/json' -d '{"text":"hi"}'
{"id":1,"text":"hi"}
$ curl localhost:3000/notes/1
{"id":1,"text":"hi"}
```

## Actix Web and Rocket, side by side

```rust norun nocheck
// Actix Web
use actix_web::{get, web, App, HttpServer, Responder};

#[get("/hello/{name}")]
async fn hello(name: web::Path<String>) -> impl Responder {
    format!("hello {name}")
}

#[actix_web::main]
async fn main() -> std::io::Result<()> {
    HttpServer::new(|| App::new().service(hello)).bind(("127.0.0.1", 8080))?.run().await
}
```

```rust norun nocheck
// Rocket
#[macro_use] extern crate rocket;

#[get("/hello/<name>")]
fn hello(name: &str) -> String {
    format!("hello {name}")
}

#[launch]
fn rocket() -> _ {
    rocket::build().mount("/", routes![hello])
}
```

## Middleware

Cross-cutting concerns (logging, timeouts, compression, CORS, auth) wrap the whole router. Axum reuses the `tower` ecosystem, so `tower-http` layers work with any tower-based server:

```rust norun nocheck
use std::time::Duration;
use tower_http::{cors::CorsLayer, timeout::TimeoutLayer, trace::TraceLayer};

let app = Router::new()
    .route("/notes", post(create_note))
    .layer(TraceLayer::new_for_http())                      // log every request
    .layer(TimeoutLayer::new(Duration::from_secs(10)))      // 408 after 10 s
    .layer(CorsLayer::permissive());
```

## The rest of a web stack

| Need | Common crates |
|---|---|
| Database | `sqlx`, `diesel`, `sea-orm` (see the Database lesson) |
| Templates | `askama` (compile-time checked), `minijinja`, `maud` |
| Auth | `jsonwebtoken`, `argon2` for passwords, `axum-login`, `oauth2` |
| Validation | `validator`, `garde` |
| WebSockets | `axum::extract::ws`, `tokio-tungstenite` |
| Observability | `tracing`, `tracing-subscriber`, `opentelemetry` |

:::help
The networking track builds an HTTP server **from raw TCP sockets** before using any framework. Doing it once makes everything a framework does for you obvious.
:::

:::quiz
? In Axum, what is an extractor such as `Json<T>` or `Path<u32>`?
+ A handler argument that Axum fills by parsing the request, rejecting it if parsing fails
- A middleware that logs requests
- A macro that generates routes
> Extractors move parsing and validation out of your handler.

? Which framework is built on the `tower` middleware ecosystem?
+ Axum
- Rocket
- Leptos
> Any `tower` layer (timeouts, tracing, CORS) plugs straight into an Axum router.

? What does Leptos add that Axum does not?
- A faster HTTP parser
+ A reactive front-end framework compiled to WebAssembly, with server functions
- Database migrations
> Leptos is for full-stack apps where the UI is also written in Rust.
:::

:::checklist
- I can name the main Rust web frameworks and when to pick each
- I can describe routing, extraction, handlers, state and middleware
- I can read an Axum app with `Router`, `State`, `Path` and `Json`
- I know which crates fill in templates, auth, databases and observability
:::
