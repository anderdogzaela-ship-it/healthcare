import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

if (!process.env.DATABASE_URL || process.env.E2E_DATABASE !== '1') throw Error('Use an isolated test database');
const client = new pg.Client({connectionString: process.env.DATABASE_URL});
await client.connect();
const query = (sql, args) => client.query(sql, args);
const owner = randomUUID(), outsider = randomUUID();
try {
  await query('begin');
  for (const id of [owner, outsider]) {
    await query(`insert into "user" (id, name, email, "emailVerified", locale, "consentVersion")
      values ($1, 'Test', $2, true, 'en', 'test')`, [id, id+'@example.com']);
  }
  await query('set local role healthai_request');
  const identify = id => query("select set_config('healthai.user_id', $1, true)", [id]);
  await identify(owner);
  assert.equal((await query('select id from profiles')).rowCount, 1);
  assert.equal((await query('select * from goals')).rowCount, 3);
  assert.equal((await query('select * from consents')).rowCount, 1);
  const clinic = (await query("insert into clinics(name,created_by) values('Test',$1) returning id", [owner])).rows[0].id;
  const patient = (await query("insert into patients(clinic_id,full_name) values($1,'Test') returning id",[clinic])).rows[0].id;
  const appointment = (await query('insert into appointments(clinic_id,patient_id,starts_at) values($1,$2,now()) returning id',[clinic,patient])).rows[0].id;
  await query("insert into reminder_jobs(appointment_id,patient_id,kind,send_at) values($1,$2,'24h',now())",[appointment,patient]);
  await identify(outsider);
  for (const table of ['clinics','patients','appointments','reminder_jobs','clinic_members']) {
    assert.equal((await query('select * from '+table)).rowCount, 0, table);
  }
  assert.equal((await query('select id from profiles')).rows[0].id, outsider);
  assert.equal((await query('delete from patients where id=$1',[patient])).rowCount,0);
  for (const table of ['user','account','session','verification']) {
    assert.equal((await query("select has_table_privilege(current_user,$1,'select') as allowed",['public."'+table+'"'])).rows[0].allowed,false);
  }
  await query('rollback');
  assert.equal((await query('select public.request_user_id() as id')).rows[0].id,null);
  console.log('Bootstrap, reminder creation, data isolation and role reset passed.');
} finally {
  await client.end();
}
