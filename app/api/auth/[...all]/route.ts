import { auth } from '@/lib/db/auth';

// Only email callbacks are public. Sign-up goes through our consent-checked action.
export async function GET(request: Request) {
  const path = new URL(request.url).pathname;
  if (!/^\/api\/auth\/(verify-email|reset-password\/[\w-]+)$/.test(path)) {
    return new Response(null, {status: 404});
  }
  return auth().handler(request);
}
