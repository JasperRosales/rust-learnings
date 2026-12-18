---
title: Reqwest: HTTP client
summary: The ergonomic async HTTP client for Rust — Client, RequestBuilder, error handling, response handling, and TLS choices.
nodes: Reqwest | HTTP Client | Web Development
---

**Reqwest** is the de facto standard async HTTP client in the Rust ecosystem. It handles connection pooling, TLS (via rustls or native-tls), automatic decompression, cookies, and multipart — all behind a `Client` that you construct once and reuse.

## Feature flags

Reqwest is built from feature flags. The checker and Playground use `version = "0.12", default-features = false, features = ["json", "rustls-tls"]` — everything below works with that set. For production, enable only what you need:

| Feature | Purpose | Default? |
|---|---|---|
| `rustls-tls` | TLS via rustls (pure-Rust) | no (choose one TLS backend) |
| `native-tls` | TLS via platform native (SChannel, Secure Transport, OpenSSL) | no |
| `blocking` | Synchronous `reqwest::blocking::Client` | no |
| `json` | `.json()` on requests and responses (serde) | no |
| `form` | `.form()` for `application/x-www-form-urlencoded` | no |
| `multipart` | `reqwest::multipart::Form` for file uploads | no |
| `stream` | `.bytes_stream()` / `.chunk()` on `Response` | no |
| `socks` | SOCKS proxy support | no |
| `gzip` | Automatic gzip decompression | yes |
| `brotli` | Automatic brotli decompression | yes |
| `cookies` | Cookie store (`reqwest::cookie_store`) | no |
| `trust-dns` | Async DNS resolution via trust-dns | no |

:::note
Pick **one** TLS backend. `rustls-tls` gives a single, auditable dependency tree; `native-tls` may be required for FIPS or corporate CA stores.
:::

## Client vs one-off

`reqwest::get("...")` and friends create a temporary `Client` internally — no connection pooling, no config reuse. For any real workload, **build one `Client` and reuse it**:

```rust
use reqwest::Client;
use std::time::Duration;

#[tokio::main]
async fn main() {
    let client = Client::builder()
        .pool_max_idle_per_host(20)        // keep up to 20 idle conns/host
        .pool_idle_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(10))  // total request timeout
        .connect_timeout(Duration::from_secs(3))
        .user_agent("my-app/1.0")
        .build()
        .unwrap();

    // reuse `client` everywhere — cheap clone (Arc inside)
    // tokio::spawn(fetch(client.clone()));
    // tokio::spawn(fetch(client.clone()));
}
```

The internal `HttpConnector` pool reuses connections across requests, honors HTTP/2 multiplexing, and enforces the idle/max settings above.

## RequestBuilder in depth

`Client::get`, `post`, `put`, `delete`, `head`, `patch`, and `request(method, url)` all return a **`RequestBuilder`** — a fluent chain you can inspect with `.build()` before sending.

```rust
use reqwest::{Client, Method};
use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
struct Login<'a> { user: &'a str, password: &'a str }

#[tokio::test]
async fn request_builder_in_depth() {
    let client = Client::new();

    let req = client
        .post("https://api.example.com/v1/login")
        .query(&[("device", "cli"), ("v", "2")])
        .header("x-trace-id", "abc-123")
        .bearer_auth("tok.en")
        .json(&Login { user: "ada", password: "hunter2" })
        .build()
        .unwrap();

    assert_eq!(req.method(), Method::POST);
    assert_eq!(req.url().as_str(), "https://api.example.com/v1/login?device=cli&v=2");
    assert_eq!(req.headers().get("x-trace-id").unwrap(), "abc-123");
    assert_eq!(req.headers().get(reqwest::header::AUTHORIZATION).unwrap(), "Bearer tok.en");
    assert_eq!(req.headers().get(reqwest::header::CONTENT_TYPE).unwrap(), "application/json");

    // basic_auth appends — does NOT replace a prior Authorization header
    let req = client
        .get("https://api.example.com/v1/me")
        .bearer_auth("ignored")
        .basic_auth("ada", Some("hunter2"))
        .build()
        .unwrap();
    let auths: Vec<_> = req.headers().get_all(reqwest::header::AUTHORIZATION)
        .iter().map(|v| v.to_str().unwrap()).collect();
    assert_eq!(auths, ["Bearer ignored", "Basic YWRhOmh1bnRlcjI="]);

    // explicit method override
    let req = client
        .request(Method::PATCH, "https://api.example.com/v1/notes/7")
        .body("partial update".to_string())
        .build()
        .unwrap();
    assert_eq!(req.method(), Method::PATCH);
    assert_eq!(req.url().path(), "/v1/notes/7");
}
```

