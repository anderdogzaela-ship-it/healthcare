import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import type { Database } from './database.types';
import { database, normalizeRow } from './pool';

type Tables = Database['public']['Tables'];
type Table = keyof Tables;
type Row<T extends Table> = Tables[T]['Row'];
type Insert<T extends Table> = Tables[T]['Insert'];
type Column<T extends Table> = keyof Row<T> & string;
type Trim<S extends string> = S extends ` ${infer Rest}` ? Trim<Rest> : S;
type Keys<S extends string> = S extends `${infer Head},${infer Tail}` ? Trim<Head> | Keys<Tail> : Trim<S>;
type Projection<T extends Table, S extends string> = S extends '*' ? Row<T> : Pick<Row<T>, Extract<Keys<S>, Column<T>>>;
export interface DatabaseError { code?: string; message: string; details?: string; hint?: string }
type Result<R> = { data: R | null; error: DatabaseError | null; count: number | null };
type Execute = (query: SQL) => Promise<Record<string, unknown>[]>;

function id(key: string) {
  if (!/^[a-z_][a-z_0-9]*$/.test(key)) throw Error('Invalid column');
  return sql.identifier(key);
}
const list = (items: SQL[]) => sql.join(items, sql`, `);
const columns = (names: string[]) => list(names.map(name => sql`${id(name.trim())}`));

// Build the application's table operations with Drizzle's parameterized SQL.
// Only identifiers come from the schema. Filter and write values stay bound.
class Query<T extends Table, R = Row<T>> implements PromiseLike<Result<R[]>> {
  private filters: SQL[] = [];
  private sort: SQL[] = [];
  private fields?: SQL;
  private mutation?: SQL;
  private size?: number;
  private offset = 0;
  private count = false;
  private head = false;

  constructor(private table: T, private execute: Execute) {}

  select<S extends string>(names: S, options?: {count?: 'exact'; head?: boolean}) {
    this.fields = names === '*' ? sql`*` : columns(names.split(','));
    this.count = !!options?.count;
    this.head = !!options?.head;
    return this as unknown as Query<T, Projection<T,S>>;
  }

  private where(test: SQL) { this.filters.push(test); return this; }
  eq(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} = ${value}`); }
  neq(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} <> ${value}`); }
  like(key: Column<T>, value: string) { return this.where(sql`${id(key)} like ${value}`); }
  gt(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} > ${value}`); }
  gte(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} >= ${value}`); }
  lt(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} < ${value}`); }
  lte(key: Column<T>, value: unknown) { return this.where(sql`${id(key)} <= ${value}`); }
  is(key: Column<T>, _value: null) { return this.where(sql`${id(key)} is null`); }
  in(key: Column<T>, values: readonly unknown[]) {
    return this.where(values.length ? sql`${id(key)} in (${list(values.map(v => sql`${v}`))})` : sql`false`);
  }
  searchPatients(term: string) {
    return this.where(sql`(full_name ilike ${term} or email ilike ${term} or phone ilike ${term})`);
  }
  forClinicAppointments(clinicId: string) {
    return this.where(sql`appointment_id in (select id from appointments where clinic_id = ${clinicId})`);
  }
  order(key: Column<T>, {ascending = true} = {}) {
    this.sort.push(sql`${id(key)} ${ascending ? sql`asc` : sql`desc`}`);
    return this;
  }
  limit(size: number) { this.size = size; return this; }
  range(start: number, end: number) { this.offset = start; return this.limit(end - start + 1); }

  insert(values: Insert<T> | Insert<T>[], conflict?: string) {
    const rows = (Array.isArray(values) ? values : [values]) as Record<string, unknown>[];
    const keys = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
    const tuples = rows.map(row => sql`(${list(keys.map(key =>
      row[key] === undefined ? sql`default` : sql`${sql.param(row[key])}`
    ))})`);
    this.mutation = sql`insert into ${id(this.table)} (${columns(keys)}) values ${list(tuples)}`;
    if (conflict) {
      const unique = conflict.split(',');
      const changes = keys.filter(k => !unique.includes(k)).map(k => sql`${id(k)} = excluded.${id(k)}`);
      this.mutation.append(sql` on conflict (${columns(unique)}) do ${changes.length ? sql`update set ${list(changes)}` : sql`nothing`}`);
    }
    return this;
  }
  upsert(values: Insert<T> | Insert<T>[], options: {onConflict: string}) {
    return this.insert(values, options.onConflict);
  }
  update(values: Tables[T]['Update']) {
    const assignments = Object.entries(values).filter(([,v]) => v !== undefined)
      .map(([k,v]) => sql`${id(k)} = ${sql.param(v)}`);
    this.mutation = sql`update ${id(this.table)} set ${list(assignments)}`;
    return this;
  }
  delete() { this.mutation = sql`delete from ${id(this.table)}`; return this; }

  private async run(): Promise<Result<R[]>> {
    try {
      const where = this.filters.length ? sql` where ${sql.join(this.filters, sql` and `)}` : sql.empty();
      const from = sql` from ${id(this.table)}${where}`;
      let count = null;
      if (this.count) {
        const [total] = await this.execute(sql`select count(*) as n${from}`);
        count = Number(total.n);
        if (this.head) return {data: null, error: null, count};
      }
      let query: SQL;
      if (this.mutation) {
        query = sql`${this.mutation}${where}`;
        if (this.fields) query.append(sql` returning ${this.fields}`);
      } else {
        query = sql`select ${this.fields ?? sql`*`}${from}`;
        if (this.sort.length) query.append(sql` order by ${list(this.sort)}`);
        if (this.size !== undefined) query.append(sql` limit ${this.size} offset ${this.offset}`);
      }
      const rows = await this.execute(query);
      return { data: rows as R[], count, error: null };
    } catch (e) {
      const cause = (e as Error).cause ?? e;
      const { code, message } = cause as DatabaseError;
      return { data: null, count: null, error: { code, message: code ? message : 'Database operation failed' } };
    }
  }
  then<A = Result<R[]>, B = never>(ok?: ((result: Result<R[]>) => A | PromiseLike<A>) | null, fail?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, fail);
  }
  async single(optional = false): Promise<Result<R>> {
    const { data, error, count } = await this.run();
    if (error || data?.length === 1 || (optional && !data?.length)) return {data: data?.[0] ?? null, error, count};
    return { data: null, count, error: {message: 'Expected one row'} };
  }
  maybeSingle() { return this.single(true); }
}

export class DatabaseClient {
  constructor(private identity: 'admin' | (() => Promise<string>)) {}
  from<T extends Table>(table: T) {
    return new Query(table, async query => {
      const db = database();
      const identity = this.identity;
      // Transaction-local identity cannot spill into a later pooled request.
      const userId = identity === 'admin' ? undefined : await identity();
      const result = identity === 'admin' ? await db.execute(query) : await db.transaction(async tx => {
        if (!userId) throw Error('Missing user identity');
        await tx.execute(sql`set local role healthai_request`);
        await tx.execute(sql`select set_config('healthai.user_id', ${userId}, true)`);
        return tx.execute(query);
      });
      return result.rows.map(row => normalizeRow(row, result.fields));
    });
  }
}
