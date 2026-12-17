import AppShell from '@/components/AppShell';
import { createClient, requireUser } from '@/lib/db/server';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The real check. Middleware only does the convenience redirect.
  const user = await requireUser();

  const db = createClient();
  const { data: profile } = await db
    .from('profiles')
    .select('full_name, plan')
    .eq('id', user.id)
    .single();

  const userName = profile?.full_name?.trim() || user.email?.split('@')[0] || '';

  return (
    <AppShell userName={userName} plan={profile?.plan ?? 'starter'}>
      {children}
    </AppShell>
  );
}
