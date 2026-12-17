import { headers } from 'next/headers';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { auth } from './auth';
import { DatabaseClient } from './query';
import { databaseUrl } from './pool';

export const getUser = cache(async () => {
  if (!databaseUrl()) return null;
  const session = await auth().api.getSession({ headers: headers() });
  return session?.user ?? null;
});

export async function requireUser() {
  const user = await getUser();
  if (!user) redirect('/login');
  return user;
}

export function createClient() {
  return new DatabaseClient(async () => (await requireUser()).id);
}