**Key methods:**

| Method | Effect |
|---|---|
| `.query(&[(&str, &str)])` | Appends `?k=v&k2=v2`, percent-encoded |
| `.header(k, v)` / `.headers(HeaderMap)` | Appends (duplicates allowed) |
| `.bearer_auth(token)` | Appends `Authorization: Bearer …` |
| `.basic_auth(user, pass)` | Appends `Authorization: Basic …` |
| `.json(&T)` | Sets `Content-Type: application/json`, serializes body |
| `.form(&T)` | Sets `Content-Type: application/x-www-form-urlencoded` |
| `.body(bytes)` / `.body(String)` | Raw body; you set `Content-Type` yourself |
| `.build()` | Returns `Result<Request, Error>` — inspect without sending |

`default_headers` and `user_agent` from `ClientBuilder` are **merged at send time**; they are not visible on a `Request` returned by `.build()`.

## Error handling

`reqwest::Error` is the single error type. It carries **kind predicates** and context:

```rust
use std::error::Error as _;

#[tokio::test]
async fn builder_errors() {
    let client = reqwest::Client::new();

    // invalid URL at build time
    let err = client.get("not a url at all").build().unwrap_err();
    assert!(err.is_builder());          // url parsing / builder logic
    assert!(!err.is_connect());         // TCP / TLS connect failure
    assert!(!err.is_timeout());         // any deadline exceeded
    assert!(!err.is_body());            // reading/writing body failed
    assert!(!err.is_redirect());        // redirect loop / too many
    assert!(!err.is_status());          // non-2xx with error_for_status
    assert!(err.url().is_none());       // no URL parsed
    assert!(err.status().is_none());    // no response status
    assert!(format!("{}", err.source().unwrap()).contains("relative URL"));

    // another builder error: bad IPv6 literal
    let err = client.post("http://[bad-ipv6").build().unwrap_err();
    assert!(err.is_builder());
}
```

| Predicate | When true |
|---|---|
| `is_builder()` | Invalid URL, header value, or builder misconfiguration |
| `is_connect()` | TCP connect, TLS handshake, or proxy connect failed |
| `is_timeout()` | Any timeout (total, connect, read) fired |
| `is_body()` | Error reading request body or writing response body |
| `is_redirect()` | Redirect policy aborted (loop, too many hops) |
| `is_status()` | `error_for_status()` on a non-2xx response |
| `is_request()` | The request never left the client (builder or connect) |
| `is_decode()` | Body deserialization (`.json()`) failed |

Use `err.url()` (the request URL, if parsed) and `err.status()` (response status, if any) for logging.

## Response

`Response` is a thin wrapper around `http::Response<Body>` with convenience methods. In tests you can construct it from a raw `http::Response` to exercise parsing logic without any network:

```rust norun nocheck
use reqwest::{Response, StatusCode};
use serde::Deserialize;

#[derive(Deserialize, PartialEq, Debug)]
struct Repo { name: String, stars: u32 }

#[tokio::test]
async fn response_inspection() {
    let raw = http::Response::builder()
        .status(201)
        .header("content-type", "application/json")
        .header("x-ratelimit-remaining", "42")
        .body(r#"{"name":"reqwest","stars":12000}"#.to_string())
        .unwrap();
    let res = Response::from(raw);

    assert_eq!(res.status(), StatusCode::CREATED);
    assert_eq!(res.status().as_u16(), 201);
    assert!(res.status().is_success());
    assert_eq!(res.headers().get("x-ratelimit-remaining").unwrap(), "42");
    assert_eq!(res.version(), http::Version::HTTP_11);

    let repo = res.json::<Repo>().await.unwrap();
    assert_eq!(repo, Repo { name: "reqwest".into(), stars: 12000 });

    // text / bytes on fresh responses
    let res = Response::from(http::Response::new("plain body".to_string()));
    assert_eq!(res.text().await.unwrap(), "plain body");

    let res = Response::from(http::Response::new(vec![1u8, 2, 3]));
    assert_eq!(&res.bytes().await.unwrap()[..], &[1, 2, 3]);
}
```

