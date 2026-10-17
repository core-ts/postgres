import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg"
import { buildToSave, buildToSaveBatch, metadata, param } from "./build"
import { Attribute, Attributes, DB, Statement, StringMap, Transaction } from "./metadata"

export * from "./build"
export * from "./metadata"

// tslint:disable-next-line:class-name
export class resource {
  static string?: boolean
}
// tslint:disable-next-line:max-classes-per-file
export class PoolManager implements DB {
  constructor(protected pool: Pool) {
    this.param = this.param.bind(this)
    this.execute = this.execute.bind(this)
    this.executeBatch = this.executeBatch.bind(this)
    this.query = this.query.bind(this)
    this.queryOne = this.queryOne.bind(this)
    this.executeScalar = this.executeScalar.bind(this)
    this.count = this.count.bind(this)
    this.beginTransaction = this.beginTransaction.bind(this)
  }
  driver = "postgres"
  param(i: number): string {
    return "$" + i
  }
  async beginTransaction(): Promise<Transaction> {
    const client = await this.pool.connect()
    try {
      await client.query("begin")
      const clientManager = new PoolClientManager(client)
      return clientManager
    } catch (err) {
      try {
        client.release()
      } catch (er2) {
        console.error("error when release PoolClient in beginTransaction. Details: " + JSON.stringify(er2))
      }
      throw err
    }
  }
  execute(sql: string, args?: any[]): Promise<number> {
    return execute(this.pool, sql, args)
  }
  executeBatch(statements: Statement[], requireFirstAffected?: boolean): Promise<number> {
    return executeBatch(this.pool, statements, requireFirstAffected)
  }
  query<T>(sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T[]> {
    return query(this.pool, sql, args, m, bools)
  }
  queryOne<T>(sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T | null> {
    return queryOne(this.pool, sql, args, m, bools)
  }
  executeScalar<T>(sql: string, args?: any[]): Promise<T | null> {
    return executeScalar<T>(this.pool, sql, args)
  }
  count(sql: string, args?: any[]): Promise<number> {
    return count(this.pool, sql, args)
  }
}
// tslint:disable-next-line:max-classes-per-file
export class PoolClientManager implements Transaction {
  constructor(protected client: PoolClient) {
    this.param = this.param.bind(this)
    this.execute = this.execute.bind(this)
    this.executeBatch = this.executeBatch.bind(this)
    this.query = this.query.bind(this)
    this.queryOne = this.queryOne.bind(this)
    this.executeScalar = this.executeScalar.bind(this)
    this.count = this.count.bind(this)
    this.commit = this.commit.bind(this)
    this.rollback = this.rollback.bind(this)
  }
  driver = "postgres"
  param(i: number): string {
    return "$" + i
  }
  async commit(): Promise<void> {
    await this.client.query("commit")
    this.client.release()
  }
  async rollback(): Promise<void> {
    try {
      await this.client.query("rollback")
    } finally {
      this.client.release()
    }
  }
  execute(sql: string, args?: any[]): Promise<number> {
    return execute(this.client, sql, args)
  }
  executeBatch(statements: Statement[], requireFirstAffected?: boolean): Promise<number> {
    return executeBatchWithClient(this.client, statements, requireFirstAffected)
  }
  query<T>(sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T[]> {
    return query(this.client, sql, args, m, bools)
  }
  queryOne<T>(sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T | null> {
    return queryOne(this.client, sql, args, m, bools)
  }
  executeScalar<T>(sql: string, args?: any[]): Promise<T | null> {
    return executeScalar<T>(this.client, sql, args)
  }
  count(sql: string, args?: any[]): Promise<number> {
    return count(this.client, sql, args)
  }
}
function buildError(err: any): any {
  if (err && typeof err === "object" && err.code === "23505") {
    err.error = "duplicate"
  }
  return err
}
export interface Query {
  query<R extends QueryResultRow = any, I extends any[] = any[]>(queryText: string, values: I, callback: (err: Error, result: QueryResult<R>) => void): void
}
export function execute(client: Query, sql: string, args?: any[]): Promise<number> {
  const p = toArray(args)
  return new Promise<number>((resolve, reject) => {
    return client.query(sql, p, (err, results) => {
      if (err) {
        buildError(err)
        return reject(err)
      } else {
        return resolve(results.rowCount ? results.rowCount : 0)
      }
    })
  })
}
export function query<T>(client: Query, sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T[]> {
  const p = toArray(args)
  return new Promise<T[]>((resolve, reject) => {
    return client.query<QueryResult>(sql, p, (err, results) => {
      if (err) {
        return reject(err)
      } else {
        return resolve(handleResults(results.rows as any, m, bools))
      }
    })
  })
}
export function queryOne<T>(client: Query, sql: string, args?: any[], m?: StringMap, bools?: Attribute[]): Promise<T | null> {
  return query<T>(client, sql, args, m, bools).then((r) => {
    return r && r.length > 0 ? r[0] : null
  })
}
export function executeScalar<T>(client: Query, sql: string, args?: any[]): Promise<T | null> {
  return queryOne<T>(client, sql, args).then((r) => {
    if (!r) {
      return null
    } else {
      const keys = Object.keys(r)
      return (r as any)[keys[0]]
    }
  })
}
export function count(client: Query, sql: string, args?: any[]): Promise<number> {
  return executeScalar<number>(client, sql, args).then((res) => (res !== null ? Number(res) : 0))
}

export function executeBatch(pool: Pool, statements: Statement[], requireFirstAffected?: boolean): Promise<number> {
  if (!statements || statements.length === 0) {
    return Promise.resolve(0)
  } else if (statements.length === 1) {
    return execute(pool, statements[0].query, toArray(statements[0].params))
  }
  return pool.connect().then((client) => {
    return executeBatchWithClientTx(client, statements, requireFirstAffected)
  })
}
export async function executeBatchWithClientTx(client: PoolClient, statements: Statement[], requireFirstAffected?: boolean): Promise<number> {
  if (!statements || statements.length === 0) {
    client.release()
    return 0
  } else if (statements.length === 1) {
    try {
      return await execute(client, statements[0].query, statements[0].params)
    } finally {
      client.release()
    }
  }
  let c: number = 0
  if (requireFirstAffected) {
    let started = false
    try {
      await client.query("begin")
      started = true
      const result0 = await client.query(statements[0].query, toArray(statements[0].params))
      if (result0 && result0.rowCount) {
        c = result0.rowCount
        const l = statements.length
        for (let j = 1; j < l; j++) {
          const item = statements[j]
          const res = await client.query(item.query, toArray(item.params))
          if (res.rowCount) {
            c += res.rowCount
          }
        }
      }
      await client.query("commit")
      return c
    } catch (e) {
      if (started) {
        try {
          await client.query("rollback")
        } catch {
          // preserve original error
        }
      }
      buildError(e)
      throw e
    } finally {
      client.release()
    }
  } else {
    let started = false
    try {
      await client.query("begin")
      started = true
      const l = statements.length
      for (let j = 0; j < l; j++) {
        const item = statements[j]
        const res = await client.query(item.query, toArray(item.params))
        if (res.rowCount) {
          c += res.rowCount
        }
      }
      await client.query("commit")
      return c
    } catch (e) {
      if (started) {
        try {
          await client.query("rollback")
        } catch {
          // preserve original error
        }
      }
      buildError(e)
      throw e
    } finally {
      client.release()
    }
  }
}
export async function executeBatchWithClient(client: PoolClient, statements: Statement[], requireFirstAffected?: boolean): Promise<number> {
  if (!statements || statements.length === 0) {
    return Promise.resolve(0)
  } else if (statements.length === 1) {
    return execute(client, statements[0].query, statements[0].params)
  }
  let c = 0
  if (requireFirstAffected) {
    const result0 = await client.query(statements[0].query, toArray(statements[0].params))
    if (result0 && result0.rowCount) {
      c = result0.rowCount
      const l = statements.length
      for (let j = 1; j < l; j++) {
        const item = statements[j]
        const res = await client.query(item.query, toArray(item.params))
        if (res.rowCount) {
          c += res.rowCount
        }
      }
    }
    return c
  } else {
    const l = statements.length
    for (let j = 0; j < l; j++) {
      const item = statements[j]
      const res = await client.query(item.query, toArray(item.params))
      if (res.rowCount) {
        c += res.rowCount
      }
    }
    return c
  }
}

export function toArray(arr?: any[]): any[] {
  if (!arr || arr.length === 0) {
    return []
  }
  const p: any[] = []
  const l = arr.length
  for (let i = 0; i < l; i++) {
    if (arr[i] === undefined || arr[i] == null) {
      p.push(null)
    } else {
      if (typeof arr[i] === "object") {
        if (arr[i] instanceof Date) {
          p.push(arr[i])
        } else {
          if (resource.string) {
            const s: string = JSON.stringify(arr[i])
            p.push(s)
          } else {
            p.push(arr[i])
          }
        }
      } else {
        p.push(arr[i])
      }
    }
  }
  return p
}
export function handleResults<T>(r: T[], m?: StringMap, bools?: Attribute[]): T[] {
  if (m) {
    const res = mapArray(r, m)
    if (bools && bools.length > 0) {
      return handleBool(res, bools)
    } else {
      return res
    }
  } else {
    if (bools && bools.length > 0) {
      return handleBool(r, bools)
    } else {
      return r
    }
  }
}
export function handleBool<T>(objs: T[], bools: Attribute[]): T[] {
  if (!bools || bools.length === 0 || !objs) {
    return objs
  }
  for (const obj of objs) {
    const o: any = obj
    for (const field of bools) {
      if (field.name) {
        const v = o[field.name]
        if (typeof v !== "boolean" && v != null && v !== undefined) {
          const b = field.true
          if (b == null || b === undefined) {
            // tslint:disable-next-line:triple-equals
            o[field.name] = "true" == v || "1" == v || "t" == v || "y" == v || "on" == v
          } else {
            // tslint:disable-next-line:triple-equals
            o[field.name] = v == b ? true : false
          }
        }
      }
    }
  }
  return objs
}
export function map<T>(obj: T, m?: StringMap): any {
  if (!m) {
    return obj
  }
  const mkeys = Object.keys(m)
  if (mkeys.length === 0) {
    return obj
  }
  const obj2: any = {}
  const keys = Object.keys(obj as any)
  for (const key of keys) {
    let k0 = m[key]
    if (!k0) {
      k0 = key
    }
    obj2[k0] = (obj as any)[key]
  }
  return obj2
}
export function mapArray<T>(results: T[], m?: StringMap): T[] {
  if (!m) {
    return results
  }
  const mkeys = Object.keys(m)
  if (mkeys.length === 0) {
    return results
  }
  const objs = []
  const length = results.length
  for (let i = 0; i < length; i++) {
    const obj: any = results[i]
    const obj2: any = {}
    const keys = Object.keys(obj)
    for (const key of keys) {
      const k0 = m[key] !== undefined ? m[key] : key
      obj2[k0] = obj[key]
    }
    objs.push(obj2)
  }
  return objs
}
export function getFields(fields: string[], all?: string[]): string[] | undefined {
  if (!fields || fields.length === 0) {
    return undefined
  }
  const ext: string[] = []
  if (all) {
    for (const s of fields) {
      if (all.includes(s)) {
        ext.push(s)
      }
    }
    if (ext.length === 0) {
      return undefined
    } else {
      return ext
    }
  } else {
    return fields
  }
}
export function buildFields(fields: string[], all?: string[]): string {
  const s = getFields(fields, all)
  if (!s || s.length === 0) {
    return "*"
  } else {
    return s.join(",")
  }
}
export function getMapField(name: string, mp?: StringMap): string {
  if (!mp) {
    return name
  }
  const x = mp[name]
  if (!x) {
    return name
  }
  if (typeof x === "string") {
    return x
  }
  return name
}
export function isEmpty(s: string): boolean {
  return !(s && s.length > 0)
}
// tslint:disable-next-line:max-classes-per-file
export class SQLWriter<T> {
  protected keys: Attribute[]
  protected version?: string
  protected param?: (i: number) => string
  constructor(
    protected pool: Pool,
    protected table: string,
    protected attributes: Attributes,
    protected oneIfSuccess?: boolean,
    protected map?: (v: T) => T,
    buildParam?: (i: number) => string,
  ) {
    this.write = this.write.bind(this)
    this.param = buildParam ? buildParam : param
    const m = metadata(attributes)
    this.keys = m.keys
    this.version = m.version
  }
  write(obj: T): Promise<number> {
    if (obj == null) {
      return Promise.resolve(0)
    }
    let obj2: NonNullable<T> | T = obj
    if (this.map) {
      obj2 = this.map(obj)
    }
    const stmt = buildToSave(obj2, this.table, this.attributes, this.keys, this.version, this.param)
    if (stmt.query) {
      if (this.oneIfSuccess) {
        return execute(this.pool, stmt.query, stmt.params).then((ct) => (ct > 0 ? 1 : 0))
      } else {
        return execute(this.pool, stmt.query, stmt.params)
      }
    } else {
      return Promise.resolve(0)
    }
  }
}
// tslint:disable-next-line:max-classes-per-file
export class BufferedBatchWriter<T> {
  protected list: T[] = []
  protected keys: Attribute[]
  protected version?: string
  protected param?: (i: number) => string
  constructor(
    protected pool: Pool,
    protected table: string,
    protected attributes: Attributes,
    protected size: number = 5000,
    protected map?: (v: T) => T,
    buildParam?: (i: number) => string,
  ) {
    this.write = this.write.bind(this)
    this.flush = this.flush.bind(this)
    this.param = buildParam ? buildParam : param
    const m = metadata(attributes)
    this.keys = m.keys
    this.version = m.version
  }
  write(obj: T): Promise<number> {
    if (!obj) {
      return Promise.resolve(0)
    }
    let obj2: NonNullable<T> | T = obj
    if (this.map) {
      obj2 = this.map(obj)
      this.list.push(obj2)
    } else {
      this.list.push(obj)
    }
    if (this.list.length < this.size) {
      return Promise.resolve(0)
    } else {
      return this.flush()
    }
  }
  flush(): Promise<number> {
    if (!this.list || this.list.length === 0) {
      return Promise.resolve(0)
    } else {
      const total = this.list.length
      const stmt = buildToSaveBatch(this.list, this.table, this.attributes, this.keys, this.version, this.param)
      if (stmt.length > 0) {
        return executeBatch(this.pool, stmt).then((r) => {
          this.list = []
          return total
        })
      } else {
        this.list = []
        return Promise.resolve(0)
      }
    }
  }
}
// tslint:disable-next-line:max-classes-per-file
export class BatchWriter<T> {
  protected keys: Attribute[]
  protected version?: string
  protected param?: (i: number) => string
  constructor(
    protected pool: Pool,
    protected table: string,
    protected attributes: Attributes,
    protected map?: (v: T) => T,
    buildParam?: (i: number) => string,
  ) {
    this.write = this.write.bind(this)
    this.param = buildParam ? buildParam : param
    const m = metadata(attributes)
    this.keys = m.keys
    this.version = m.version
  }
  write(objs: T[]): Promise<number> {
    if (!objs || objs.length === 0) {
      return Promise.resolve(0)
    }
    let list = objs
    if (this.map) {
      list = []
      for (const obj of objs) {
        const obj2 = this.map(obj)
        list.push(obj2)
      }
    }
    const stmts = buildToSaveBatch(list, this.table, this.attributes, this.keys, this.version, this.param)
    if (stmts.length > 0) {
      return executeBatch(this.pool, stmts)
    } else {
      return Promise.resolve(0)
    }
  }
}

export interface AnyMap {
  [key: string]: any
}

export interface HealthChecker {
  name(): string
  build(data: AnyMap, error: any): AnyMap
  check(): Promise<AnyMap>
}

// tslint:disable-next-line:max-classes-per-file
export class PostgreSQLChecker implements HealthChecker {
  protected readonly service: string
  constructor(
    protected readonly pool: Pool,
    service?: string,
    protected readonly timeout = 4500,
  ) {
    this.service = service || "postgresql"
  }

  name(): string {
    return this.service
  }

  build(data: AnyMap, error: any): AnyMap {
    if (error) {
      return {
        name: this.name(),
        status: "DOWN",
        error: error.message,
        ...data,
      }
    }

    return {
      name: this.name(),
      status: "UP",
      ...data,
    }
  }

  async check(): Promise<AnyMap> {
    const start = Date.now()

    let client

    try {
      client = await this.withTimeout(this.pool.connect(), this.timeout, "Connection timeout")

      await this.withTimeout(client.query("SELECT 1"), this.timeout, "Query timeout")

      return this.build(
        {
          responseTime: Date.now() - start,
        },
        null,
      )
    } catch (err) {
      return this.build(
        {
          responseTime: Date.now() - start,
        },
        err,
      )
    } finally {
      client?.release()
    }
  }

  private withTimeout<T>(promise: Promise<T>, timeout: number, message: string): Promise<T> {
    return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(message)), timeout))])
  }
}

