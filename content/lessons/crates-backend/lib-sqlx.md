---
title: SQLx: async SQL
summary: SQLx in depth: pools, runtime and compile-time-checked queries, FromRow mapping, transactions, migrations, and Postgres-specific types — plus how it compares to diesel, SeaORM and rusqlite.
nodes: SQLx | Databases
---

**SQLx** is the async SQL toolkit most Rust web services use. It is *not* an ORM: you write plain SQL, and SQLx gives you async connections, a connection pool, and — its signature feature — **compile-time checked queries**. The `query!` macro connects to your database *while you compile*, checks your SQL against the real schema, and generates the output types. A query that references a column that does not exist fails to compile, not at 3 a.m. in production.

SQLx supports PostgreSQL, MySQL/MariaDB and SQLite through **pure-Rust drivers** (no C client libraries to install, which matters for cross-compilation and Docker builds). In `Cargo.toml` you opt into a runtime and your databases:

`sqlx = { version = "0.8", features = ["runtime-tokio", "tls-rustls", "postgres", "migrate", "json"] }`

The `migrate` feature enables the built-in migration runner; `json` adds the `Json<T>` type for `jsonb` columns. Swap `postgres` for `mysql` or `sqlite` as needed.

:::note
Because the compile-time macros need a live database, every code block in this lesson is marked `norun nocheck`: they are real API usage you'd paste into a project with a running Postgres, not Playground examples.
:::

## Pools: PgPool, SqlitePool, MySqlPool

You almost never open a single connection. You create a **pool** once at startup and clone it everywhere (it is an `Arc` internally). Each query borrows a connection from the pool for its duration and returns it.

Connection strings are plain URLs: `postgres://user:password@host:5432/dbname`, `mysql://user:password@host:3306/dbname`, `sqlite://app.db`. For SQLite, `?mode=rwc` creates the file if it is missing.

```rust norun nocheck
use sqlx::postgres::{PgPool, PgPoolOptions};

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    // PgPoolOptions builds a configured pool.
    // PgPool::connect(url) is the shortcut with all defaults.
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect("postgres://app:secret@localhost/mydb")
        .await?;

    // a one-liner smoke test — more on query_scalar below
    let one: i32 = sqlx::query_scalar("SELECT 1").fetch_one(&pool).await?;
    println!("connected, got {one}");

    // the same API exists for other databases:
    // sqlx::SqlitePool::connect("sqlite://app.db?mode=rwc").await?;
    // sqlx::MySqlPool::connect("mysql://app:secret@localhost/mydb").await?;
    Ok(())
}
```

`PgPool::connect` establishes at least one connection before returning, so a bad URL fails fast at startup. `PgPool::connect_lazy` flips that: it returns immediately and fails on the first actual query — sometimes preferable in tests.

## Runtime queries: query, bind, execute, fetch

The runtime API treats SQL as a string and values as parameters you attach with `.bind()`, in order — first `.bind()` fills `$1`, the second `$2`, and so on (Postgres placeholders; SQLite and MySQL use `?` and match positionally the same way).

Four execution methods cover everything:

| Method | Returns | Use for |
|---|---|---|
| `.execute(&pool)` | `rows_affected()` (and `last_insert_id()` on MySQL) | `INSERT`, `UPDATE`, `DELETE`, DDL |
| `.fetch_one(&pool)` | one `Row` (error `RowNotFound` if zero) | queries that must match exactly one row |
| `.fetch_optional(&pool)` | `Option<Row>` | lookups that may miss |
| `.fetch_all(&pool)` | `Vec<Row>` | lists |

```rust norun nocheck
use sqlx::Row;

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    // execute: statements that do not return rows
    let res = sqlx::query("INSERT INTO users (name, age) VALUES ($1, $2)")
        .bind("Ada")
        .bind(36i32)
        .execute(&pool)
        .await?;
    println!("inserted {} row(s)", res.rows_affected());

    // fetch_one: exactly one row, or a RowNotFound error
    let row = sqlx::query("SELECT id, name, age FROM users WHERE name = $1")
        .bind("Ada")
        .fetch_one(&pool)
        .await?;
    let id: i64 = row.get("id");
    let name: String = row.get("name");
    println!("row {id}: {name}");

    // try_get instead of get: a Result, no panic on type/column mismatch
    let age: Option<i32> = row.try_get("age")?;
    println!("age: {age:?}");

    // fetch_optional: zero or one
    let maybe = sqlx::query("SELECT id FROM users WHERE name = $1")
        .bind("Nobody")
        .fetch_optional(&pool)
        .await?;
    println!("found: {}", maybe.is_some());

    // fetch_all: every matching row
    let rows = sqlx::query("SELECT name FROM users ORDER BY id")
        .fetch_all(&pool)
        .await?;
    for row in &rows {
        let name: String = row.get("name");
        println!("- {name}");
    }
    Ok(())
}
```

