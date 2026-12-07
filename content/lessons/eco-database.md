---
title: Databases and ORMs
summary: Talk to databases from Rust. Embedded SQLite with rusqlite (runnable here), compile-time checked queries with sqlx, the Diesel and SeaORM query builders, connection pools and migrations.
nodes: Database and ORM | Diesel | sqlx | rusqlite
---

| Crate | Style | Async | Databases | Pick it when |
|---|---|---|---|---|
| **rusqlite** | Thin, direct SQLite bindings | No | SQLite | Desktop apps, CLIs, tests, embedded storage |
| **sqlx** | Raw SQL, checked against a real database at compile time | Yes | Postgres, MySQL, SQLite | You like writing SQL and want it type-checked |
| **Diesel** | Type-safe query builder and ORM, schema in Rust | Sync (`diesel-async` for async) | Postgres, MySQL, SQLite | Queries composed in Rust with maximum compile-time checking |
| **SeaORM** | Dynamic async ORM built on sqlx | Yes | Postgres, MySQL, SQLite | Active-record style entities, used by Loco |
| `redis`, `mongodb`, `scylla` | Official or community drivers | Yes | Non-relational | Caches, documents, wide-column stores |

## rusqlite: SQL in a few lines

SQLite runs inside your process, so this example works right here on the Playground with an in-memory database.

```rust
use rusqlite::{params, Connection, Result};

#[derive(Debug)]
struct Message {
    id: i64,
    room: String,
    author: String,
    text: String,
}

fn main() -> Result<()> {
    let conn = Connection::open_in_memory()?; // or Connection::open("chat.db")

    conn.execute_batch(
        "CREATE TABLE messages (
            id     INTEGER PRIMARY KEY,
            room   TEXT NOT NULL,
            author TEXT NOT NULL,
            text   TEXT NOT NULL
        );
        CREATE INDEX messages_room ON messages(room);",
    )?;

    let rows = [("rust", "ferris", "hello"), ("rust", "ada", "hi ferris"), ("go", "gopher", "hey")];
    for (room, author, text) in rows {
        // ?1, ?2, ?3 are bound parameters: never format values into SQL strings
        conn.execute(
            "INSERT INTO messages (room, author, text) VALUES (?1, ?2, ?3)",
            params![room, author, text],
        )?;
    }

    let mut stmt = conn.prepare("SELECT id, room, author, text FROM messages WHERE room = ?1 ORDER BY id")?;
    let msgs = stmt.query_map(["rust"], |row| {
        Ok(Message { id: row.get(0)?, room: row.get(1)?, author: row.get(2)?, text: row.get(3)? })
    })?;
    for m in msgs {
        println!("{:?}", m?);
    }

    let count: i64 = conn.query_row("SELECT COUNT(*) FROM messages", [], |r| r.get(0))?;
    println!("{count} messages in total");
    Ok(())
}
```

:::warning
Always pass values as **bound parameters** (`?1`, `$1`, `params![...]`). Building SQL with `format!` invites SQL injection: a username like `x'; DROP TABLE messages; --` becomes part of your query.
:::

## Transactions

A transaction makes several statements succeed or fail together. In rusqlite, dropping a `Transaction` without committing rolls it back, so an early `?` return undoes everything.

```rust
use rusqlite::{Connection, Result};

fn transfer(conn: &mut Connection, from: &str, to: &str, amount: i64) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute("UPDATE accounts SET balance = balance - ?1 WHERE name = ?2", (amount, from))?;
    let balance: i64 = tx.query_row("SELECT balance FROM accounts WHERE name = ?1", [from], |r| r.get(0))?;
    if balance < 0 {
        return Err(rusqlite::Error::InvalidQuery); // tx dropped: rolled back
    }
    tx.execute("UPDATE accounts SET balance = balance + ?1 WHERE name = ?2", (amount, to))?;
    tx.commit()
}

fn balances(conn: &Connection) -> Result<Vec<(String, i64)>> {
    let mut s = conn.prepare("SELECT name, balance FROM accounts ORDER BY name")?;
    let rows = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

fn main() -> Result<()> {
    let mut conn = Connection::open_in_memory()?;
    conn.execute_batch(
        "CREATE TABLE accounts (name TEXT PRIMARY KEY, balance INTEGER NOT NULL);
         INSERT INTO accounts VALUES ('ada', 100), ('bob', 20);",
    )?;
    println!("transfer 30: {:?}", transfer(&mut conn, "ada", "bob", 30).is_ok());
    println!("transfer 500: {:?}", transfer(&mut conn, "ada", "bob", 500).is_ok());
    println!("{:?}", balances(&conn)?);
    Ok(())
}
```