// tslint:disable-next-line:max-classes-per-file
export class StringAdapter {
  constructor(
    protected table: string,
    protected field: string,
    protected query: <T>(sql: string, args?: any[]) => Promise<T[]>,
    protected execute: (sql: string, args?: any[]) => Promise<number>,
  ) {
    this.load = this.load.bind(this)
    this.save = this.save.bind(this)
  }
  load(keyword: string, max?: number): Promise<string[]> {
    const m = max && max > 0 ? max : 20
    const k = keyword + "%"
    return this.query(`select ${this.field} from ${this.table} where ${this.field} ilike $1 order by ${this.field} limit ${m}`, [k]).then((res) => res.map((i) => (i as any)[this.field]))
  }
  save(values: string[]): Promise<number> {
    if (!values || values.length === 0) {
      return Promise.resolve(0)
    } else {
      const arr: string[] = []
      const ps: string[] = []
      let i = 1
      for (const v of values) {
        if (v && v.length > 0) {
          arr.push(`($${i++})`)
          ps.push(v)
        }
      }
      if (arr.length === 0) {
        return Promise.resolve(0)
      } else {
        const sql = `insert into ${this.table}(${this.field}) values ${arr.join(",")} on conflict(${this.field}) do nothing`
        return this.execute(sql, ps)
      }
    }
  }
}
export const StringRepository = StringAdapter
export const StringService = StringAdapter

