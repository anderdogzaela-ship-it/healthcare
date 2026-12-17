import { createClient, requireUser } from '@/lib/db/server';
import { getActivityData, localDate } from '@/lib/data/health';
import ActivityView from '@/components/activity/ActivityView';

export default async function ActivityPage() {
  const user = await requireUser();
  const db = createClient();

  const { data: profile } = await db
    .from('profiles')
    .select('timezone')
    .eq('id', user.id)
    .single();

  const today = localDate(profile?.timezone ?? 'UTC');
  const data = await getActivityData(user.id, today);

  return <ActivityView data={data} today={today} />;
}