The type in `row.get::<i64, _>("id")` (here inferred from the `let`) must match the column's real type: on Postgres a `SERIAL`/`INTEGER` column is `i32`, `BIGINT`/`BIGSERIAL` is `i64`, `TEXT` is `String` or `&str`.

:::warning
`Row::get` **panics** at runtime when the column does not exist, or when the column is `NULL` and you asked for a plain `T` instead of `Option<T>`. Prefer `try_get`, which returns a `Result`, whenever a column can be `NULL` or you are not certain of the type — reserve `get` for columns you have verified.
:::

## Mapping rows: FromRow, query_as, query_scalar

Fetching `Row`s and calling `.get` on each one gets old fast. Derive **`FromRow`** on a struct and use **`query_as`**: SQLx builds one struct per row, matching columns to fields by name.

For single-column results — counts, sums, an `EXISTS` — skip structs entirely with **`query_scalar`**. You name the output type either with an annotation on the binding or with the turbofish, as in `query_scalar::<_, i64>(...)`.

```rust norun nocheck
use sqlx::FromRow;

#[derive(Debug, FromRow)]
struct User {
    id: i64,
    name: String,
    age: Option<i32>, // NULLable column -> Option field
}

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    // query_as maps each row onto User via the derived FromRow
    let adults: Vec<User> = sqlx::query_as(
        "SELECT id, name, age FROM users WHERE age >= $1",
    )
    .bind(18i32)
    .fetch_all(&pool)
    .await?;
    println!("{} adults", adults.len());

    let first: Option<User> =
        sqlx::query_as("SELECT id, name, age FROM users WHERE id = $1")
            .bind(1i64)
            .fetch_optional(&pool)
            .await?;
    println!("user 1: {first:?}");

    // query_scalar: one column, one value
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&pool)
        .await?;
    println!("{count} users");

    let has_ada = sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM users WHERE name = $1)",
    )
    .bind("Ada")
    .fetch_one(&pool)
    .await?;
    println!("Ada exists: {has_ada}");
    Ok(())
}
```

`query_as` still trusts you at runtime: if the struct field is `i64` but the column is `TEXT`, that is a runtime error. For compile-time guarantees you want the macros below.

## Transactions

**`pool.begin()`** starts a transaction and returns a **`Transaction`**. Execute and query against it with `&mut *tx` — a `Transaction` derefs to the underlying connection, and the executor impls take `&Pool` or `&mut Connection`, which is why queries on a pool use `&pool` but on a transaction use `&mut *tx`.

Three exits:

- **`tx.commit().await`** — persist everything.
- **`tx.rollback().await`** — undo everything explicitly.
- **drop it** — a `Transaction` that is dropped without committing rolls back (best effort, in the background; the result is ignored, so a dropped transaction that *failed* to roll back cannot tell you).

```rust norun nocheck
#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    let mut tx = pool.begin().await?;

    sqlx::query("UPDATE accounts SET balance = balance - $1 WHERE id = $2")
        .bind(500i64)
        .bind(1i64)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE accounts SET balance = balance + $1 WHERE id = $2")
        .bind(500i64)
        .bind(2i64)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?; // drop tx instead and both UPDATEs are rolled back
    Ok(())
}
```

Because errors propagate with `?`, a failure anywhere in the body returns early, the `tx` binding is dropped, and the transaction rolls back — Rust's drop mechanics give you the classic "all or nothing" behavior for free.

## Pool tuning

The defaults are sane (`max_connections` 10, `min_connections` 0, `acquire_timeout` 30 s, `max_lifetime` 30 min, no idle timeout), but a service under load usually wants explicit numbers. Key options:

| Option | Default | Meaning |
|---|---|---|
| `max_connections` | 10 | Hard cap on open connections; queries queue beyond it |
| `min_connections` | 0 | Connections kept ready (opened lazily in the background) |
| `acquire_timeout` | 30 s | How long `.await` on a query waits for a free connection before erroring |
| `idle_timeout` | none | Close connections idle longer than this |
| `max_lifetime` | 30 min | Recycle connections after this long |

`acquire_timeout` matters most: it converts "pool exhausted / database down" into a prompt error instead of an unbounded wait.