export interface MinDB {
  param(i: number): string
  execute(sql: string, args?: any[]): Promise<number>
  query<T>(sql: string, args?: any[], m?: StringMap): Promise<T[]>
}
export interface Passcode {
  code: string
  expiredAt: Date
}
// tslint:disable-next-line:max-classes-per-file
export class CodeRepository<ID> {
  constructor(
    protected db: MinDB,
    protected table: string,
    id?: string,
    expiredAt?: string,
    passcode?: string,
  ) {
    this.id = id ? id : "id"
    this.code = passcode ? passcode : "code"
    this.expiredAt = expiredAt ? expiredAt : "expiredat"
    this.load = this.load.bind(this)
    this.delete = this.delete.bind(this)
    this.save = this.save.bind(this)
  }
  id: string
  code: string
  expiredAt: string
  save(id: ID, passcode: string, expiredAt: Date): Promise<number> {
    const sql = `
      insert into ${this.table} (${this.id}, ${this.code}, ${this.expiredAt})
      values (${this.db.param(1)}, ${this.db.param(2)}, ${this.db.param(3)})
      on conflict (${this.id})
      do update set ${this.code} = ${this.db.param(4)}, ${this.expiredAt} = ${this.db.param(5)}`
    return this.db.execute(sql, [id, passcode, expiredAt, passcode, expiredAt])
  }
  load(id: ID): Promise<Passcode | null | undefined> {
    const sql = `select ${this.code} as code, ${this.expiredAt} as expiredat from ${this.table} where ${this.id} = ${this.db.param(1)}`
    return this.db.query(sql, [id]).then((v) => {
      if (!v || v.length === 0) {
        return null
      } else {
        const obj: any = {}
        obj.code = (v[0] as any)["code"]
        obj.expiredAt = (v[0] as any)["expiredat"]
        return obj
      }
    })
  }
  delete(id: ID): Promise<number> {
    const sql = `delete from ${this.table} where ${this.id} = ${this.db.param(1)}`
    return this.db.execute(sql, [id])
  }
}
// tslint:disable-next-line:max-classes-per-file
export class PasscodeRepository<ID> extends CodeRepository<ID> {}
// tslint:disable-next-line:max-classes-per-file
export class SqlPasscodeRepository<ID> extends CodeRepository<ID> {}
// tslint:disable-next-line:max-classes-per-file
export class SqlCodeRepository<ID> extends CodeRepository<ID> {}
// tslint:disable-next-line:max-classes-per-file