| Method | Returns | Notes |
|---|---|---|
| `.status()` | `StatusCode` | `is_success()`, `is_client_error()`, … |
| `.json::<T>()` | `Result<T>` | Requires `json` feature; consumes body |
| `.text()` | `Result<String>` | Consumes body, UTF-8 decodes |
| `.bytes()` | `Result<Bytes>` | Consumes body, zero-copy when possible |
| `.headers()` | `&HeaderMap` | Response headers |
| `.url()` | `&Url` | Final URL after redirects |
| `.version()` | `Version` | `HTTP_11`, `HTTP_2`, `HTTP_3` |
| `.cookies()` | `impl Iterator<Item=Cookie>` | Requires `cookies` feature |
| `.error_for_status()` | `Result<Response>` | Turns 4xx/5xx into `Error::is_status()` |
| `.chunk()` | `Option<Result<Bytes>>` | Stream chunks (no `stream` feature needed) |

:::note
The `stream` feature (not in the checker) adds `.bytes_stream()` returning a `futures::Stream`. Without it, use `.chunk()` in a loop.
:::

## ClientBuilder: the complete config surface

```rust
use reqwest::{Client, ClientBuilder, Proxy, NoProxy, redirect};
use std::time::Duration;

#[tokio::test]
async fn client_builder_config() {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert("x-app-version", "1.4.0".parse().unwrap());

    let client = Client::builder()
        .timeout(Duration::from_secs(10))               // request + read total
        .connect_timeout(Duration::from_secs(3))        // TCP + TLS only
        .user_agent("my-agent/0.1")
        .default_headers(headers)
        .pool_max_idle_per_host(20)
        .pool_idle_timeout(Duration::from_secs(30))
        .danger_accept_invalid_certs(true)              // dev only!
        .use_rustls_tls()                               // explicit backend
        .proxy(Proxy::http("http://proxy:8080").unwrap())
        .no_proxy()                                     // env + system
        .redirect(redirect::Policy::limited(5))
        .build()
        .unwrap();

    // defaults are merged at SEND time; not visible on .build()
    let req = client.get("https://example.com/").build().unwrap();
    assert_eq!(req.headers().get(reqwest::header::USER_AGENT), None); // merged later
}
```

| Builder method | Meaning |
|---|---|
| `.timeout(d)` | Total deadline for request + response body |
| `.connect_timeout(d)` | TCP connect + TLS handshake only |
| `.user_agent(s)` | Default `User-Agent` header |
| `.default_headers(map)` | Headers added to every request |
| `.redirect(policy)` | `none()`, `limited(n)`, or `custom(...)` |
| `.pool_max_idle_per_host(n)` | Max idle keep-alive conns per host |
| `.pool_idle_timeout(d)` | How long an idle conn stays in the pool |
| `.danger_accept_invalid_certs(b)` | Skip cert verification (dev / testing) |
| `.use_rustls_tls()` / `.use_native_tls()` | Force TLS backend (one or the other) |
| `.proxy(proxy)` | HTTP/HTTPS/SOCKS proxy (needs `socks` feature for SOCKS) |
| `.no_proxy()` | Read `NO_PROXY` env + system settings |
| `.http09_responses()` | Accept HTTP/0.9 responses (default true) |
| `.https_only(b)` | Upgrade HTTP → HTTPS on redirect (default false) |
| `.brotli(b)` / `.gzip(b)` | Toggle auto-decompression |

**Zero timeout (`Duration::ZERO`) is accepted** — it means "no deadline".

## Blocking client

The `blocking` feature (not in the checker/Playground) provides a synchronous API with the same surface:

```rust norun nocheck
use reqwest::blocking::Client;

fn main() -> Result<(), reqwest::Error> {
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()?;

    let res = client.get("https://api.example.com/health").send()?;
    println!("{} {}", res.status(), res.text()?);
    Ok(())
}
```

## TLS backend choice

| Aspect | `rustls-tls` (recommended) | `native-tls` |
|---|---|---|
| Dependencies | Pure Rust, single tree | Links OpenSSL / SChannel / Secure Transport |
| Audit surface | Smaller | Platform libs vary |
| FIPS / corporate CAs | No (yet) | Yes — uses OS trust store |
| HTTP/2 & HTTP/3 | Full support | Full support |
| Default in checker | ✅ (`rustls-tls`) | Available via feature |

:::warning
Never enable both `rustls-tls` and `native-tls` — you will get duplicate symbols.
:::

## Multipart uploads (form feature)