Most of the time you pass `&pool` to queries and never see individual connections. Use **`pool.acquire()`** when you *do* need a dedicated connection — for session state like `SET`, cursors, or `LISTEN`:

```rust norun nocheck
use std::time::Duration;
use sqlx::postgres::PgPoolOptions;

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = PgPoolOptions::new()
        .max_connections(20)
        .min_connections(2)
        .acquire_timeout(Duration::from_secs(3))
        .idle_timeout(Duration::from_secs(5 * 60))
        .max_lifetime(Duration::from_secs(30 * 60))
        .connect("postgres://app:secret@localhost/mydb")
        .await?;

    // a dedicated connection holds its session state
    let mut conn = pool.acquire().await?;
    sqlx::query("SET statement_timeout = '5s'")
        .execute(&mut *conn)
        .await?;
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&mut *conn)
        .await?;
    println!("{n} users on the dedicated connection");
    Ok(())
}
```

A `PoolConnection` returned by `acquire()` goes back to the pool when dropped.

## Compile-time checked queries

This is SQLx's headline feature. The **`query!`** macro takes your SQL string, connects to the database at `DATABASE_URL` *during compilation*, runs an `EXPLAIN`-style analysis, and emits a struct with one field per returned column — named and typed from the actual schema. Parameters follow the SQL string as plain arguments; Postgres placeholders `$1, $2, ...` line up with them in order.

**`query_as!`** does the same but fills your own struct instead of generating one.

```rust norun nocheck
#[derive(Debug)]
struct User {
    id: i64,
    name: String,
}

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    let name = String::from("Grace");
    // SQL + params checked at compile time against the live schema
    let row = sqlx::query!(
        "INSERT INTO users (name, age) VALUES ($1, $2) RETURNING id",
        name,
        36
    )
    .fetch_one(&pool)
    .await?;
    println!("inserted id {}", row.id); // RETURNING column becomes a field

    // query_as!: fills your struct; every column name and type is verified
    let users = sqlx::query_as!(
        User,
        "SELECT id, name FROM users WHERE age >= $1",
        18
    )
    .fetch_all(&pool)
    .await?;
    for u in users {
        println!("{}: {}", u.id, u.name);
    }
    Ok(())
}
```

The macro knows more than types: a column that can be `NULL` becomes `Option<T>` in the generated record, and with `query_as!` a `NULL`-able column demands an `Option` field — a mismatch is a compile error. Rename columns with `SELECT id AS "user_id: i64"` if your struct field differs from the column name.

The catch: **the macro needs the schema at compile time**. Two ways to supply it:

- `DATABASE_URL` set while compiling (in `.cargo/config.toml` or your shell, pointing at a dev database with the current schema).
- The **offline cache**: run `cargo sqlx prepare` (from `sqlx-cli`) once your schema is settled. It stores one JSON file per checked query in a **`.sqlx/` directory**; commit it to version control. CI and teammates then compile with `SQLX_OFFLINE=true` (or no `DATABASE_URL` at all) and the macros verify against the cache instead of a live database. `cargo sqlx prepare --check` in CI fails the build when someone edits SQL without re-preparing.

:::note
The `.sqlx` cache is per-crate and per-version of sqlx: after upgrading sqlx or editing a checked query, re-run `cargo sqlx prepare`. If compilation complains that it can neither find `DATABASE_URL` nor the cache, that is exactly this.
:::

Use `query!` for application queries — it is strictly safer than the runtime API. Reach for the runtime `query()` API when SQL is built dynamically (filters chosen at runtime, `IN (...)` lists of unknown length, admin tooling).

## Migrations

SQLx ships a migration runner. Create one with the CLI:

```
cargo sqlx migrate add create_users
# -> migrations/20240101120000_create_users.sql
```

Write plain SQL (`CREATE TABLE ...`) in that file, then either run `cargo sqlx migrate run` from the shell, or — typical for services — embed the migrations at compile time and apply them at startup:

```rust norun nocheck
#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    // embeds ./migrations at compile time; applies pending ones in order;
    // a no-op when everything is already applied
    sqlx::migrate!().run(&pool).await?;
    println!("migrations up to date");
    Ok(())
}
```

`migrate!().run()` is **idempotent**: applied migrations are tracked with their checksums in a `_sqlx_migrations` table, and only files newer than the last applied one run. Calling it on every startup is free. Each migration runs inside a transaction (for databases that support transactional DDL — Postgres does), so a half-failed migration does not corrupt the schema.

