// Course outline. Sections follow roadmap.sh/rust in order; the networking
// track is an extra branch. Each lesson id maps to content/lessons/<id>.md,
// whose front matter holds its title, summary and the roadmap nodes it covers.

export const sections = [
  {
    id: 'intro', title: 'Introduction', path: 'intro',
    blurb: 'What Rust is for, and a working toolchain on your machine.',
    lessons: ['what-is-rust', 'setup'],
  },
  {
    id: 'basics', title: 'Syntax and semantics', path: 'basics',
    blurb: 'Bindings, types, control flow, functions and pattern matching.',
    lessons: ['variables', 'control-flow', 'functions', 'pattern-matching'],
  },
  {
    id: 'constructs', title: 'Constructs', path: 'constructs',
    blurb: 'Model your data with structs and enums, give it behaviour with impl and traits.',
    lessons: ['structs', 'enums', 'impl-blocks', 'traits'],
  },
  {
    id: 'data', title: 'Data structures', path: 'data',
    blurb: 'Scalars, compound types, strings and the standard collections.',
    lessons: ['scalars', 'tuples-arrays', 'strings', 'vectors', 'hashmaps', 'more-collections'],
  },
  {
    id: 'ownership', title: 'Ownership system', path: 'ownership',
    blurb: 'The idea that makes Rust Rust: owners, moves, borrows and where values live.',
    lessons: ['ownership-rules', 'borrowing', 'stack-heap'],
  },
  {
    id: 'smart', title: 'Smart pointers and shared state', path: 'smart',
    blurb: 'Box, Rc, Arc, ordered maps, locks and channels.',
    lessons: ['box', 'rc-arc', 'btree', 'locks', 'channels'],
  },
  {
    id: 'errors', title: 'Error handling', path: 'errors',
    blurb: 'Option, Result, the ? operator and error types of your own.',
    lessons: ['option-result', 'error-propagation', 'custom-errors'],
  },
  {
    id: 'modules', title: 'Modules and crates', path: 'modules',
    blurb: 'Organise code, depend on other crates, publish your own.',
    lessons: ['modules', 'cargo-deps', 'publishing'],
  },
  {
    id: 'testing', title: 'Testing', path: 'testing',
    blurb: 'Unit, integration, mock and property-based tests.',
    lessons: ['testing', 'mocking-proptest'],
  },
  {
    id: 'concurrency', title: 'Concurrency and parallelism', path: 'concurrency',
    blurb: 'Threads, atomics, and async/await.',
    lessons: ['threads', 'atomics', 'async-await'],
  },
  {
    id: 'generics', title: 'Traits and generics', path: 'generics',
    blurb: 'Trait objects, bounds, associated types and type-level tricks.',
    lessons: ['trait-objects', 'trait-bounds', 'type-level'],
  },
  {
    id: 'lifetimes', title: 'Lifetimes and the borrow checker', path: 'lifetimes',
    blurb: 'Annotations, elision rules and variance.',
    lessons: ['lifetime-annotations', 'lifetime-elision', 'variance'],
  },
  {
    id: 'macros', title: 'Macros and metaprogramming', path: 'macros',
    blurb: 'macro_rules!, procedural macros and small DSLs.',
    lessons: ['macro-rules', 'proc-macros', 'dsl'],
  },
  {
    id: 'ecosystem', title: 'Ecosystem and libraries', path: 'ecosystem',
    blurb: 'The crates people reach for, by job, plus docs, debugging and profiling.',
    lessons: ['eco-web', 'eco-async', 'eco-net', 'eco-serde', 'eco-database', 'eco-crypto', 'eco-cli',
      'eco-games-gui', 'eco-embedded', 'eco-wasm', 'debugging', 'rustdoc', 'performance'],
  },
  {
    id: 'crates-backend', title: 'Crates: backend and web', path: 'crates-backend',
    blurb: 'Deep dives into the crates behind most Rust services: Tokio, Axum, Reqwest, SQLx and tracing.',
    lessons: ['lib-tokio', 'lib-axum', 'lib-reqwest', 'lib-sqlx', 'lib-tracing'],
  },
  {
    id: 'crates-everyday', title: 'Crates: everyday workhorses', path: 'crates-everyday',
    blurb: 'The crates nearly every Rust program touches: clap, regex, chrono, and ids and encodings.',
    lessons: ['lib-clap', 'lib-regex', 'lib-chrono', 'lib-ids-bytes'],
  },
  {
    id: 'crates-platforms', title: 'Crates: mobile, desktop, games', path: 'crates-platforms',
    blurb: 'Take Rust to other platforms: UniFFI for Android and iOS, Tauri for desktop apps, Bevy for games.',
    lessons: ['lib-mobile-ffi', 'lib-tauri', 'lib-bevy'],
  },
  {
    id: 'networking', title: 'Networking and sockets', path: 'net', track: 'net',
    blurb: 'From IP and ports to TCP and UDP sockets, async servers, HTTP by hand and a chat server.',
    lessons: ['net-fundamentals', 'tcp-basics', 'tcp-io', 'multi-client', 'udp', 'nonblocking',
      'tokio-net', 'http-scratch', 'protocols', 'net-production', 'chat-capstone'],
  },
];