```rust norun nocheck
use reqwest::multipart;

let form = multipart::Form::new()
    .text("note", "hello from reqwest")
    .part("file", multipart::Part::bytes(vec![1, 2, 3])
        .file_name("data.bin")
        .mime_str("application/octet-stream")?);

let res = client.post("https://api.example.com/upload")
    .multipart(form)
    .send()
    .await?;
```

Requires `features = ["multipart"]`. The `Form` builder also accepts `Part::stream()` for large files without loading them fully into memory.

## Summary table

| Need | API |
|---|---|
| One shared pool, tuned timeouts | `Client::builder().timeout(...).pool_max_idle_per_host(...).build()` |
| Inspect a request before sending | `builder.query(...).header(...).json(&t).build()` |
| Know *why* a request failed | `err.is_builder() / is_connect() / is_timeout() / is_status() …` |
| Parse JSON / text / bytes | `res.json::<T>().await`, `res.text().await`, `res.bytes().await` |
| Streaming download | `while let Some(chunk) = res.chunk().await? { … }` (or `.bytes_stream()` with `stream` feature) |
| Multipart file upload | `multipart::Form::new().part(...)` with `multipart` feature |
| Synchronous code | `reqwest::blocking::Client` with `blocking` feature |

:::exercise Build and inspect a request chain
Create a `Client` with a 5 s timeout, a custom `User-Agent`, and one default header `x-client: demo`. Build a `POST` to `https://api.example.com/items` with query `?v=2`, header `x-trace: abc`, bearer auth `token123`, and a JSON body `{ "name": "widget", "qty": 5 }`. Assert: method is `POST`, final URL contains `v=2`, both custom headers present, `Authorization: Bearer token123`, `Content-Type: application/json`.

```rust exercise
use reqwest::{Client, Method};
use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
struct Item { name: String, qty: u32 }

#[tokio::main]
async fn main() {
    // Build the Client and RequestBuilder chain here
}
```

```rust solution
use reqwest::{Client, Method, header};
use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
struct Item { name: String, qty: u32 }

#[tokio::main]
async fn main() {
    let client = Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent("exercise-agent/1.0")
        .default_headers({
            let mut h = header::HeaderMap::new();
            h.insert("x-client", "demo".parse().unwrap());
            h
        })
        .build()
        .unwrap();

    let req = client
        .post("https://api.example.com/items")
        .query(&[("v", "2")])
        .header("x-trace", "abc")
        .bearer_auth("token123")
        .json(&Item { name: "widget".into(), qty: 5 })
        .build()
        .unwrap();

    assert_eq!(req.method(), Method::POST);
    assert!(req.url().query().unwrap().contains("v=2"));
    assert_eq!(req.headers().get("x-trace").unwrap(), "abc");
    assert_eq!(req.headers().get("x-client"), None); // merged at send time
    assert_eq!(req.headers().get(header::AUTHORIZATION).unwrap(), "Bearer token123");
    assert_eq!(req.headers().get(header::CONTENT_TYPE).unwrap(), "application/json");
    println!("All assertions passed");
}
```
:::

:::quiz
? What does `RequestBuilder::basic_auth("user", Some("pass"))` do if you already called `.bearer_auth("tok")`?
+ Appends a second `Authorization: Basic …` header (both are sent)
- Replaces the `Bearer` header with `Basic`
- Panics at runtime
> Auth helpers append; they do not replace. Use one or the other.

? Which `reqwest::Error` predicate is true when the server returns `404 Not Found` and you call `response.error_for_status()`?
+ `is_status()`
- `is_connect()`
- `is_builder()`
> `error_for_status()` converts non-2xx responses into an `Error` with `is_status() == true`.

? Where are `ClientBuilder::default_headers` and `user_agent` applied?
- On the `Request` returned by `.build()`
+ Merged into the request at **send time** (inside `.send()`)
- Only on redirected requests
> They are not visible on a `Request` from `.build()`; the client adds them just before the write.
:::

:::checklist
- I can build a reusable `Client` with timeouts, pooling, and a TLS backend
- I can chain `RequestBuilder` methods and inspect the built `Request` with `.build()`
- I can match `reqwest::Error` kinds (`is_builder`, `is_connect`, `is_timeout`, `is_status`…)
- I can read `Response` status, headers, URL, and deserialize JSON / text / bytes
- I know which feature flags gate `blocking`, `multipart`, `stream`, and `cookies`
:::