## sqlx: SQL checked at compile time

`sqlx::query!` connects to your development database **while compiling**, checks the SQL, and infers the Rust types of the result columns. A typo in a column name is a compile error.

```rust norun nocheck
use sqlx::postgres::PgPoolOptions;

#[tokio::main]
async fn main() -> Result<(), sqlx::Error> {
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&std::env::var("DATABASE_URL").unwrap())
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?; // apply migrations/*.sql

    let room = "rust";
    let rows = sqlx::query!(
        "SELECT id, author, text FROM messages WHERE room = $1 ORDER BY id DESC LIMIT 20",
        room
    )
    .fetch_all(&pool)
    .await?;

    for r in rows {
        println!("{} {}: {}", r.id, r.author, r.text); // r.id: i64, inferred from the schema
    }
    Ok(())
}
```

## Diesel: queries as Rust code

```rust norun nocheck
// schema.rs is generated by `diesel print-schema`
diesel::table! {
    messages (id) {
        id -> Int8,
        room -> Text,
        author -> Text,
        text -> Text,
    }
}

#[derive(Queryable, Selectable, Debug)]
#[diesel(table_name = messages)]
struct Message { id: i64, room: String, author: String, text: String }

let recent: Vec<Message> = messages::table
    .filter(messages::room.eq("rust"))
    .order(messages::id.desc())
    .limit(20)
    .select(Message::as_select())
    .load(&mut conn)?;
```

## Pools and migrations

- **Connection pools** keep a set of open connections and hand them to requests; opening a connection per request is slow. sqlx has `Pool` built in; Diesel and rusqlite use `r2d2` or `deadpool`.
- **Migrations** are versioned SQL files applied in order: `sqlx migrate add create_messages`, `diesel migration generate`, or `refinery` for rusqlite. Commit them with your code.
- In tests, use a fresh in-memory SQLite database or a disposable Postgres container per test run.

:::exercise Room statistics
Using the `messages` table from the first example, write a query that returns each room with its message count and the number of distinct authors, ordered by count descending. Print one line per room.

```rust exercise
use rusqlite::{Connection, Result};

fn main() -> Result<()> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch(
        "CREATE TABLE messages (id INTEGER PRIMARY KEY, room TEXT, author TEXT, text TEXT);
         INSERT INTO messages (room, author, text) VALUES
           ('rust','ferris','a'),('rust','ada','b'),('rust','ferris','c'),
           ('go','gopher','d'),('zig','ziggy','e'),('zig','ziggy','f');",
    )?;
    // your query here
    Ok(())
}
```

```rust solution
use rusqlite::{Connection, Result};

fn main() -> Result<()> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch(
        "CREATE TABLE messages (id INTEGER PRIMARY KEY, room TEXT, author TEXT, text TEXT);
         INSERT INTO messages (room, author, text) VALUES
           ('rust','ferris','a'),('rust','ada','b'),('rust','ferris','c'),
           ('go','gopher','d'),('zig','ziggy','e'),('zig','ziggy','f');",
    )?;
    let mut stmt = conn.prepare(
        "SELECT room, COUNT(*) AS n, COUNT(DISTINCT author)
         FROM messages GROUP BY room ORDER BY n DESC, room",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))?;
    for row in rows {
        let (room, n, authors) = row?;
        println!("{room:5} {n} messages from {authors} author(s)");
    }
    Ok(())
}
```
:::

:::quiz
? What does `sqlx::query!` check at compile time?
+ The SQL against a real database schema, including column types
- Only that the string is non-empty
- Nothing; checks happen at run time
> It needs `DATABASE_URL` (or offline query data) while compiling.

? Why use bound parameters instead of `format!` for SQL?
+ To prevent SQL injection and let the database cache the query plan
- They are required by Rust's borrow checker
- `format!` cannot produce SQL
> User input stays data, never code.

? What happens to an uncommitted rusqlite `Transaction` when it is dropped?
- It is committed
+ It is rolled back
- The program panics
> Early returns with `?` safely undo partial work.
:::

:::checklist
- I can compare rusqlite, sqlx, Diesel and SeaORM
- I can create tables, insert with bound parameters and map query rows to structs
- I can use transactions so related changes succeed or fail together
- I know what connection pools and migrations are for
:::
