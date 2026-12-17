import { createAdminClient } from '@/lib/db/admin';
import { authenticateAndLimit } from '@/lib/api/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/me — who this key belongs to.
 * The endpoint integrations call first to check a key works.
 */
export async function GET(request: Request) {
  const caller = await authenticateAndLimit(request);
  if (caller instanceof Response) return caller;

  const admin = createAdminClient();
  const { data: clinic } = await admin
    .from('clinics')
    .select('id, name, timezone, plan')
    .eq('id', caller.clinicId)
    .single();

  return Response.json({
    data: {
      clinic,
      authenticated: true,
      access: caller.scope,
      scopes:
        caller.scope === 'read'
          ? ['patients:read', 'appointments:read']
          : ['patients:read', 'patients:write', 'appointments:read', 'appointments:write'],
    },
  });
}