export interface URL<ID> {
  id: ID
  url: string
  name: string
}
// tslint:disable-next-line:max-classes-per-file
export class UrlQuery<ID> {
  constructor(
    protected queryF: <T2>(sql: string, args?: any[]) => Promise<T2[]>,
    protected table: string,
    url?: string,
    id?: string,
    name?: string,
    displayName?: string,
  ) {
    this.id = id && id.length > 0 ? id : "id"
    this.url = url && url.length > 0 ? url : "url"
    this.name = name && name.length > 0 ? name : "name"
    this.displayName = displayName && displayName.length > 0 ? displayName : "displayname"
    this.load = this.load.bind(this)
    this.query = this.query.bind(this)
  }
  protected id: string
  protected url: string
  protected name: string
  protected displayName: string
  // tslint:disable-next-line:array-type
  load(ids: ID[]): Promise<URL<ID>[]> {
    return this.query(ids)
  }
  // tslint:disable-next-line:array-type
  query(ids: ID[]): Promise<URL<ID>[]> {
    if (!ids || ids.length === 0) {
      // tslint:disable-next-line:array-type
      const s: URL<ID>[] = []
      return Promise.resolve(s)
    }
    const ps: any[] = []
    const pv: string[] = []
    const l = ids.length
    for (let i = 1; i <= l; i++) {
      ps.push(ids[i - 1])
      pv.push(param(i))
    }
    const sql = `select ${this.id} as id, ${this.url} as url, case when ${this.displayName} is not null then ${this.displayName} else ${this.name} end as name from ${this.table} where ${this.id} in (${pv.join(",")}) and ${this.url} is not null order by ${this.id}`
    return this.queryF(sql, ps)
  }
}
// tslint:disable-next-line:array-type
export function useUrlQuery<ID>(queryF: <T>(sql: string, args?: any[]) => Promise<T[]>, table: string, url?: string, id?: string, name?: string, displayName?: string): (ids: ID[]) => Promise<URL<ID>[]> {
  const q = new UrlQuery<ID>(queryF, table, url, id, name, displayName)
  return q.query
}