:::warning
Like the query macros, `sqlx::migrate!()` needs the `migrations/` directory present at compile time. Deleted or renamed migration files change the embedded set; SQLx detects checksum mismatches on already-applied files and errors rather than silently re-running.
:::

## Postgres specifics

Postgres-specific features map neatly onto Rust types:

- **Arrays**: a `TEXT[]` column reads into a `Vec<String>` and binds from one (`&["a", "b"]` or a `Vec` works with `.bind`).
- **`jsonb`**: wrap your serde type in **`sqlx::types::Json<T>`** — it serializes with serde on write and deserializes on read (needs the `json` feature).
- **`LISTEN`/`NOTIFY`**: Postgres pub/sub over a dedicated connection via **`PgListener`**. `NOTIFY orders_created, '...'` (or `SELECT pg_notify($1, $2)`) from any session; listeners receive the message with sub-millisecond latency.

```rust norun nocheck
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgListener;
use sqlx::types::Json;

#[derive(Debug, Serialize, Deserialize)]
struct OrderMeta {
    sku: String,
    qty: u32,
}

#[derive(Debug, sqlx::FromRow)]
struct Order {
    id: i64,
    tags: Vec<String>,     // TEXT[] column
    meta: Json<OrderMeta>, // jsonb column
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = sqlx::PgPool::connect("postgres://app:secret@localhost/mydb").await?;

    let order: Order = sqlx::query_as("SELECT id, tags, meta FROM orders WHERE id = $1")
        .bind(1i64)
        .fetch_one(&pool)
        .await?;
    println!("order {}: sku {}", order.id, order.meta.sku);

    // writing works symmetrically: a Vec binds to TEXT[],
    // and Json(&meta) serializes into jsonb
    sqlx::query("INSERT INTO orders (tags, meta) VALUES ($1, $2)")
        .bind(vec!["priority".to_string(), "gift".to_string()])
        .bind(Json(&OrderMeta { sku: "AB-12".into(), qty: 3 }))
        .execute(&pool)
        .await?;

    // pub/sub: LISTEN holds a dedicated connection
    let mut listener = PgListener::connect("postgres://app:secret@localhost/mydb").await?;
    listener.listen("orders_created").await?;

    // some other session triggers it; here we do it ourselves via the pool
    tokio::spawn({
        let pool = pool.clone();
        async move {
            sqlx::query("SELECT pg_notify('orders_created', $1)")
                .bind("{\"order_id\": 42}")
                .execute(&pool)
                .await
                .unwrap();
        }
    });

    let note = listener.recv().await?;
    println!("{} -> {}", note.channel(), note.payload());
    Ok(())
}
```

`PgListener` manages its own connection (taken outside the pool, so listening never starves your queries) and supports `listen`/`listen_all`, with `recv()` yielding one `PgNotification` (with `.channel()` and `.payload()`) at a time — wrap it in a `select!` with a shutdown signal for production use.

## SQLx vs the alternatives

| | **SQLx** | **diesel** | **SeaORM** | **rusqlite** |
|---|---|---|---|---|
| Style | SQL toolkit, not an ORM | DSL/ORM (`schema.rs`, query builder) | Dynamic ORM on top of sqlx | Thin SQLite driver |
| Async | Native (tokio/async-std) | Sync only (`diesel-async` is separate) | Yes | Sync (async via wrappers) |
| Compile-time checks | Yes — `query!` checks real SQL against the schema | Yes — DSL catches errors at compile time | No — entities and queries are runtime-checked | No |
| Databases | Postgres, MySQL/MariaDB, SQLite | Postgres, MySQL, SQLite | Postgres, MySQL, SQLite | SQLite only |
| **Pick it when** | You want to write real SQL, async, with schema-checked queries | You prefer a typed DSL over raw SQL and sync is fine | You want an ORM with relations, migrations and dynamic queries | You ship a local/embedded app with a single-file database |

Rule of thumb: async service + Postgres/MySQL → sqlx. Desktop, CLI or embedded tooling with SQLite → rusqlite (sync, tiny, zero setup). Large domain model where you would rather compose Rust expressions than write SQL → diesel or SeaORM.

:::exercise Account transfer
Implement a money transfer with `sqlx`. Finish `transfer` so it runs **inside one transaction**: lock the sender's row with `SELECT ... FOR UPDATE`, check the balance, roll back with a domain error if funds are insufficient, otherwise move the money with two `UPDATE`s and commit. Then finish `account_count` with `query_scalar`. The struct and error type are given — only the two function bodies are missing.

