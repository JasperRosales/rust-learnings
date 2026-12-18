---
title: Axum: web servers
summary: Axum in depth: route syntax, extractors, state, responses and error handling, middleware with tower-http, nested routers, graceful shutdown and WebSockets.
nodes: Axum | Web Development
---

**Axum** is the web framework of the Tokio stack: **hyper** parses HTTP, **tower** provides the middleware, and axum itself is a thin layer that turns plain async functions into handlers. There are no handler macros — a handler is just `async fn` whose arguments are **extractors** and whose return type implements **`IntoResponse`**. That makes axum apps read like ordinary Rust and compose with the whole tower ecosystem.

The [Web development](#/learn/eco-web) lesson compared frameworks; this one goes deep on the one you will actually use.

| Piece | What it is |
|---|---|
| `Router` | Matches method + path, dispatches to handlers; implements tower's `Service` |
| Handler | Plain `async fn`, no macro, no trait to implement |
| Extractor | A handler argument (`Path`, `Query`, `Json`, `State`, ...) axum fills from the request |
| `IntoResponse` | Anything convertible into an HTTP response: `String`, `Json<T>`, tuples, your types |
| Layer | A tower/tower-http middleware wrapped around routes |
| `axum::serve` | Drives the router on a `TcpListener` |

## A first server

```rust norun
use axum::{routing::get, Router};

#[tokio::main]
async fn main() {
    let app = Router::new().route("/", get(|| async { "hello from axum" }));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

A `Router` is a value; you build it, then hand it to **`axum::serve`** together with a bound **`tokio::net::TcpListener`** (axum 0.8 binds the listener yourself, which is how you control the port). `.await.unwrap()` on `serve` runs forever — every request goes through the router to a handler and back.

:::note
Route syntax changed in axum 0.8: parameters use braces, `"/users/{id}"`, wildcards `"/files/{*path}"`. The old `"/users/:id"` and `"/files/*path"` syntax from 0.7 no longer compiles.
:::

## A complete JSON API

Here is a small notes API with shared state, method routing (`post(...).get(...)` on one path) and typed errors:

```rust norun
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

// what .with_state receives; Clone so every request gets a handle
#[derive(Clone, Default)]
struct AppState(Arc<Mutex<Db>>);

async fn create_note(
    State(state): State<AppState>,
    Json(input): Json<NewNote>,
) -> (StatusCode, Json<Note>) {
    let mut db = state.0.lock().await;
    db.next_id += 1;
    let note = Note { id: db.next_id, text: input.text };
    db.notes.insert(note.id, note.clone());
    (StatusCode::CREATED, Json(note))
}

async fn list_notes(State(state): State<AppState>) -> Json<Vec<Note>> {
    let db = state.0.lock().await;
    Json(db.notes.values().cloned().collect())
}

async fn get_note(
    State(state): State<AppState>,
    Path(id): Path<u32>,
) -> Result<Json<Note>, StatusCode> {
    let db = state.0.lock().await;
    db.notes.get(&id).cloned().map(Json).ok_or(StatusCode::NOT_FOUND)
}

async fn delete_note(State(state): State<AppState>, Path(id): Path<u32>) -> StatusCode {
    match state.0.lock().await.notes.remove(&id) {
        Some(_) => StatusCode::NO_CONTENT,
        None => StatusCode::NOT_FOUND,
    }
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/notes", post(create_note).get(list_notes))
        .route("/notes/{id}", get(get_note).delete(delete_note))
        .with_state(AppState::default());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

Run it and talk to it with curl:

```bash
$ curl -X POST localhost:3000/notes -H 'content-type: application/json' -d '{"text":"learn axum"}'
{"id":1,"text":"learn axum"}
$ curl localhost:3000/notes/1
{"id":1,"text":"learn axum"}
$ curl -X DELETE localhost:3000/notes/1 -i -s | head -1
HTTP/1.1 204 No Content
```

Everything below breaks this down. The rest of the lesson proves each claim with tests — no server, no sockets: the tests build a `Router` and call it with **`tower::ServiceExt::oneshot`**, which feeds one request through the service in-process and hands back the response.

## Extractors

Extractors are the trailing handler arguments. Most (`Path`, `Query`, `State`, headers, `Option<T>`) implement `FromRequestParts` and can appear in any order; at most **one** extractor consumes the body (`Json`, `String`, `Bytes`, `Request`), it implements `FromRequest`, and it must be the **last** argument. Axum runs extractors before your handler and rejects the request with the right status code when they fail — the handler only ever sees parsed, typed data.

| Extractor | Reads | Rejects with |
|---|---|---|
| `Path<T>` | Route parameters | 400 when they do not parse into `T` |
| `Query<T>` | The query string | 400 when missing or malformed for `T` |
| `Json<T>` | The body, `content-type: application/json` | 415 wrong content-type, 422 bad JSON |
| `State<S>` | The value given to `.with_state` | never — checked at compile time |
| `String` / `Bytes` | The raw body | — |
| `Request` | The whole request (e.g. for streaming) | — |

### Path: braces and tuples

```rust
use axum::{body::Body, extract::{Path, Request}, http::StatusCode, routing::get, Router};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn hi(Path(name): Path<String>) -> String {
    format!("hi {name}")
}

// two params: destructure the tuple
async fn post_page(Path((year, slug)): Path<(u32, String)>) -> String {
    format!("{slug} ({year})")
}

#[tokio::test]
async fn path_params() {
    let app = Router::new()
        .route("/hi/{name}", get(hi))
        .route("/posts/{year}/{slug}", get(post_page));

    let res = app
        .clone()
        .oneshot(Request::builder().uri("/hi/ada").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"hi ada");

    let res = app
        .clone()
        .oneshot(Request::builder().uri("/posts/2026/axum-08").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"axum-08 (2026)");

    // "abc" does not parse as u32: rejected before the handler runs
    let res = app
        .oneshot(Request::builder().uri("/posts/abc/axum-08").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);
}
```

The last assertion is the point of typed extraction: a non-numeric `{year}` never reaches `post_page`; axum answers 400 Bad Request itself.

### Query and the Option extractor

```rust
use axum::{
    body::Body,
    extract::{Query, rejection::QueryRejection, Request},
    http::StatusCode,
    routing::get,
    Router,
};
use http_body_util::BodyExt;
use serde::Deserialize;
use tower::ServiceExt;

#[derive(Deserialize)]
struct Search {
    q: String,
    limit: Option<u32>, // ?limit= is optional inside the struct
}

async fn search(Query(params): Query<Search>) -> String {
    format!("q={} limit={}", params.q, params.limit.unwrap_or(10))
}

// Result<Query<T>, QueryRejection>: keep the rejection instead of a 400
async fn maybe_search(params: Result<Query<Search>, QueryRejection>) -> String {
    match params {
        Ok(Query(p)) => format!("q={} limit={}", p.q, p.limit.unwrap_or(10)),
        Err(_) => "no query string".to_string(),
    }
}

#[tokio::test]
async fn query_extractors() {
    let app = Router::new()
        .route("/search", get(search))
        .route("/maybe", get(maybe_search));

    let res = app
        .clone()
        .oneshot(Request::builder().uri("/search?q=axum&limit=3").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"q=axum limit=3");

    // `q` is required: a bare /search is a 400
    let res = app
        .clone()
        .oneshot(Request::builder().uri("/search").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::BAD_REQUEST);

    // the Result wrapper lets us handle the rejection ourselves
    let res = app
        .oneshot(Request::builder().uri("/maybe").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"no query string");
}
```

:::note
In axum 0.8, `Option<T>` only works as an extractor when `T` implements the `OptionalFromRequestParts` trait. `Query` does implement it, but `Option<Query<T>>` does not directly implement `FromRequestParts` in 0.8 — use `Result<Query<T>, QueryRejection>` instead to catch the rejection. The `Result<T, T::Rejection>` form works for every extractor and is the recommended pattern for custom error handling.
:::

### Json: bodies and their rejection codes

```rust
use axum::{
    body::Body,
    extract::{rejection::JsonRejection, Request},
    http::{header, StatusCode},
    routing::post,
    Json, Router,
};
use http_body_util::BodyExt;
use serde::Deserialize;
use tower::ServiceExt;

#[derive(Deserialize)]
struct Echo { text: String }

// Result<Json<T>, JsonRejection>: keep the rejection instead of a canned response
async fn echo(payload: Result<Json<Echo>, JsonRejection>) -> (StatusCode, String) {
    match payload {
        Ok(Json(e)) => (StatusCode::OK, e.text),
        Err(rej) => (rej.status(), rej.body_text()),
    }
}

#[tokio::test]
async fn json_bodies_and_rejections() {
    let app = Router::new().route("/echo", post(echo));

    let ok = Request::builder()
        .method("POST")
        .uri("/echo")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"text":"hello"}"#))
        .unwrap();
    let res = app.clone().oneshot(ok).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"hello");

    // valid syntax, wrong shape: the JSON doesn't deserialize into Echo
    let bad = Request::builder()
        .method("POST")
        .uri("/echo")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"txt":"typo"}"#))
        .unwrap();
    let res = app.clone().oneshot(bad).await.unwrap();
    assert_eq!(res.status(), StatusCode::UNPROCESSABLE_ENTITY);

    // no content-type header: 415 before the body is even parsed
    let no_ct = Request::builder()
        .method("POST")
        .uri("/echo")
        .body(Body::from(r#"{"text":"hello"}"#))
        .unwrap();
    let res = app.oneshot(no_ct).await.unwrap();
    assert_eq!(res.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
}
```

Two status codes to memorize: **415 Unsupported Media Type** when `content-type: application/json` is missing, **422 Unprocessable Entity** when the body is JSON that does not deserialize into your type. Without the `Result` wrapper axum returns those codes itself with a plain-text explanation; with it, `rej.status()` and `rej.body_text()` let you reshape the error (into JSON, for example).

### State

`.with_state(state)` attaches a value to the router; every handler whose signature contains `State<S>` receives a clone of it. State is how you share a database pool, config or a counter across requests — there is exactly one instance, not one per request:

```rust
use axum::{body::Body, extract::{Request, State}, http::StatusCode, routing::get, Router};
use http_body_util::BodyExt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use tower::ServiceExt;

async fn hits(State(counter): State<Arc<AtomicU32>>) -> String {
    let n = counter.fetch_add(1, Ordering::SeqCst) + 1;
    format!("hit {n}")
}

#[tokio::test]
async fn state_is_shared() {
    let app = Router::new()
        .route("/hits", get(hits))
        .with_state(Arc::new(AtomicU32::new(0)));

    for expected in ["hit 1", "hit 2", "hit 3"] {
        let res = app
            .clone()
            .oneshot(Request::builder().uri("/hits").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        assert_eq!(&body[..], expected.as_bytes());
    }
}
```

The state type must match the router's exactly — a `Router<Arc<AtomicU32>>` becomes a plain `Router` (ready to serve) once `.with_state` is called. Add the routes first, call `.with_state` last.

:::warning
A type error in a handler signature surfaces as a wall of "the trait bound ... is not satisfied" at the `.route(...)` call, far from the culprit. Annotate handlers with **`#[axum::debug_handler]`** while developing — it is on by default (the `macros` feature) and turns that into a message naming the exact argument that is wrong, e.g. "*`Path<u32>` can't be extracted after the body extractor; move it before the `Json<T>` argument*". Remove the attribute when the code compiles.
:::

```rust norun nocheck
use axum::extract::Path;

// Annotate while developing; the compiler then tells you which argument
// is wrong instead of dumping trait-bound soup on the .route() call.
#[axum::debug_handler]
async fn greeting(Path(name): Path<String>) -> String {
    format!("hello {name}")
}
```

## Responses and error handling

Anything implementing **`IntoResponse`** can be a handler's return type: `&'static str`, `String`, `Json<T>`, `StatusCode`, and tuples of up to 16 of these — `(StatusCode, T)`, `([(HeaderName, value); N], T)`, `(StatusCode, headers, T)`. `Result<T, E>` works when both sides implement `IntoResponse`, which is the idiomatic place for a custom error enum:

```rust
use axum::{
    body::Body,
    extract::{Path, Request},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use http_body_util::BodyExt;
use serde_json::json;
use tower::ServiceExt;

enum AppError {
    NotFound(String),
    BadRequest(String),
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            AppError::NotFound(what) => (StatusCode::NOT_FOUND, format!("{what} not found")),
            AppError::BadRequest(m) => (StatusCode::BAD_REQUEST, m),
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}

async fn get_user(Path(id): Path<u32>) -> Result<String, AppError> {
    match id {
        1 => Ok("ada".to_string()),
        _ => Err(AppError::NotFound(format!("user {id}"))),
    }
}

async fn csv() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/csv; charset=utf-8")], "name,score\nada,99\n")
}

#[tokio::test]
async fn error_and_header_responses() {
    let app = Router::new()
        .route("/users/{id}", get(get_user))
        .route("/report.csv", get(csv));

    let res = app
        .clone()
        .oneshot(Request::builder().uri("/users/1").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"ada");

    let res = app
        .clone()
        .oneshot(Request::builder().uri("/users/7").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert!(String::from_utf8_lossy(&body).contains(r#""error":"user 7 not found""#));

    // custom headers via the tuple form
    let res = app
        .oneshot(Request::builder().uri("/report.csv").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers().get(header::CONTENT_TYPE).unwrap(),
        "text/csv; charset=utf-8"
    );
}
```

The `AppError` pattern scales: give it a variant per failure mode (including one wrapping `sqlx::Error` or `anyhow::Error`), map each to a status plus a JSON body, and handlers just return `Result<_, AppError>` — with `?` converting errors on the way out.

## Middleware

Cross-cutting concerns (logging, CORS, timeouts, auth) are tower **layers**. Two ways to write your own: `middleware::from_fn` for plain async functions, and `.layer(...)` with tower-http's ready-made layers for the common ones.

```rust
use axum::{body::Body, extract::Request, http::StatusCode, middleware::{self, Next}, response::Response, routing::get, Router};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn add_request_id(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    res.headers_mut().insert("x-request-id", "req-42".parse().unwrap());
    res
}

async fn whoami() -> &'static str {
    "handler"
}

#[tokio::test]
async fn middleware_adds_header() {
    let app = Router::new()
        .route("/whoami", get(whoami))
        .layer(middleware::from_fn(add_request_id));

    let res = app
        .oneshot(Request::builder().uri("/whoami").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(res.headers().get("x-request-id").unwrap(), "req-42");
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"handler");
}
```

A `from_fn` middleware receives the request and a `Next`; code **before** `next.run(req).await` sees the request (auth, rewriting), code **after** sees the response (adding headers). `.layer()` applies to all routes added **before** the call — so add routes first, layers last. When you stack layers, the one added later wraps the earlier ones and is **outermost**:

```rust
use axum::{body::Body, extract::Request, middleware::{self, Next}, response::Response, routing::get, Router};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn mark_a(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let prev = res.headers().get("x-order").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    res.headers_mut().insert("x-order", format!("{prev}A").parse().unwrap());
    res
}

async fn mark_b(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let prev = res.headers().get("x-order").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    res.headers_mut().insert("x-order", format!("{prev}B").parse().unwrap());
    res
}

#[tokio::test]
async fn later_layers_are_outer() {
    let app = Router::new()
        .route("/ping", get(|| async { "pong" }))
        .layer(middleware::from_fn(mark_a)) // inner: touches the response first
        .layer(middleware::from_fn(mark_b)); // outer: touches it last

    let res = app
        .oneshot(Request::builder().uri("/ping").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.headers().get("x-order").unwrap(), "AB");
}
```

The request passes outer → inner → handler, and the response comes back inner → outer, so `mark_a` appends its `A` before `mark_b` appends its `B`. Had `mark_b` been the inner layer, the header would read `BA`.

tower-http gives you the production staples without writing any of this:

```rust norun
use axum::{routing::get, Router};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/notes", get(|| async { "notes" }))
        .layer(TraceLayer::new_for_http()) // a tracing span per request
        .layer(CorsLayer::permissive());   // Access-Control-Allow-*: *

    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

Other useful tower-http layers: `TimeoutLayer` (408 on slow handlers), `CompressionLayer`, `RequestDecompressionLayer`, `SetSensitiveHeadersLayer`. With `TraceLayer` set up like above, `tracing_subscriber` picks up one span per request with method, path and status.

## Routers: nest, merge, fallback

Big apps split into sub-routers. **`.nest(prefix, router)`** mounts one router under a path prefix, **`.merge(other)`** flattens two routers into one, and **`.fallback(handler)`** replaces the default response for unmatched paths (a bare 404) with your own:

```rust
use axum::{body::Body, extract::Request, http::StatusCode, routing::get, Router};
use http_body_util::BodyExt;
use tower::ServiceExt;

async fn users() -> &'static str { r#"["ada"]"# }
async fn health() -> &'static str { "ok" }

#[tokio::test]
async fn nested_merged_and_fallback() {
    let api = Router::new().route("/users", get(users));
    let ops = Router::new().route("/health", get(health));

    let app = Router::new()
        .nest("/api", api)
        .merge(ops)
        .fallback(|| async { (StatusCode::NOT_FOUND, "no route") });

    // nested: /api/users
    let res = app
        .clone()
        .oneshot(Request::builder().uri("/api/users").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // merged: /health
    let res = app
        .clone()
        .oneshot(Request::builder().uri("/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);

    // POST to a GET-only route: 405, not the fallback
    let res = app
        .clone()
        .oneshot(Request::builder().method("POST").uri("/health").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);

    // unknown path: the fallback, 404 with its body
    let res = app
        .clone()
        .oneshot(Request::builder().uri("/nope").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::NOT_FOUND);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], b"no route");
}
```

A method the path knows but the route does not register is a **405 Method Not Allowed**; only unknown *paths* reach the fallback. The default fallback returns a bare 404; a custom fallback returns exactly the status and body your handler produces — hence the explicit `(StatusCode::NOT_FOUND, "no route")` above. Nested routers compose cleanly — each module can own its `Router`, state included, and `main` glues them together.

## Serving and graceful shutdown

`axum::serve` returns a server you can attach **`with_graceful_shutdown`** to: it takes a future, and when that future completes the server stops accepting connections but finishes the requests already in flight:

```rust norun
use axum::{routing::get, Router};

#[tokio::main]
async fn main() {
    let app = Router::new().route("/", get(|| async { "ok" }));

    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
    println!("listening on {}", listener.local_addr().unwrap());

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .unwrap();
}

// resolves when the process receives SIGINT (Ctrl+C)
async fn shutdown_signal() {
    tokio::signal::ctrl_c().await.unwrap();
    println!("Ctrl+C received, draining in-flight requests");
}
```

In tests and local runs, `axum::serve` never appears — build the `Router` and call it directly with `oneshot`, which is faster and needs no ports.

## WebSockets

Axum upgrades a route to a WebSocket connection with the `ws` feature (`axum = { version = "0.8", features = ["ws"] }`). The handler receives a `WebSocketUpgrade` extractor and hands it a socket-handling future:

```rust norun nocheck
use axum::{
    extract::ws::{Message, WebSocket, WebSocketUpgrade},
    response::IntoResponse,
    routing::get,
    Router,
};

async fn ws_handler(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(echo_socket)
}

async fn echo_socket(mut socket: WebSocket) {
    while let Some(Ok(msg)) = socket.recv().await {
        if let Message::Text(text) = msg {
            let reply = Message::Text(format!("echo: {text}").into());
            if socket.send(reply).await.is_err() {
                break; // client went away
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let app = Router::new().route("/ws", get(ws_handler));
    let listener = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
    axum::serve(listener, app).await.unwrap();
}
```

`socket.recv()` yields `None` when the client disconnects, so the loop ends cleanly. `Message::Text` holds a `Utf8Bytes` (`.into()` from a `String`), and there are `Binary`, `Ping`, `Pong` and `Close` variants for the rest of the protocol.

## When to reach for alternatives

Axum is the default choice for new APIs, but not the only one. Reach for **Actix Web** when you want batteries-included extractors and the top raw-throughput benchmarks, or **Rocket** when macro-driven ergonomics and convention over configuration matter more than tower composability. If you need control below the framework level (custom protocols, extreme request steering), drop to **hyper** directly — axum is a layer over it, so nothing you learned here is wasted.

:::exercise Shout service
Build a "shout" service: `POST /shout` with JSON `{"text":"..."}` answers `200` with `{"text":"..."}` where the text is uppercased. A bad request — for example no `content-type: application/json` header — gets the extractor rejection's status code and its message as the body.

1. Write the `shout` handler taking `Result<Json<Shout>, JsonRejection>`.
2. Build a `Router` with `POST /shout`.
3. In `main`, drive the router with `tower::ServiceExt::oneshot` and assert: `{"text":"hi"}` with the JSON content-type gives `200` and `{"text":"HI"}`; the same body without the content-type header gives `415`.

```rust exercise norun
use axum::{
    extract::rejection::JsonRejection,
    http::{header, Request, StatusCode},
    routing::post,
    Json, Router,
};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use tower::ServiceExt;

#[derive(Deserialize, Serialize)]
struct Shout {
    text: String,
}

#[tokio::main]
async fn main() {
    // TODO: the handler, the router, and the two oneshot assertions
}
```

```rust norun solution
use axum::{
    body::Body,
    extract::rejection::JsonRejection,
    http::{header, Request, StatusCode},
    routing::post,
    Json, Router,
};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use tower::ServiceExt;

#[derive(Deserialize, Serialize)]
struct Shout {
    text: String,
}

async fn shout(payload: Result<Json<Shout>, JsonRejection>) -> (StatusCode, Json<Shout>) {
    match payload {
        Ok(Json(s)) => (StatusCode::OK, Json(Shout { text: s.text.to_uppercase() })),
        Err(rej) => (rej.status(), Json(Shout { text: rej.body_text() })),
    }
}

#[tokio::main]
async fn main() {
    let app = Router::new().route("/shout", post(shout));

    let ok = Request::builder()
        .method("POST")
        .uri("/shout")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(r#"{"text":"hi"}"#))
        .unwrap();
    let res = app.clone().oneshot(ok).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(&body[..], br#"{"text":"HI"}"#);

    let no_ct = Request::builder()
        .method("POST")
        .uri("/shout")
        .body(Body::from(r#"{"text":"hi"}"#))
        .unwrap();
    let res = app.oneshot(no_ct).await.unwrap();
    assert_eq!(res.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    println!("shout service works");
}
```
:::

:::quiz
? Where does the body extractor (like `Json<T>`) go in a handler signature?
+ Last argument, and at most one per handler
- Any argument position, as many as you like
- First argument, before `State`
> Part extractors (`Path`, `Query`, `State`) can appear in any order; the one body extractor must be the trailing argument.

? A client POSTs to a `Json<T>` handler without a `content-type: application/json` header. What happens?
+ Axum rejects the request with 415 Unsupported Media Type
- The handler runs and gets an empty body
- The connection is dropped
> 415 for the wrong/missing content-type; JSON that fails to deserialize into `T` is a 422.

? In axum 0.8, what does a `.layer(...)` call apply to?
+ The routes added before it; layers added later wrap the earlier ones and are outermost
- The routes added after it
- Only routers created with `nest`
> Add routes first, layers last — and remember outer layers see the request first, the response last.
:::

:::checklist
- I can build a `Router` with `{param}` routes, method routers and a fallback
- I can extract `Path`, `Query`, `Json` and `State`, and know the 400/415/422 rejection codes
- I can return rich responses with `IntoResponse` tuples and a custom error enum
- I can write middleware with `middleware::from_fn` and reason about layer ordering
- I can serve with `axum::serve`, add graceful shutdown, and test routers with `oneshot`
:::
