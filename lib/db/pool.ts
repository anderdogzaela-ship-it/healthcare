import 'server-only';
import { Pool, types } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const runtime = globalThis as typeof globalThis & { healthPool?: Pool };

export function pool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw Error('DATABASE_URL is missing');
  return runtime.healthPool ??= new Pool({
    connectionString, max: 5, connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  });
}

// Keep Better Auth's native timestamp parsing separate from application rows.
export function database() {
  return drizzle(pool());
}

export function normalizeRow(row: Record<string, unknown>, fields: {name: string; dataTypeID: number}[]) {
  for (const { name, dataTypeID } of fields) {
    const value = row[name];
    if (value == null) continue;
    if (dataTypeID === types.builtins.NUMERIC) row[name] = Number(value);
    if (dataTypeID === types.builtins.TIMESTAMPTZ) row[name] = new Date(String(value)).toISOString();
  }
  return row;
}