```rust norun nocheck exercise
use sqlx::{PgPool, Row};

#[derive(Debug)]
enum TransferError {
    InsufficientFunds { balance: i64 },
    Db(sqlx::Error),
}

impl From<sqlx::Error> for TransferError {
    fn from(e: sqlx::Error) -> Self {
        TransferError::Db(e)
    }
}

async fn transfer(
    pool: &PgPool,
    from_id: i64,
    to_id: i64,
    amount: i64,
) -> Result<(), TransferError> {
    // TODO: one transaction:
    // 1. SELECT balance FROM accounts WHERE id = $1 FOR UPDATE (fetch_one + Row::get)
    // 2. if balance < amount: rollback, return Err(InsufficientFunds { balance })
    // 3. two UPDATEs moving `amount` from from_id to to_id
    // 4. commit
    todo!()
}

async fn account_count(pool: &PgPool) -> Result<i64, sqlx::Error> {
    // TODO: SELECT count(*) FROM accounts via query_scalar
    todo!()
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = PgPool::connect("postgres://app:secret@localhost/mydb").await?;
    transfer(&pool, 1, 2, 500).await?;
    println!("accounts: {}", account_count(&pool).await?);
    Ok(())
}
```

```rust norun nocheck solution
use sqlx::{PgPool, Row};

#[derive(Debug)]
enum TransferError {
    InsufficientFunds { balance: i64 },
    Db(sqlx::Error),
}

impl From<sqlx::Error> for TransferError {
    fn from(e: sqlx::Error) -> Self {
        TransferError::Db(e)
    }
}

async fn transfer(
    pool: &PgPool,
    from_id: i64,
    to_id: i64,
    amount: i64,
) -> Result<(), TransferError> {
    let mut tx = pool.begin().await?;

    // FOR UPDATE locks the row until commit/rollback, so a concurrent
    // transfer on the same account waits here instead of racing us
    let row = sqlx::query("SELECT balance FROM accounts WHERE id = $1 FOR UPDATE")
        .bind(from_id)
        .fetch_one(&mut *tx)
        .await?;
    let balance: i64 = row.get("balance");

    if balance < amount {
        tx.rollback().await?;
        return Err(TransferError::InsufficientFunds { balance });
    }

    sqlx::query("UPDATE accounts SET balance = balance - $1 WHERE id = $2")
        .bind(amount)
        .bind(from_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE accounts SET balance = balance + $1 WHERE id = $2")
        .bind(amount)
        .bind(to_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;
    Ok(())
}

async fn account_count(pool: &PgPool) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar("SELECT count(*) FROM accounts")
        .fetch_one(pool)
        .await
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pool = PgPool::connect("postgres://app:secret@localhost/mydb").await?;
    transfer(&pool, 1, 2, 500).await?;
    println!("accounts: {}", account_count(&pool).await?);
    Ok(())
}
```
:::

:::quiz
? What does `fetch_optional` return compared to `fetch_one`?
+ `Result<Option<Row>, sqlx::Error>` — `Ok(None)` instead of a `RowNotFound` error when nothing matches
- The same thing; the names are aliases
- `Result<Row, sqlx::Error>` with a warning logged on missing rows
> `fetch_one` errors on zero rows; `fetch_optional` models "may not exist" in the type.
? If a `Transaction` from `pool.begin()` is dropped without `commit()` or `rollback()`:
+ It rolls back (best effort, in the background)
- It commits whatever ran so far
- The connection deadlocks until the server times out
> Dropping a transaction sends a rollback; only `commit()` makes the changes permanent.
? Compiling a crate with `query!` macros with no `DATABASE_URL` set and no `.sqlx` offline cache:
+ A compile error — the macros need the schema at compile time
- The queries silently fall back to runtime checking
- It compiles but panics when the query first runs
> Run `cargo sqlx prepare` and commit `.sqlx/` so builds work without a live database (`SQLX_OFFLINE=true`).
:::

:::checklist
- I can build and tune a pool (`PgPoolOptions`) and share it across an app, and acquire a dedicated connection when I need session state
- I can run queries with `query`/`bind` and `execute`, `fetch_one`, `fetch_optional`, `fetch_all`, reading columns with `get` and the non-panicking `try_get`
- I can map rows to structs with `FromRow` + `query_as` and read single values with `query_scalar`
- I can write multi-statement transactions with `begin`/`commit`/`rollback`, knowing a dropped transaction rolls back
- I can use compile-time checked `query!`/`query_as!` with a `DATABASE_URL` or a committed `.sqlx` offline cache, and apply migrations with `sqlx::migrate!().run()`
:::
