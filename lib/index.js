var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
  function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
  return new (P || (P = Promise))(function (resolve, reject) {
    function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
    function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
    function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
export function param(i) {
  return "$" + i;
}
export function params(length, from) {
  if (from == null) {
    from = 0;
  }
  const ps = [];
  for (let i = 1; i <= length; i++) {
    ps.push(param(i + from));
  }
  return ps;
}
export function metadata(attrs) {
  const mp = {};
  const ks = Object.keys(attrs);
  const ats = [];
  const bools = [];
  const fields = [];
  const m = { keys: ats, fields };
  let isMap = false;
  for (const k of ks) {
    const attr = attrs[k];
    attr.name = k;
    if (attr.key) {
      ats.push(attr);
    }
    if (!attr.ignored) {
      fields.push(k);
    }
    if (attr.type === "boolean") {
      bools.push(attr);
    }
    if (attr.version) {
      m.version = k;
    }
    const field = attr.column ? attr.column : k;
    const s = field.toLowerCase();
    if (s !== k) {
      mp[s] = k;
      isMap = true;
    }
  }
  if (isMap) {
    m.map = mp;
  }
  if (bools.length > 0) {
    m.bools = bools;
  }
  return m;
}
export function buildToSave(obj, table, attrs, pks, ver, buildParam, i) {
  if (i === undefined) {
    i = 1;
  }
  if (!buildParam) {
    buildParam = param;
  }
  const ks = Object.keys(attrs);
  if (!pks) {
    pks = [];
    for (const k of ks) {
      const attr = attrs[k];
      attr.name = k;
      if (attr.key) {
        pks.push(attr);
      }
      if (attr.version) {
        ver = k;
      }
    }
  }
  const cols = [];
  const values = [];
  const args = [];
  let isUpdate = true;
  let isVersion = false;
  const o = obj;
  for (const k of pks) {
    if (k.name) {
      let v = o[k.name];
      if (v == null) {
        isUpdate = false;
      }
    }
  }
  for (const k of ks) {
    const attr = attrs[k];
    if (!attr) {
      continue;
    }
    let v = o[k];
    if (v == null && attr.default !== undefined) {
      v = attr.default;
    }
    if (v != null && !attr.ignored && !attr.noinsert) {
      const field = attr.column ? attr.column : k;
      cols.push(field);
      if (k === ver) {
        isVersion = true;
        values.push(`${1}`);
      }
      else {
        if (v === "") {
          values.push(`''`);
        }
        else if (typeof v === "number") {
          values.push(toString(v));
        }
        else if (typeof v === "boolean") {
          const p = buildParam(i++);
          values.push(p);
          if (v === true) {
            const v2 = attr.true !== undefined ? attr.true : true;
            args.push(v2);
          }
          else {
            const v2 = attr.false !== undefined ? attr.false : false;
            args.push(v2);
          }
        }
        else {
          const p = buildParam(i++);
          values.push(p);
          args.push(v);
        }
      }
    }
  }
  if (cols.length > 0 && ver && isVersion === false) {
    const attr = attrs[ver];
    if (attr) {
      const field = attr.column ? attr.column : ver;
      cols.push(field);
      values.push("1");
    }
  }
  const fks = [];
  for (const pk of pks) {
    const field = pk.column ? pk.column : pk.name;
    if (field) {
      fks.push(field);
    }
  }
  if (isUpdate === false || pks.length === 0) {
    if (cols.length === 0) {
      return { query: "", params: args };
    }
    else {
      if (pks.length === 0) {
        const q = `insert into ${table}(${cols.join(",")})values(${values.join(",")})`;
        return { query: q, params: args };
      }
      else {
        const q = `insert into ${table}(${cols.join(",")})values(${values.join(",")}) on conflict(${fks.join(",")}) do nothing`;
        return { query: q, params: args };
      }
    }
  }
  else {
    const colSet = [];
    let version = null;
    for (const k of ks) {
      const v = o[k];
      if (v !== undefined) {
        const attr = attrs[k];
        if (attr && !attr.key && !attr.ignored && !attr.noupdate) {
          const field = attr.column ? attr.column : k;
          let x;
          if (attr.version) {
            version = k;
            x = `${table}.${field} + 1`;
          }
          else {
            if (v === null) {
              x = "null";
            }
            else if (v === "") {
              x = `''`;
            }
            else if (typeof v === "number") {
              x = toString(v);
            }
            else if (typeof v === "boolean") {
              x = buildParam(i++);
              if (v === true) {
                const v2 = attr.true !== undefined ? attr.true : true;
                args.push(v2);
              }
              else {
                const v2 = attr.false !== undefined ? attr.false : false;
                args.push(v2);
              }
            }
            else {
              x = buildParam(i++);
              args.push(v);
            }
          }
          colSet.push(`${field}=${x}`);
        }
      }
    }
    if (cols.length > 0) {
      if (colSet.length === 0) {
        const q = `insert into ${table}(${cols.join(",")})values(${values.join(",")}) on conflict(${fks.join(",")}) do nothing`;
        return { query: q, params: args };
      }
      else {
        const q = `insert into ${table}(${cols.join(",")})values(${values.join(",")}) on conflict(${fks.join(",")}) do update set ${colSet.join(",")}`;
        return { query: q, params: args };
      }
    }
    else {
      if (colSet.length === 0) {
        return { query: "", params: args };
      }
      else {
        const colQuery = [];
        for (const attr of pks) {
          const field = attr.column ? attr.column : attr.name;
          const na = attr.name ? attr.name : "";
          const v = o[na];
          let x;
          if (v === "") {
            x = `''`;
          }
          else if (typeof v === "number") {
            x = toString(v);
          }
          else {
            x = buildParam(i++);
            if (typeof v === "boolean") {
              if (v === true) {
                const v2 = attr.true !== undefined ? attr.true : true;
                args.push(v2);
              }
              else {
                const v2 = attr.false !== undefined ? attr.false : false;
                args.push(v2);
              }
            }
            else {
              args.push(v);
            }
          }
          colQuery.push(`${field}=${x}`);
        }
        if (version && version.length > 0) {
          const v = o[version];
          if (typeof v === "number" && !isNaN(v)) {
            const attr = attrs[version];
            if (attr) {
              const field = attr.column ? attr.column : version;
              colQuery.push(`${field}=${v}`);
            }
          }
        }
        const q = `update ${table} set ${colSet.join(",")} where ${colQuery.join(" and ")}`;
        return { query: q, params: args };
      }
    }
  }
}
export function buildToSaveBatch(objs, table, attrs, pks, ver, buildParam) {
  if (!buildParam) {
    buildParam = param;
  }
  const sts = [];
  if (!pks) {
    pks = [];
    const ks = Object.keys(attrs);
    for (const k of ks) {
      const attr = attrs[k];
      attr.name = k;
      if (attr.key) {
        pks.push(attr);
      }
      if (attr.version) {
        ver = k;
      }
    }
  }
  for (const obj of objs) {
    const smt = buildToSave(obj, table, attrs, pks, ver, buildParam);
    if (smt.query) {
      sts.push(smt);
    }
  }
  return sts;
}
export function toString(v) {
  if (v === v && v !== Infinity && v !== -Infinity) {
    return "" + v;
  }
  return "null";
}
export class resource {
}
export class PoolManager {
  constructor(pool) {
    this.pool = pool;
    this.driver = "postgres";
    this.param = this.param.bind(this);
    this.execute = this.execute.bind(this);
    this.executeBatch = this.executeBatch.bind(this);
    this.query = this.query.bind(this);
    this.queryOne = this.queryOne.bind(this);
    this.executeScalar = this.executeScalar.bind(this);
    this.count = this.count.bind(this);
    this.beginTransaction = this.beginTransaction.bind(this);
  }
  param(i) {
    return "$" + i;
  }
  beginTransaction() {
    return __awaiter(this, void 0, void 0, function* () {
      const client = yield this.pool.connect();
      try {
        yield client.query("begin");
        const clientManager = new PoolClientManager(client);
        return clientManager;
      }
      catch (err) {
        try {
          client.release();
        }
        catch (er2) {
          console.error("error when release PoolClient in beginTransaction. Details: " + JSON.stringify(er2));
        }
        throw err;
      }
    });
  }
  execute(sql, args) {
    return execute(this.pool, sql, args);
  }
  executeBatch(statements, requireFirstAffected) {
    return executeBatch(this.pool, statements, requireFirstAffected);
  }
  query(sql, args, m, bools) {
    return query(this.pool, sql, args, m, bools);
  }
  queryOne(sql, args, m, bools) {
    return queryOne(this.pool, sql, args, m, bools);
  }
  executeScalar(sql, args) {
    return executeScalar(this.pool, sql, args);
  }
  count(sql, args) {
    return count(this.pool, sql, args);
  }
}
export class PoolClientManager {
  constructor(client) {
    this.client = client;
    this.driver = "postgres";
    this.param = this.param.bind(this);
    this.execute = this.execute.bind(this);
    this.executeBatch = this.executeBatch.bind(this);
    this.query = this.query.bind(this);
    this.queryOne = this.queryOne.bind(this);
    this.executeScalar = this.executeScalar.bind(this);
    this.count = this.count.bind(this);
    this.commit = this.commit.bind(this);
    this.rollback = this.rollback.bind(this);
  }
  param(i) {
    return "$" + i;
  }
  commit() {
    return __awaiter(this, void 0, void 0, function* () {
      yield this.client.query("commit");
      this.client.release();
    });
  }
  rollback() {
    return __awaiter(this, void 0, void 0, function* () {
      try {
        yield this.client.query("rollback");
      }
      finally {
        this.client.release();
      }
    });
  }
  execute(sql, args) {
    return execute(this.client, sql, args);
  }
  executeBatch(statements, requireFirstAffected) {
    return executeBatchWithClient(this.client, statements, requireFirstAffected);
  }
  query(sql, args, m, bools) {
    return query(this.client, sql, args, m, bools);
  }
  queryOne(sql, args, m, bools) {
    return queryOne(this.client, sql, args, m, bools);
  }
  executeScalar(sql, args) {
    return executeScalar(this.client, sql, args);
  }
  count(sql, args) {
    return count(this.client, sql, args);
  }
}
function buildError(err) {
  if (err && typeof err === "object" && err.code === "23505") {
    err.error = "duplicate";
  }
  return err;
}
export function execute(client, sql, args) {
  const p = toArray(args);
  return new Promise((resolve, reject) => {
    return client.query(sql, p, (err, results) => {
      if (err) {
        buildError(err);
        return reject(err);
      }
      else {
        return resolve(results.rowCount ? results.rowCount : 0);
      }
    });
  });
}
export function query(client, sql, args, m, bools) {
  const p = toArray(args);
  return new Promise((resolve, reject) => {
    return client.query(sql, p, (err, results) => {
      if (err) {
        return reject(err);
      }
      else {
        return resolve(handleResults(results.rows, m, bools));
      }
    });
  });
}
export function queryOne(client, sql, args, m, bools) {
  return query(client, sql, args, m, bools).then((r) => {
    return r && r.length > 0 ? r[0] : null;
  });
}
export function executeScalar(client, sql, args) {
  return queryOne(client, sql, args).then((r) => {
    if (!r) {
      return null;
    }
    else {
      const keys = Object.keys(r);
      return r[keys[0]];
    }
  });
}
export function count(client, sql, args) {
  return executeScalar(client, sql, args).then((res) => (res !== null ? Number(res) : 0));
}
export function executeBatch(pool, statements, requireFirstAffected) {
  if (!statements || statements.length === 0) {
    return Promise.resolve(0);
  }
  else if (statements.length === 1) {
    return execute(pool, statements[0].query, toArray(statements[0].params));
  }
  return pool.connect().then((client) => {
    return executeBatchWithClientTx(client, statements, requireFirstAffected);
  });
}
export function executeBatchWithClientTx(client, statements, requireFirstAffected) {
  return __awaiter(this, void 0, void 0, function* () {
    if (!statements || statements.length === 0) {
      client.release();
      return 0;
    }
    else if (statements.length === 1) {
      try {
        return yield execute(client, statements[0].query, statements[0].params);
      }
      finally {
        client.release();
      }
    }
    let c = 0;
    if (requireFirstAffected) {
      let started = false;
      try {
        yield client.query("begin");
        started = true;
        const result0 = yield client.query(statements[0].query, toArray(statements[0].params));
        if (result0 && result0.rowCount) {
          c = result0.rowCount;
          const l = statements.length;
          for (let j = 1; j < l; j++) {
            const item = statements[j];
            const res = yield client.query(item.query, toArray(item.params));
            if (res.rowCount) {
              c += res.rowCount;
            }
          }
        }
        yield client.query("commit");
        return c;
      }
      catch (e) {
        if (started) {
          try {
            yield client.query("rollback");
          }
          catch (_a) {
          }
        }
        buildError(e);
        throw e;
      }
      finally {
        client.release();
      }
    }
    else {
      let started = false;
      try {
        yield client.query("begin");
        started = true;
        const l = statements.length;
        for (let j = 0; j < l; j++) {
          const item = statements[j];
          const res = yield client.query(item.query, toArray(item.params));
          if (res.rowCount) {
            c += res.rowCount;
          }
        }
        yield client.query("commit");
        return c;
      }
      catch (e) {
        if (started) {
          try {
            yield client.query("rollback");
          }
          catch (_b) {
          }
        }
        buildError(e);
        throw e;
      }
      finally {
        client.release();
      }
    }
  });
}
export function executeBatchWithClient(client, statements, requireFirstAffected) {
  return __awaiter(this, void 0, void 0, function* () {
    if (!statements || statements.length === 0) {
      return Promise.resolve(0);
    }
    else if (statements.length === 1) {
      return execute(client, statements[0].query, statements[0].params);
    }
    let c = 0;
    if (requireFirstAffected) {
      const result0 = yield client.query(statements[0].query, toArray(statements[0].params));
      if (result0 && result0.rowCount) {
        c = result0.rowCount;
        const l = statements.length;
        for (let j = 1; j < l; j++) {
          const item = statements[j];
          const res = yield client.query(item.query, toArray(item.params));
          if (res.rowCount) {
            c += res.rowCount;
          }
        }
      }
      return c;
    }
    else {
      const l = statements.length;
      for (let j = 0; j < l; j++) {
        const item = statements[j];
        const res = yield client.query(item.query, toArray(item.params));
        if (res.rowCount) {
          c += res.rowCount;
        }
      }
      return c;
    }
  });
}
export function toArray(arr) {
  if (!arr || arr.length === 0) {
    return [];
  }
  const p = [];
  const l = arr.length;
  for (let i = 0; i < l; i++) {
    if (arr[i] === undefined || arr[i] == null) {
      p.push(null);
    }
    else {
      if (typeof arr[i] === "object") {
        if (arr[i] instanceof Date) {
          p.push(arr[i]);
        }
        else {
          if (resource.string) {
            const s = JSON.stringify(arr[i]);
            p.push(s);
          }
          else {
            p.push(arr[i]);
          }
        }
      }
      else {
        p.push(arr[i]);
      }
    }
  }
  return p;
}
export function handleResults(r, m, bools) {
  if (m) {
    const res = mapArray(r, m);
    if (bools && bools.length > 0) {
      return handleBool(res, bools);
    }
    else {
      return res;
    }
  }
  else {
    if (bools && bools.length > 0) {
      return handleBool(r, bools);
    }
    else {
      return r;
    }
  }
}
export function handleBool(objs, bools) {
  if (!bools || bools.length === 0 || !objs) {
    return objs;
  }
  for (const obj of objs) {
    const o = obj;
    for (const field of bools) {
      if (field.name) {
        const v = o[field.name];
        if (typeof v !== "boolean" && v != null && v !== undefined) {
          const b = field.true;
          if (b == null || b === undefined) {
            o[field.name] = "true" == v || "1" == v || "t" == v || "y" == v || "on" == v;
          }
          else {
            o[field.name] = v == b ? true : false;
          }
        }
      }
    }
  }
  return objs;
}
export function map(obj, m) {
  if (!m) {
    return obj;
  }
  const mkeys = Object.keys(m);
  if (mkeys.length === 0) {
    return obj;
  }
  const obj2 = {};
  const keys = Object.keys(obj);
  for (const key of keys) {
    let k0 = m[key];
    if (!k0) {
      k0 = key;
    }
    obj2[k0] = obj[key];
  }
  return obj2;
}
export function mapArray(results, m) {
  if (!m) {
    return results;
  }
  const mkeys = Object.keys(m);
  if (mkeys.length === 0) {
    return results;
  }
  const objs = [];
  const length = results.length;
  for (let i = 0; i < length; i++) {
    const obj = results[i];
    const obj2 = {};
    const keys = Object.keys(obj);
    for (const key of keys) {
      const k0 = m[key] !== undefined ? m[key] : key;
      obj2[k0] = obj[key];
    }
    objs.push(obj2);
  }
  return objs;
}
export function getFields(fields, all) {
  if (!fields || fields.length === 0) {
    return undefined;
  }
  const ext = [];
  if (all) {
    for (const s of fields) {
      if (all.includes(s)) {
        ext.push(s);
      }
    }
    if (ext.length === 0) {
      return undefined;
    }
    else {
      return ext;
    }
  }
  else {
    return fields;
  }
}
export function buildFields(fields, all) {
  const s = getFields(fields, all);
  if (!s || s.length === 0) {
    return "*";
  }
  else {
    return s.join(",");
  }
}
export function getMapField(name, mp) {
  if (!mp) {
    return name;
  }
  const x = mp[name];
  if (!x) {
    return name;
  }
  if (typeof x === "string") {
    return x;
  }
  return name;
}
export function isEmpty(s) {
  return !(s && s.length > 0);
}
export class SQLWriter {
  constructor(pool, table, attributes, oneIfSuccess, map, buildParam) {
    this.pool = pool;
    this.table = table;
    this.attributes = attributes;
    this.oneIfSuccess = oneIfSuccess;
    this.map = map;
    this.write = this.write.bind(this);
    this.param = buildParam ? buildParam : param;
    const m = metadata(attributes);
    this.keys = m.keys;
    this.version = m.version;
  }
  write(obj) {
    if (obj == null) {
      return Promise.resolve(0);
    }
    let obj2 = obj;
    if (this.map) {
      obj2 = this.map(obj);
    }
    const stmt = buildToSave(obj2, this.table, this.attributes, this.keys, this.version, this.param);
    if (stmt.query) {
      if (this.oneIfSuccess) {
        return execute(this.pool, stmt.query, stmt.params).then((ct) => (ct > 0 ? 1 : 0));
      }
      else {
        return execute(this.pool, stmt.query, stmt.params);
      }
    }
    else {
      return Promise.resolve(0);
    }
  }
}
export class BufferedBatchWriter {
  constructor(pool, table, attributes, size = 5000, map, buildParam) {
    this.pool = pool;
    this.table = table;
    this.attributes = attributes;
    this.size = size;
    this.map = map;
    this.list = [];
    this.write = this.write.bind(this);
    this.flush = this.flush.bind(this);
    this.param = buildParam ? buildParam : param;
    const m = metadata(attributes);
    this.keys = m.keys;
    this.version = m.version;
  }
  write(obj) {
    if (!obj) {
      return Promise.resolve(0);
    }
    let obj2 = obj;
    if (this.map) {
      obj2 = this.map(obj);
      this.list.push(obj2);
    }
    else {
      this.list.push(obj);
    }
    if (this.list.length < this.size) {
      return Promise.resolve(0);
    }
    else {
      return this.flush();
    }
  }
  flush() {
    if (!this.list || this.list.length === 0) {
      return Promise.resolve(0);
    }
    else {
      const total = this.list.length;
      const stmt = buildToSaveBatch(this.list, this.table, this.attributes, this.keys, this.version, this.param);
      if (stmt.length > 0) {
        return executeBatch(this.pool, stmt).then((r) => {
          this.list = [];
          return total;
        });
      }
      else {
        this.list = [];
        return Promise.resolve(0);
      }
    }
  }
}
export class BatchWriter {
  constructor(pool, table, attributes, map, buildParam) {
    this.pool = pool;
    this.table = table;
    this.attributes = attributes;
    this.map = map;
    this.write = this.write.bind(this);
    this.param = buildParam ? buildParam : param;
    const m = metadata(attributes);
    this.keys = m.keys;
    this.version = m.version;
  }
  write(objs) {
    if (!objs || objs.length === 0) {
      return Promise.resolve(0);
    }
    let list = objs;
    if (this.map) {
      list = [];
      for (const obj of objs) {
        const obj2 = this.map(obj);
        list.push(obj2);
      }
    }
    const stmts = buildToSaveBatch(list, this.table, this.attributes, this.keys, this.version, this.param);
    if (stmts.length > 0) {
      return executeBatch(this.pool, stmts);
    }
    else {
      return Promise.resolve(0);
    }
  }
}
export class PostgreSQLChecker {
  constructor(pool, service, timeout = 4500) {
    this.pool = pool;
    this.timeout = timeout;
    this.service = service || "postgresql";
  }
  name() {
    return this.service;
  }
  build(data, error) {
    if (error) {
      return Object.assign({ name: this.name(), status: "DOWN", error: error.message }, data);
    }
    return Object.assign({ name: this.name(), status: "UP" }, data);
  }
  check() {
    return __awaiter(this, void 0, void 0, function* () {
      const start = Date.now();
      let client;
      try {
        client = yield this.withTimeout(this.pool.connect(), this.timeout, "Connection timeout");
        yield this.withTimeout(client.query("SELECT 1"), this.timeout, "Query timeout");
        return this.build({
          responseTime: Date.now() - start,
        }, null);
      }
      catch (err) {
        return this.build({
          responseTime: Date.now() - start,
        }, err);
      }
      finally {
        client === null || client === void 0 ? void 0 : client.release();
      }
    });
  }
  withTimeout(promise, timeout, message) {
    return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), timeout))]);
  }
}
export class StringAdapter {
  constructor(table, field, query, execute) {
    this.table = table;
    this.field = field;
    this.query = query;
    this.execute = execute;
    this.load = this.load.bind(this);
    this.save = this.save.bind(this);
  }
  load(keyword, max) {
    const m = max && max > 0 ? max : 20;
    const k = keyword + "%";
    return this.query(`select ${this.field} from ${this.table} where ${this.field} ilike $1 order by ${this.field} limit ${m}`, [k]).then((res) => res.map((i) => i[this.field]));
  }
  save(values) {
    if (!values || values.length === 0) {
      return Promise.resolve(0);
    }
    else {
      const arr = [];
      const ps = [];
      let i = 1;
      for (const v of values) {
        if (v && v.length > 0) {
          arr.push(`($${i++})`);
          ps.push(v);
        }
      }
      if (arr.length === 0) {
        return Promise.resolve(0);
      }
      else {
        const sql = `insert into ${this.table}(${this.field}) values ${arr.join(",")} on conflict(${this.field}) do nothing`;
        return this.execute(sql, ps);
      }
    }
  }
}
export const StringRepository = StringAdapter;
export const StringService = StringAdapter;
export class CodeRepository {
  constructor(db, table, id, expiredAt, passcode) {
    this.db = db;
    this.table = table;
    this.id = id ? id : "id";
    this.code = passcode ? passcode : "code";
    this.expiredAt = expiredAt ? expiredAt : "expiredat";
    this.load = this.load.bind(this);
    this.delete = this.delete.bind(this);
    this.save = this.save.bind(this);
  }
  save(id, passcode, expiredAt) {
    const sql = `
    insert into ${this.table} (${this.id}, ${this.code}, ${this.expiredAt})
    values (${this.db.param(1)}, ${this.db.param(2)}, ${this.db.param(3)})
    on conflict (${this.id})
    do update set ${this.code} = ${this.db.param(4)}, ${this.expiredAt} = ${this.db.param(5)}`;
    return this.db.execute(sql, [id, passcode, expiredAt, passcode, expiredAt]);
  }
  load(id) {
    const sql = `select ${this.code} as code, ${this.expiredAt} as expiredat from ${this.table} where ${this.id} = ${this.db.param(1)}`;
    return this.db.query(sql, [id]).then((v) => {
      if (!v || v.length === 0) {
        return null;
      }
      else {
        const obj = {};
        obj.code = v[0]["code"];
        obj.expiredAt = v[0]["expiredat"];
        return obj;
      }
    });
  }
  delete(id) {
    const sql = `delete from ${this.table} where ${this.id} = ${this.db.param(1)}`;
    return this.db.execute(sql, [id]);
  }
}
export class PasscodeRepository extends CodeRepository {
}
export class SqlPasscodeRepository extends CodeRepository {
}
export class SqlCodeRepository extends CodeRepository {
}
export class UrlQuery {
  constructor(queryF, table, url, id, name, displayName) {
    this.queryF = queryF;
    this.table = table;
    this.id = id && id.length > 0 ? id : "id";
    this.url = url && url.length > 0 ? url : "url";
    this.name = name && name.length > 0 ? name : "name";
    this.displayName = displayName && displayName.length > 0 ? displayName : "displayname";
    this.load = this.load.bind(this);
    this.query = this.query.bind(this);
  }
  load(ids) {
    return this.query(ids);
  }
  query(ids) {
    if (!ids || ids.length === 0) {
      const s = [];
      return Promise.resolve(s);
    }
    const ps = [];
    const pv = [];
    const l = ids.length;
    for (let i = 1; i <= l; i++) {
      ps.push(ids[i - 1]);
      pv.push(param(i));
    }
    const sql = `select ${this.id} as id, ${this.url} as url, case when ${this.displayName} is not null then ${this.displayName} else ${this.name} end as name from ${this.table} where ${this.id} in (${pv.join(",")}) and ${this.url} is not null order by ${this.id}`;
    return this.queryF(sql, ps);
  }
}
export function useUrlQuery(queryF, table, url, id, name, displayName) {
  const q = new UrlQuery(queryF, table, url, id, name, displayName);
  return q.query;
}
