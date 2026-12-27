# postgres-kit

`postgres-kit` is a lightweight TypeScript utility library for working with PostgreSQL in Node.js. It builds on the [`pg`](https://www.npmjs.com/package/pg) driver and provides a small, consistent API for query execution, transactions, batch operations, metadata-driven writes, and a handful of reusable database helpers.

The library is intended to sit between application repositories/services and the PostgreSQL driver. It does not try to be an ORM: SQL remains visible to the application, while `postgres-kit` handles common execution and persistence patterns.

## Features

- A common `DB` / `Executor` API for parameterized SQL execution and querying.
- Transaction handling through a checked-out `pg.PoolClient`.
- Batch execution with transaction support and an option to stop when the first statement affects no rows.
- Metadata-driven insert, upsert, and update SQL generation.
- Single-record, buffered, and array-based batch writers.
- Optional mapping from PostgreSQL column names to TypeScript property names.
- Boolean value normalization for query results and configurable boolean values for writes.
- PostgreSQL health checks.
- Small adapters/repositories for string dictionaries, expiring codes/passcodes, and URL lookups.

## Installation

```bash
npm install postgres-kit
```

`pg` is declared as a runtime dependency of this package. The application creates and configures the `pg.Pool`; `postgres-kit` receives that pool.

## Quick start

```ts
import { Pool } from "pg"
import { PoolManager } from "postgres-kit"

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_DATABASE,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
})

const db = new PoolManager(pool)

interface User {
  id: number
  name: string
}

function findUser(id: string): Promise<User | null> {
  return db.queryOne<User>(
    "select id, username from users where id = $1",
    [id],
  )
}

function createUser(id: string, username: string): Promise<number> {
  return db.execute(
    "insert into users (id, username) values ($1, $2)",
    [id, username],
  )
}

async function close(): Promise<void> {
  await pool.end()
}
```

`PoolManager` exposes PostgreSQL's `$1`, `$2`, ... parameter convention through `param()` and provides the methods described below. Values should be passed in the `args` array rather than interpolated into SQL text.

## Core database API

`PoolManager` implements the exported `DB` interface. It wraps a `pg.Pool` and exposes:

| Method | Behavior |
|---|---|
| `param(i)` | Returns the PostgreSQL placeholder `$i`. |
| `execute(sql, args?)` | Executes a statement and returns its affected-row count (`rowCount`, or `0`). |
| `executeBatch(statements, requireFirstAffected?)` | Executes a list of statements and returns the sum of affected rows. For multiple statements, the pool-based implementation runs them in a transaction. |
| `query<T>(sql, args?, map?, bools?)` | Returns all rows, optionally mapping column names and normalizing selected boolean properties. |
| `queryOne<T>(sql, args?, map?, bools?)` | Returns the first row or `null` when there are no rows. |
| `executeScalar<T>(sql, args?)` | Returns the first column of the first row, or `null` when there is no row. |
| `count(sql, args?)` | Converts the scalar result to a number; returns `0` when the scalar is `null`. |
| `beginTransaction()` | Checks out a client, begins a transaction, and returns a `Transaction` executor. |

The `Executor` interface describes the common query/execute methods. `DB` adds `beginTransaction()`. `Transaction` adds `commit()` and `rollback()`.

### Query results

`queryOne` does not throw when the query returns no rows; it returns `null`. `executeScalar` reads the first enumerable property of the first returned row. `count` converts that scalar to a JavaScript number.

The optional `map` parameter is a `StringMap` in the form `{ databaseColumnName: propertyName }`. For example:

```ts
const user = await db.queryOne<User>(
  "select id, user_name from users where id = $1",
  [id],
  { user_name: "username" },
)
```

The returned object has `username` instead of `user_name`.

### Parameter helpers

The `build` module exports `param(i)` and `params(length, from?)`:

```ts
import { param, params } from "postgres-kit"

param(1)       // "$1"
params(3)      // ["$1", "$2", "$3"]
params(3, 2)   // ["$3", "$4", "$5"]
```

## Transactions

`beginTransaction()` checks out a client from the pool and sends `begin`. The returned object implements the same query/execute methods as `PoolManager`, plus `commit()` and `rollback()`.

```ts
const tx = await db.beginTransaction()

try {
  await tx.execute(
    "update users set name = $1 where id = $2",
    ["John", 100]
  )

  await tx.execute(
    "update user_audit set updated_at = $1 where id = $2",
    [new Date(), 100]
  )

  await tx.commit()
} catch (error) {
  await tx.rollback()
  throw error
}
```

`commit()` releases the checked-out client after a successful commit. `rollback()` releases it in a `finally` block. Always finish a transaction with `commit()` or `rollback()` so its client is returned to the pool.

## Batch execution

A batch is an array of `Statement` objects:

```ts
import { Statement } from "postgres-kit"

const statements: Statement[] = [
  {
    query: "insert into users(id, name) values ($1, $2)",
    params: [1, "Alice"]
  },
  {
    query: "insert into users(id, name) values ($1, $2)",
    params: [2, "Bob"]
  }
]

const affectedRows = await db.executeBatch(statements)
```

For the `PoolManager.executeBatch()` path:

- An empty list returns `0`.
- A single statement is executed directly.
- Multiple statements are executed on one checked-out client inside a transaction. On failure, the library attempts rollback and then releases the client.
- The returned number is the sum of statement `rowCount` values.
- With `requireFirstAffected = true`, statements after the first are skipped when the first statement affects no rows.

There are also lower-level helpers for an already checked-out `PoolClient`:

- `executeBatchWithClientTx(client, statements, requireFirstAffected?)` manages a transaction and releases the supplied client.
- `executeBatchWithClient(client, statements, requireFirstAffected?)` uses the supplied client without starting or ending a transaction; the caller remains responsible for the client's lifecycle and transaction boundary.

## Metadata and generated SQL

The library exports `Attribute`, `Attributes`, `DataType`, `metadata()`, `buildToSave()`, and `buildToSaveBatch()`.

An `Attributes` object describes how TypeScript properties correspond to database columns and how each property participates in writes.

```ts
import { Attributes, metadata } from "postgres-kit"

interface User {
  id: string
  username: string
  email?: string | null
  phone?: string | null
  dateOfBirth?: Date | null
}

const userModel: Attributes = {
  id: { key: true },
  username: {},
  email: {},
  phone: {},
  dateOfBirth: { column: "date_of_birth", type: "date" },
}

const userMetadata = metadata(userModel)
```

`metadata()` derives:

- `keys`: attributes marked with `key: true`;
- `fields`: property names not marked `ignored`;
- `map`: a database-column-to-property mapping when a column name differs from the property name after lowercasing;
- `bools`: attributes marked with `type: "boolean"`;
- `version`: the property marked with `version: true`, if present.

Use the derived mapping and boolean metadata when querying:

```ts
const users = await db.query<User>(
  "select id, username, email, phone, date_of_birth from users",
  [],
  userMetadata.map,
  userMetadata.bools,
)
```

### Attribute options

| Option | Meaning in the implementation |
|---|---|
| `column` | Database column name for the property. |
| `key` | Marks a primary-key property used by generated save SQL. Multiple keys are supported. |
| `default` | Value used by the insert builder when the object's property is `null` or `undefined`. |
| `noinsert` | Excludes the property from generated insert columns. |
| `noupdate` | Excludes the property from generated update assignments. |
| `ignored` | Excludes the property from generated writes and from `metadata().fields`. |
| `version` | Marks a version property. Inserts initialize it to `1`; updates increment it and, when a numeric version is supplied, include the supplied version in the update condition. |
| `type: "boolean"` | Includes the property in boolean result normalization metadata. |
| `true`, `false` | Configured values used when binding JavaScript booleans in generated SQL. `true` is also used as the comparison value when normalizing a result property. |
| `name` | Internal property-name field populated by `metadata()` and the SQL builders. |

`DataType` declares additional labels (`date`, `datetime`, `time`, `number`, `integer`, `string`, `text`, `object`, `array`, `binary`, and plural variants). In the inspected implementation, these labels do not trigger general-purpose type conversion. The special metadata behavior is for `type: "boolean"`; generated writes primarily inspect the JavaScript runtime type of each value.

### `buildToSave()` behavior

`buildToSave(obj, table, attributes, ...)` returns a `Statement` containing generated SQL and parameters.

At a high level:

- When no primary keys are configured, it builds an `INSERT`.
- When a configured primary-key value is missing (`null` or `undefined`), it builds an `INSERT`; with primary keys configured, the insert uses `ON CONFLICT (...) DO NOTHING`.
- When primary-key values are present, it generally builds an `INSERT ... ON CONFLICT (...) DO UPDATE` statement. If there are no insert columns but there are update assignments, it builds a direct `UPDATE`.
- `null` values are omitted from insert columns unless a `default` supplies a value. In an update assignment, an explicit `null` is emitted as SQL `NULL`.
- String and object values are passed as parameters. Finite numeric values and empty strings are emitted directly into the generated SQL. Boolean values are bound as parameters, using each attribute's configured `true`/`false` values when supplied.
- A version attribute is initialized to `1` on insert and incremented on update. If the object carries a numeric version value, the generated update condition also checks that version value.

The helper generates SQL identifiers from the supplied table and attribute configuration. It does not quote or parameterize table/column identifiers; use trusted, application-controlled identifiers.

## Writers

The package provides three writer classes. They accept a `pg.Pool` directly rather than a `PoolManager`.

### `SQLWriter<T>`

Writes one object using `buildToSave()` and executes the generated statement.

```ts
import { SQLWriter } from "postgres-kit"

const userWriter = new SQLWriter<User>(pool, "users", userModel)
const affectedRows = await userWriter.write({ id: "user-001", username: "alice" })
```

Constructor parameters are `(pool, table, attributes, oneIfSuccess?, map?, buildParam?)`.

- `oneIfSuccess = true` changes the result to `1` when at least one row was affected, otherwise `0`.
- `map` can transform the object before SQL generation.
- `buildParam` can override the parameter-placeholder builder; it defaults to PostgreSQL's `$n` placeholders.

### `BatchWriter<T>`

Accepts an array of objects, builds one statement per object, and submits the statements through `executeBatch()`.

```ts
import { BatchWriter } from "postgres-kit"

const users = [
  { id: "user-001", username: "alice" },
  { id: "user-002", username: "bob" },
]

const batchWriter = new BatchWriter<User>(pool, "users", userModel)
const affectedRows = await batchWriter.write(users)
```

Its `write()` result is the total affected-row count reported by batch execution. An optional `map` transforms each object before it is written.

### `BufferedBatchWriter<T>`

Accumulates objects in memory and flushes them once the configured buffer size is reached. The default size is `5000`.

```ts
import { BufferedBatchWriter } from "postgres-kit"

const users = [
  { id: "user-001", username: "alice" },
  { id: "user-002", username: "bob" },
]

const writer = new BufferedBatchWriter<User>(
  pool,
  "users",
  userModel,
  1000,
)

for (const user of users) {
  await writer.write(user)
}

// Flush any remaining objects after the loop.
await writer.flush()
```

`write()` returns `0` while the buffer is below its threshold. When the threshold is reached, it calls `flush()`. `flush()` returns the number of buffered objects after a successful batch execution (not the database affected-row count). Call `flush()` at the end of an import to persist any remainder.

## Boolean and object parameter handling

`query()` and `queryOne()` can receive a list of boolean attributes. `handleBool()` normalizes non-boolean values on those properties:

- Without a custom `true` value, the implementation treats `"true"`, `"1"`, `"t"`, `"y"`, and `"on"` as true; other non-null values become false.
- With a custom `true` value, the result is true only when the returned value equals that configured value.

For write parameters, `toArray()` converts `undefined` and `null` array entries to `null`, preserves `Date` objects, and normally leaves other objects as objects. Setting `resource.string = true` causes non-Date object parameters to be JSON-stringified before being passed to `pg`.

`resource.string` is a static process-wide setting; use it deliberately because it affects parameter conversion for all calls that pass through `toArray()` in the process.

## Health check

`PostgreSQLChecker` implements the `HealthChecker` interface and checks connectivity by acquiring a pool client and running `SELECT 1`.

```ts
import { PostgreSQLChecker } from "postgres-kit"

const checker = new PostgreSQLChecker(pool, "postgresql", 4500)
const health = await checker.check()
// { name: "postgresql", status: "UP", responseTime: ... }
```

The service name defaults to `"postgresql"` and the timeout defaults to `4500` milliseconds. `check()` returns an object with `name`, `status` (`"UP"` or `"DOWN"`), and `responseTime`; a failed check also includes the error message. It reports failures in the returned health object rather than rethrowing the check error.

## Additional repositories and adapters

### `StringAdapter`

`StringAdapter` (also exported as `StringRepository` and `StringService`) receives a table name, field name, query function, and execute function.

- `load(keyword, max?)` performs a case-insensitive prefix search using `ILIKE`, ordered by the configured field. The default limit is `20`.
- `save(values)` inserts non-empty strings and ignores conflicts on the configured field.

The table and field names are interpolated into SQL, so they must come from trusted configuration.

### `CodeRepository<ID>`

Stores a code and expiry time keyed by an ID. Its default column names are `id`, `code`, and `expiredat`; alternative names can be provided in the constructor. It exposes:

- `save(id, passcode, expiredAt)`: inserts or updates the code and expiry time for the ID;
- `load(id)`: returns `{ code, expiredAt }` or `null`;
- `delete(id)`: deletes the record for the ID.

`PasscodeRepository`, `SqlPasscodeRepository`, and `SqlCodeRepository` are exported aliases implemented as subclasses of `CodeRepository`.

The database dependency is the smaller `MinDB` interface, which requires `param()`, `execute()`, and `query()`.

### `UrlQuery<ID>` and `useUrlQuery()`

`UrlQuery` loads URL records for a list of IDs. It selects the configured ID, URL, name, and display-name columns; the returned `name` uses the display-name column when it is non-null and otherwise falls back to the name column. Rows without a URL are excluded. The default column names are `id`, `url`, `name`, and `displayname`.

`load(ids)` delegates to `query(ids)`. Empty ID lists return an empty array. `useUrlQuery()` constructs a `UrlQuery` and returns its `query` function.

## Exported utility functions

The package also exports the following lower-level helpers from `src/index.ts` and `src/build.ts`:

- SQL execution: `execute`, `query`, `queryOne`, `executeScalar`, `count`;
- batch execution: `executeBatch`, `executeBatchWithClient`, `executeBatchWithClientTx`;
- parameter/value handling: `toArray`, `param`, `params`, `toString`;
- result handling: `handleResults`, `handleBool`, `map`, `mapArray`;
- field helpers: `getFields`, `buildFields`, `getMapField`, `isEmpty`;
- metadata and SQL generation: `metadata`, `buildToSave`, `buildToSaveBatch`.

Most applications should start with `PoolManager`, then use the writer/helper classes only where their behavior fits the use case.

## Error behavior

The execute path recognizes PostgreSQL unique-violation errors (`code === "23505"`) and adds `error: "duplicate"` to the error object before rejecting. The same normalization is applied to failures handled by the pool-based batch transaction path. Query errors are rejected as received from `pg`.

## Build and package layout

The package scripts are:

```bash
npm run build:lib  # runs tsc
npm run clean:lib  # removes lib/
```

The package metadata points runtime consumers to `lib/index.js` and TypeScript consumers to `src/index.ts`. The TypeScript configuration emits JavaScript into `lib/` from `src/`.

The inspected package declares TypeScript `^3.3.3333` as a development dependency, while `tsconfig.json` specifies `module: "node16"`. These settings should be checked together: the declared TypeScript 3.x range may not understand that module setting. Align the TypeScript compiler version and `tsconfig.json` before relying on the published build script.

## Scope and design boundaries

- This is a thin PostgreSQL execution/helper library, not a full ORM.
- It does not define application entities, migrations, schema management, connection configuration, or domain-level validation.
- Applications own SQL statements and configure the `pg.Pool`.
- Generated-write metadata is optional; callers can use plain SQL with `PoolManager` instead.
- The `DataType` union is descriptive metadata, not a general runtime serializer/deserializer for every listed type.
- Table and column identifiers supplied to SQL builders/adapters are inserted into SQL text. Only data values are sent through PostgreSQL parameters; identifiers must be trusted.

## Source files

| File | Responsibility |
|---|---|
| `src/index.ts` | Pool and transaction managers, execution helpers, writers, health checker, and repository/adapters. |
| `src/build.ts` | PostgreSQL parameter placeholders, attribute metadata, and insert/upsert/update SQL generation. |
| `src/metadata.ts` | Shared interfaces and types for database execution, statements, attributes, and transactions. |

### Example
- [admin](https://github.com/fintech-product/admin): SSR Admin Application
- [admin-service](https://github.com/fintech-product/admin-service): Admin Backend Microservice
- [sql-simple-modular-sample](https://github.com/source-code-template/sql-simple-modular-sample): RESI API with express and postgres

## License

MIT

# postgres-kit

A lightweight TypeScript PostgreSQL data-access toolkit built on top of [`pg`](https://www.npmjs.com/package/pg).

It provides a small abstraction around PostgreSQL connections and transactions, plus metadata-driven insert/update builders, batch writers, result mapping, boolean conversion, and health checking.

## Features

* PostgreSQL connection pooling through `pg.Pool`
* Simple `query`, `queryOne`, `execute`, `executeScalar`, and `count` APIs
* Explicit transaction support
* Transactional batch execution
* Metadata-driven insert/update/upsert generation
* Optimistic version support
* Batch and buffered batch writers
* Result field mapping
* Boolean value conversion
* PostgreSQL health checking
* Custom PostgreSQL parameter builders

## Installation

Install PostgreSQL client support:

```bash
npm install pg postgres-kit
```

This library is written in TypeScript and expects a PostgreSQL client compatible with the `pg` package.

## Basic usage

```ts
import { Pool } from "pg"
import { PoolManager } from "postgres-kit"

const pool = new Pool({
  host: "localhost",
  port: 5432,
  database: "mydb",
  user: "postgres",
  password: "secret",
})

const db = new PoolManager(pool)

const users = await db.query<User>(
  "select id, name from users where active = $1",
  [true],
)

const affectedRows = await db.execute(
  {
    query: "update users set status = $1 where id = $2",
    params: [true, 100]
  }
)

console.log(users)
```

## Query API

`PoolManager` implements the `DB` interface:

```ts
interface DB {
  driver: string

  param(i: number): string

  execute(sql: string, args?: any[]): Promise<number>

  executeBatch(
    statements: Statement[],
    requireFirstAffected?: boolean,
  ): Promise<number>

  query<T>(
    sql: string,
    args?: any[],
    map?: StringMap,
    bools?: Attribute[],
  ): Promise<T[]>

  queryOne<T>(
    sql: string,
    args?: any[],
    map?: StringMap,
    bools?: Attribute[],
  ): Promise<T | null>

  executeScalar<T>(
    sql: string,
    args?: any[],
  ): Promise<T | null>

  count(
    sql: string,
    args?: any[],
  ): Promise<number>

  beginTransaction(): Promise<Transaction>
}
```

### `query`

Returns all rows:

```ts
const users = await db.query<User>(
  "select id, name from users",
)
```

### `queryOne`

Returns the first row or `null`:

```ts
const user = await db.queryOne<User>(
  "select id, name from users where id = $1",
  [id],
)
```

### `execute`

Executes a statement and returns the affected-row count:

```ts
const affectedRows = await db.execute(
  "update users set active = $1 where id = $2",
  [true, id],
)
```

### `executeScalar`

Returns the first column of the first row:

```ts
const count = await db.executeScalar<number>(
  "select count(*) from users",
)
```

### `count`

A convenience wrapper around `executeScalar`:

```ts
const count = await db.count(
  "select count(*) from users where active = $1",
  [true],
)
```

## Transactions

Use `beginTransaction()` when several operations must succeed or fail together.

```ts
const tx = await db.beginTransaction()

try {
  await tx.execute(
    "update accounts set balance = balance - $1 where id = $2",
    [100, sourceId],
  )

  await tx.execute(
    "update accounts set balance = balance + $1 where id = $2",
    [100, destinationId],
  )

  await tx.commit()
} catch (err) {
  await tx.rollback()
  throw err
}
```

`rollback()` releases the underlying pooled client even when the rollback query itself fails.

## Metadata

The library can describe object fields using `Attributes`:

```ts
const userModel: Attributes = {
  id: {
    key: true,
    column: "id",
  },

  name: {
    column: "user_name",
  },

  active: {
    type: "boolean",
  },

  version: {
    type: "integer",
    version: true,
  },
}
```

Supported attribute options include:

| Option     | Description                                                        |
| ---------- | ------------------------------------------------------------------ |
| `key`      | Marks a primary/key field used to identify existing records        |
| `column`   | PostgreSQL column name when it differs from the object property    |
| `type`     | Declares the logical data type                                     |
| `default`  | Value used when the object field is `null`/`undefined` during save |
| `noinsert` | Excludes the field from inserts                                    |
| `noupdate` | Excludes the field from updates                                    |
| `version`  | Marks the optimistic-lock/version field                            |
| `ignored`  | Excludes the field from persistence                                |
| `true`     | Database representation of boolean `true`                          |
| `false`    | Database representation of boolean `false`                         |

## Saving objects

`buildToSave()` generates a PostgreSQL statement from an object and its metadata.

For example:

```ts
const attributes: Attributes = {
  id: { key: true },
  name: {},
  active: { type: "boolean" },
  version: { type: "integer", version: true },
}
```

A writer can then persist objects without manually creating the insert/update SQL.

## `SQLWriter`

`SQLWriter<T>` writes one object at a time.

```ts
const writer = new SQLWriter<User>(
  pool,
  "users",
  userModel,
)

const affectedRows = await writer.write({
  id: 1,
  name: "Alice",
  active: true,
  version: 1,
})
```

The optional `map` function can transform the application object before saving:

```ts
const writer = new SQLWriter<User>(
  pool,
  "users",
  userModel,
  false,
  (user) => ({
    ...user,
    name: user.name.trim(),
  }),
)
```

The `oneIfSuccess` option makes `write()` return `1` when at least one row is affected and `0` otherwise.

## `BatchWriter`

`BatchWriter<T>` accepts an array and executes the generated statements as a batch.

```ts
const writer = new BatchWriter<User>(
  pool,
  "users",
  userModel,
)

const affectedRows = await writer.write(users)
```

For multiple statements, the batch is executed inside a transaction.

## `BufferedBatchWriter`

`BufferedBatchWriter<T>` accumulates objects until the configured buffer size is reached.

```ts
const writer = new BufferedBatchWriter<User>(
  pool,
  "users",
  userModel,
  5000,
)

for (const user of users) {
  await writer.write(user)
}

// Flush remaining objects
await writer.flush()
```

This is useful when processing large streams or imports without creating one database operation per object.

## Optimistic versioning

An attribute can be marked as the version field:

```ts
const attributes: Attributes = {
  id: {
    key: true,
  },

  name: {},

  version: {
    type: "integer",
    version: true,
  },
}
```

When updating an existing object, the version value is used as an optimistic-lock check and the stored version is incremented.

Conceptually, the generated SQL follows this pattern:

```sql
update users
set name = $1,
    version = users.version + 1
where id = $2
  and version = 7
```

This allows applications to detect stale updates.

## Result mapping

`query()` can map PostgreSQL column names back to object property names.

For example:

```ts
const map = {
  user_name: "name",
  created_at: "createdAt",
}

const users = await db.query<User>(
  "select user_name, created_at from users",
  [],
  map,
)
```

The result is mapped to:

```ts
{
  name: "Alice",
  createdAt: "..."
}
```

## Boolean conversion

Boolean fields can be described with metadata:

```ts
const attributes: Attributes = {
  active: {
    type: "boolean",
  },
}
```

`handleBool()` converts common PostgreSQL/string representations such as:

```text
true
false
1
0
t
f
y
on
```

Custom true/false values are also supported:

```ts
const attributes: Attributes = {
  active: {
    type: "boolean",
    true: 1,
    false: 0,
  },
}
```

## Batch execution

Statements can be executed directly:

```ts
const statements: Statement[] = [
  {
    query: "update users set active = $1 where id = $2",
    params: [true, 1],
  },
  {
    query: "update users set active = $1 where id = $2",
    params: [true, 2],
  },
]

const affectedRows = await db.executeBatch(statements)
```

By default, multiple statements are executed inside one transaction.

### `requireFirstAffected`

When enabled, execution of subsequent statements requires the first statement to affect at least one row:

```ts
await db.executeBatch(statements, true)
```

This is useful for workflows where the first operation determines whether the remaining operations should proceed.

## PostgreSQL parameters

The default PostgreSQL parameter format is:

```ts
db.param(1) // "$1"
db.param(2) // "$2"
```

The builder can also accept a custom parameter function:

```ts
const buildParam = (i: number) => `$${i}`
```

## Health checking

`PostgreSQLChecker` can be used to expose PostgreSQL health status:

```ts
const checker = new PostgreSQLChecker(
  pool,
  "postgresql",
  4500,
)

const result = await checker.check()
```

A successful check returns a structure similar to:

```ts
{
  name: "postgresql",
  status: "UP",
  responseTime: 12
}
```

A failed check returns:

```ts
{
  name: "postgresql",
  status: "DOWN",
  error: "Connection timeout",
  responseTime: 4501
}
```

For Kubernetes probes running every 5 seconds, a timeout below the probe interval is recommended so the application has some margin before the next probe.

## Error handling

Duplicate-key PostgreSQL errors (`23505`) are annotated with:

```ts
error.error === "duplicate"
```

The original PostgreSQL error is still propagated.

Example:

```ts
try {
  await db.execute(
    "insert into users(id) values($1)",
    [1],
  )
} catch (err: any) {
  if (err.error === "duplicate") {
    // handle duplicate key
  }

  throw err
}
```

## Important security note

Values passed through `params` are sent to PostgreSQL as query parameters and should be used for dynamic data.

Table names, column names, and other SQL identifiers are currently constructed directly by the SQL builder. They should therefore come only from trusted application metadata/configuration and **must not be populated directly from untrusted user input**.

For example, do not do this with user-controlled input:

```ts
const table = request.query.table

buildToSave(data, table, attributes)
```

Prefer a fixed allow-list of table names.

## Resource lifecycle

`PoolManager` uses a `pg.Pool`, while `PoolClientManager` represents a checked-out transaction client.

Transactions should always follow this lifecycle:

```text
beginTransaction()
      │
      ├── execute/query/...
      │
      ├── commit()
      │
      └── rollback() on failure
```

Do not keep using a transaction object after it has been committed or rolled back.

## API overview

### Core classes

```text
PoolManager
  ├── query()
  ├── queryOne()
  ├── execute()
  ├── executeScalar()
  ├── count()
  ├── executeBatch()
  └── beginTransaction()

PoolClientManager
  ├── query()
  ├── queryOne()
  ├── execute()
  ├── executeScalar()
  ├── count()
  ├── executeBatch()
  ├── commit()
  └── rollback()

SQLWriter<T>
BatchWriter<T>
BufferedBatchWriter<T>

PostgreSQLChecker
```

### Core helper functions

```text
param()
params()
metadata()
buildToSave()
buildToSaveBatch()
execute()
query()
queryOne()
executeScalar()
count()
executeBatch()
handleResults()
handleBool()
map()
mapArray()
buildFields()
getFields()
getMapField()
```

## License

MIT

## Status

This is a small, low-level PostgreSQL utility layer intended to keep database access code concise while still allowing callers to work directly with PostgreSQL SQL.


A lightweight PostgreSQL database toolkit for TypeScript and Node.js, built on top of [`pg`](https://www.npmjs.com/package/pg).

`postgres-kit` provides a simple `Executor` abstraction for SQL execution, querying, transactions, scalar queries, batch execution, parameter handling, result mapping, and boolean conversion.

It stays close to SQL and PostgreSQL rather than trying to become an ORM.

```text
Application
    │
    ▼
DB / Transaction interfaces
    │
    ├── PoolManager
    │      └── pg.Pool
    │
    └── PoolClientManager
           └── pg.PoolClient
    │
    ▼
Low-level functions
    ├── execute()
    ├── query()
    ├── queryOne()
    ├── executeScalar()
    ├── count()
    └── executeBatch()
    │
    ▼
   pg
```

In the [`core-ts`](https://github.com/core-ts) ecosystem, [`postgres-kit`](https://www.npmjs.com/package/postgres-kit) is the PostgreSQL adapter. It provides execution utilities, repositories, batch processing, stream processing, health checks, and PostgreSQL-specific implementations while reusing the database-independent abstractions from [**sql-core**](https://www.npmjs.com/package/sql-core).

### Example
- [admin](https://github.com/fintech-product/admin): SSR Admin Application
- [admin-service](https://github.com/fintech-product/admin-service): Admin Backend Microservice
- [sql-simple-modular-sample](https://github.com/source-code-template/sql-simple-modular-sample): RESI API with express and postgres

## Features

* PostgreSQL connection pool management
* Simple `Executor` abstraction
* Parameterized SQL queries
  * PostgreSQL parameter placeholders (`$1`, `$2`, ...)
* Result field mapping
  * Boolean value conversion
* Transaction support
* `execute()` for INSERT, UPDATE, DELETE, and other commands
* `query()` for multiple rows
* `queryOne()` for a single row
* `executeScalar()` for scalar queries such as `COUNT`, `MAX`, and `MIN`
* `count()` convenience method
* Batch SQL execution
* Transactional batch execution
* JSON parameter handling
* Duplicate-key error normalization

## Installation

```bash
npm install postgres-kit
```

## Architecture

The main abstraction is `Executor`:

```text
                    Executor
                       │
             ┌─────────┴─────────┐
             │                   │
            DB              Transaction
             │                   │
        PoolManager       PoolClientManager
             │                   │
           Pool              PoolClient
```

* `Executor` defines common database operations.
* `DB` extends `Executor` and provides transaction creation.
* `Transaction` extends `Executor` and provides `commit()` and `rollback()`.
* `PoolManager` implements `DB` and manages a PostgreSQL `Pool`.
* `PoolClientManager` implements `Transaction` and manages a PostgreSQL `PoolClient`.

This keeps application and repository code independent from the details of `pg.Pool` and `pg.PoolClient`.

## Creating a Pool

```ts
import { createPool, PoolManager } from "postgres-kit"

const pool = createPool({
    host: "localhost",
    port: 5432,
    database: "mydb",
    user: "postgres",
    password: "password",
    max: 10,
    min: 1,
    idleTimeoutMillis: 30000
})

const db = new PoolManager(pool)
```

A connection string can also be provided:

```ts
const pool = createPool({
    connectionString: process.env.DATABASE_URL
})

const db = new PoolManager(pool)
```

## Executor

The `Executor` interface provides the common database API:

```ts
interface Executor {
  driver: string
  param(i: number): string
  execute(sql: string, args?: any[], ctx?: any): Promise<number>
  executeBatch(statements: Statement[], requireFirstAffected?: boolean, ctx?: any): Promise<number>
  query<T>(sql: string, args?: any[], map?: StringMap, bools?: Attribute[], ctx?: any): Promise<T[]>
  queryOne<T>(sql: string, args?: any[], map?: StringMap, bools?: Attribute[], ctx?: any): Promise<T | null>
  executeScalar<T>(sql: string, args?: any[], ctx?: any): Promise<T | null>
  count(sql: string, args?: any[], ctx?: any): Promise<number>
}
```

Repositories can therefore depend on `Executor` instead of directly depending on `pg`.

## SQL Parameters

PostgreSQL uses numbered parameters:

```ts
db.param(1) // "$1"
db.param(2) // "$2"
db.param(3) // "$3"
```

Example:

```ts
const user = await db.queryOne<User>(
  "SELECT id, name, email FROM users WHERE id = $1",
  [userId]
)
```

Using parameters instead of string interpolation keeps values separate from SQL.

## Execute

Use `execute()` for commands where you need the affected row count.

```ts
const affectedRows = await db.execute(
  "UPDATE users SET name = $1 WHERE id = $2",
  ["Alice", 10]
)
```

The result is the number of affected rows.

For example:

```ts
if (affected > 0) {
  console.log("User updated")
}
```

## Query

Use `query()` when multiple rows are expected.

```ts
interface User {
  id: number
  name: string
  email: string
}

const users = await db.query<User>(
  `SELECT id, name, email FROM users ORDER BY id`
)
```

The result is:

```ts
User[]
```

## Query One

Use `queryOne()` when only one record is needed.

```ts
const user = await db.queryOne<User>(
  `SELECT id, name, email FROM users WHERE id = $1`,
  [userId]
)
```

The result is:

```ts
User | null
```

If no record exists, `queryOne()` returns `null`.


## Result Mapping
There are two important result transformations:

```
query()
  │
  ▼
handleResults()
  ├── mapArray()
  └── handleBool()
```

### Field mapping
`StringMap`:
```ts
export interface StringMap {
  [key: string]: string
}
```

allows:
```
database column → object property
```
For example:
```
user_id → userId
first_name → firstName
```
`mapArray()` performs this transformation.

This is particularly useful if SQL/database naming conventions differ from TypeScript conventions.

### Boolean normalization

`handleBool()` is another useful compatibility feature.

It recognizes:
```
true
1
t
y
on
```
as `true`; otherwise it converts the value to `false`.

It also supports custom true values:
```
field.true
```

So you can conceptually map:
```
"Y" → true
"N" → false
```

This makes sense in a database abstraction layer because different databases and legacy schemas frequently represent boolean values differently.

#### Example

For example, suppose PostgreSQL returns:

```text
user_id
first_name
last_name
```

A mapping can be supplied:

```ts
const users = await db.query<User>(
  "SELECT user_id, first_name, last_name FROM users",
  undefined,
  {
    user_id: "id",
    first_name: "firstName",
    last_name: "lastName"
  }
)
```

The result becomes:

```ts
{
  id: 1,
  firstName: "John",
  lastName: "Smith"
}
```

The mapping is applied by `mapArray()`.

## Execute Scalar

`executeScalar()` is intended for queries that return a single scalar value.

It is particularly useful for queries such as:

```sql
SELECT COUNT(*)
SELECT MAX(id)
SELECT MIN(id)
```

Example:

```ts
const maxId = await db.executeScalar<number>(
  "SELECT MAX(id) FROM users"
)
```

Another example:

```ts
const total = await db.executeScalar<number>(
  "SELECT COUNT(*) FROM users"
)
```

The result type is:

```ts
T | null
```

The method returns the first column of the first returned row.

## Count

For count queries, `count()` provides a convenient numeric API:

```ts
const total = await db.count(
  "SELECT COUNT(*) FROM users"
)
```

The result is always a `number`.

If the scalar result is `null`, `count()` returns `0`.

```ts
const total: number = await db.count(
  "SELECT COUNT(*) FROM users"
)
```

## Transactions
Transaction creation is straightforward:

```
pool.connect()
      │
      ▼
    BEGIN
      │
      ▼
PoolClientManager
      │
      ├── execute
      ├── query
      ├── ...
      ├── commit
      └── rollback
```
`beginTransaction()` obtains a dedicated `PoolClient`, executes `BEGIN`, and wraps it in `PoolClientManager`.

The intended application pattern is therefore something like:

```ts
const tx = await db.beginTransaction()

try {
  await tx.execute(...)
  await tx.execute(...)
  await tx.commit()
} catch (e) {
  await tx.rollback()
  throw e
}
```

Create a transaction with `beginTransaction()`:

```ts
const tx = await db.beginTransaction()

try {
  await tx.execute(
    "UPDATE accounts SET balance = balance - $1 WHERE id = $2",
    [100, sourceAccountId]
  )

  await tx.execute(
    "UPDATE accounts SET balance = balance + $1 WHERE id = $2",
    [100, destinationAccountId]
  )

  await tx.commit()
} catch (err) {
  await tx.rollback()
  throw err
}
```

A transaction implements the same `Executor` interface, so queries and commands can be executed through `tx` exactly like they are through `db`.

```text
DB
 │
 └── beginTransaction()
          │
          ▼
     Transaction
          │
          ├── execute()
          ├── query()
          ├── queryOne()
          ├── executeScalar()
          ├── count()
          ├── commit()
          └── rollback()
```

## Batch Execution

There are actually two batch implementations:
```
executeBatch()
    │
    └── executeBatchWithClientTx()

executeBatchWithClient()
```
`executeBatch()` obtains a client and creates a transaction, then executes multiple SQL statements.
```
Pool
 │
 └── connect()
      │
      ▼
   BEGIN
      │
      ├── statement 1
      ├── statement 2
      ├── statement 3
      │
      ▼
   COMMIT
```
This is a good design because multiple statements should generally execute atomically when batch semantics imply a transaction

For example:
```ts
const statements = [
  {
    query: "UPDATE users SET active = false WHERE id = $1",
    params: [1]
  },
  {
    query: "DELETE FROM sessions WHERE user_id = $1",
    params: [1]
  }
]

const affectedRows = await db.executeBatch(statements)
```

When multiple statements are supplied through `PoolManager`, the batch is executed using a transaction.

Conceptually:

```text
connect
   ↓
BEGIN
   ↓
execute statements
   ↓
COMMIT
   ↓
release client
```

If execution fails:

```text
connect
   ↓
BEGIN
   ↓
execute
   ↓
ERROR
   ↓
ROLLBACK
   ↓
release client
```

## `requireFirstAffected`

`executeBatch()` supports an optional `requireFirstAffected` flag.

```ts
await db.executeBatch(statements, true)
```

When `requireFirstAffected` is `true`, the first statement determines whether the remaining statements are executed.

If the first statement affects at least one row:

```text
statement 1
    │
    ├── rowCount > 0
    │
    ▼
statement 2
    ↓
statement 3
    ↓
...
```

If the first statement affects zero rows:

```text
statement 1
    │
    └── rowCount = 0
            ↓
       stop remaining statements
```

The batch still completes its transaction lifecycle.

## Executing a Batch on an Existing Client

When a transaction or an existing `PoolClient` already exists, `executeBatchWithClient()` can execute statements without creating another transaction.

```ts
await executeBatchWithClient(
  client,
  statements
)
```

This is useful when transaction ownership belongs to the caller.

The distinction is:

```text
executeBatch()
    owns connection + transaction lifecycle

executeBatchWithClient()
    uses caller's existing client
```

## Parameter Normalization

Parameters are normalized before being passed to PostgreSQL.

`toArray()` handles:

* `undefined` → `null`
* `null` → `null`
* `Date` → unchanged
* objects → object or JSON string depending on configuration
* primitive values → unchanged

Example:

```ts
await db.execute(
  "INSERT INTO users(name, metadata) VALUES ($1, $2)",
  [
    "John",
    {
      role: "admin"
    }
  ]
)
```

When `resource.string` is enabled, object parameters are serialized using `JSON.stringify()`.

## Dynamic SQL Field Helpers

### `getFields()`

`getFields()` optionally filters a requested field list against an allowed list.

```ts
const fields = getFields(
  ["id", "name", "invalid"],
  ["id", "name", "email"]
)
```

The resulting fields are:
```text
id
name
```

### `buildFields()`

`buildFields()` produces a comma-separated SQL field list.

```ts
const sqlFields = buildFields(
  ["id", "name", "invalid"],
  ["id", "name", "email"]
)
```

Result:

```text
id,name
```

When no valid fields are available, `buildFields()` returns:

```text
*
```

Dynamic field names should still come from trusted or validated input because SQL parameters cannot be used for identifiers.

```ts
SELECT ${buildFields(fields, allowedFields)}
FROM users
```
For example:
```ts
SELECT ${buildFields(["id", "name", "password", "status"], ["id", "name", "status"])}
FROM users
```

returns:

```ts
SELECT id, name, status
FROM users
```

### `getMapField()`

`getMapField()` returns a mapped field name when a mapping exists:

```ts
const field = getMapField(
  "user_id",
  {
    user_id: "id"
  }
)
```

Result:

```text
id
```

## Duplicate-Key Errors

PostgreSQL reports unique constraint violations using error code `23505`.

`postgres-kit` normalizes this error by adding:

```ts
err.error = "duplicate"
```

This allows higher-level repository code to handle duplicate records without depending directly on the PostgreSQL error code.

Example:

```ts
try {
  await db.execute(
    "INSERT INTO users(email) VALUES ($1)",
    [email]
  )
} catch (err) {
  if (err.error === "duplicate") {
    // Handle duplicate record
  }

  throw err
}
```

## Database Metadata

The library defines `Attribute` metadata that can be used by higher-level repository/data-access components:

```ts
interface Attribute {
  name?: string
  column?: string
  type?: DataType
  default?: string | number | Date | boolean
  key?: boolean
  noinsert?: boolean
  noupdate?: boolean
  version?: boolean
  ignored?: boolean
  true?: string | number
  false?: string | number
}
```

The metadata supports database/property information, field behavior, version fields, and boolean representations.

## PostgreSQL Driver

`postgres-kit` identifies itself as:

```ts
db.driver === "postgres"
```

PostgreSQL parameter placeholders are generated using:

```ts
db.param(1) // "$1"
db.param(2) // "$2"
```

This keeps the higher-level executor API independent of the exact parameter syntax.

## Health Check

Built-in PostgreSQL health checker.

Designed for cloud-native deployments.

Features:

* Connection validation
* Query validation
* Response time measurement
* Configurable timeout
* Kubernetes readiness and liveness probes

Example:

```typescript
const checker = new PostgreSQLChecker(pool);
const result = await checker.check();
```

---

## Design Philosophy

`postgres-kit` intentionally stays close to SQL.

It does not attempt to provide:

* entity tracking
* lazy loading
* relationships
* change tracking
* migrations
* query builders
* an ORM-style entity model

Instead, it focuses on providing a small and reusable database execution layer:

```text
Application
     │
     ▼
Repository
     │
     ▼
postgres-kit
     │
     ▼
    pg
     │
     ▼
 PostgreSQL
```

## Ecosystem
[`postgres-kit`](https://www.npmjs.com/package/postgres-kit) can work with [`sql-core`](https://www.npmjs.com/package/sql-core) and [`query-mappers`](https://www.npmjs.com/package/query-mappers). They separate responsibilities into independent layers.

* SQL generation belongs to [`sql-core`](https://www.npmjs.com/package/sql-core)
* Object mapping belongs to [`query-mappers`](https://www.npmjs.com/package/query-mappers)
* PostgreSQL execution belongs to [`postgres-kit`](https://www.npmjs.com/package/postgres-kit)

This architecture keeps applications lightweight, modular, and easy to maintain.

```text
 Application
      │
      ▼
 Repository (sql-core)
      │
      ▼
 postgres-kit
      │
      ▼
  PostgreSQL
```

### Responsibilities

| Package                                                        | Responsibility                                                        |
|----------------------------------------------------------------| --------------------------------------------------------------------- |
| [`postgres-kit`](https://www.npmjs.com/package/postgres-kit)   | PostgreSQL execution, repositories, writers, streaming, health checks |
| [`sql-core`](https://www.npmjs.com/package/sql-core)           | Database-independent repositories, CRUD, SQL builders, transactions   |
| [`query-mappers`](https://www.npmjs.com/package/query-mappers) | Maps database rows to TypeScript models                               |

## License

MIT
