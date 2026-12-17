import { createClient, requireUser } from '@/lib/db/server';
import { localDate } from '@/lib/data/health';
import { getWeeklyReport } from '@/lib/data/weekly-report';
import { emailConfigured } from '@/lib/email/send';
import ReportView from '@/components/report/ReportView';

export default async function ReportPage() {
  const user = await requireUser();
  const db = createClient();

  const { data: profile } = await db.from('profiles').select('timezone').eq('id', user.id).single();
  const report = await getWeeklyReport(db, user.id, localDate(profile?.timezone ?? 'UTC'));

  return <ReportView report={report} emailVerified={user.emailVerified} canEmail={emailConfigured() && user.emailVerified} />;
}
