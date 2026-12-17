import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import pg from 'pg';

const connectionString = process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) throw Error('Provide DIRECT_DATABASE_URL or DATABASE_URL for an empty HealthAI database.');
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query('begin');
  await client.query("select pg_advisory_xact_lock(hashtext('healthai.migrate'))");
  await client.query('create table if not exists healthai_migrations(name text primary key, digest text not null)');
  for (const name of (await readdir('db/migrations')).filter(f => f.endsWith('.sql')).sort()) {
    const source = (await readFile('db/migrations/' + name, 'utf8')).replaceAll('\r\n', '\n');
    const digest = createHash('sha256').update(source).digest('hex');
    const { rows } = await client.query('select digest from healthai_migrations where name=$1', [name]);
    if (rows.length) {
      if (rows[0].digest !== digest) throw Error('Applied migration changed: ' + name);
      continue;
    }
    console.log('Applying', name);
    await client.query(source);
    await client.query('insert into healthai_migrations values ($1,$2)', [name,digest]);
  }
  await client.query('revoke all on healthai_migrations from healthai_request');
  await client.query('commit');
} catch (error) {
  await client.query('rollback');
  throw error;
} finally {
  await client.end();
}
