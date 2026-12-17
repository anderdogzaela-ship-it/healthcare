import 'server-only';
import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { sendEmail } from '@/lib/email/send';
import { pool } from './pool';
import { siteUrl } from './env';

async function sendLink(to: string, subject: string, url: string) {
  const href = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const sent = await sendEmail({to, subject, text: subject + '\n' + url, html: `<a href="${href}">${subject}</a>`});
  if (!sent.ok) throw Error('Could not send account email');
}

function configure() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw Error('Set a strong BETTER_AUTH_SECRET of at least 32 characters');
  // Only an explicit opt-out enables instant access. Email ownership is
  // still checked separately for invitations and emailed health reports.
  const verify = process.env.AUTH_REQUIRE_EMAIL_VERIFICATION !== 'false';
  return betterAuth({
    baseURL: siteUrl(), secret, database: pool(),
    advanced: { database: { generateId: 'uuid' } },
    user: { additionalFields: {
      locale: { type: 'string', required: true },
      consentVersion: { type: 'string', required: true },
    } },
    emailAndPassword: {
      enabled: true, requireEmailVerification: verify, autoSignIn: !verify,
      maxPasswordLength: 200, revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({user, url}) => sendLink(user.email, 'Reset your HealthAI password', url),
    },
    emailVerification: {
      sendOnSignUp: verify, autoSignInAfterVerification: true,
      sendVerificationEmail: ({user, url}) => sendLink(user.email, 'Confirm your HealthAI email', url),
    },
    plugins: [nextCookies()],
  });
}

let instance: ReturnType<typeof configure> | undefined;
export function auth() { return instance ??= configure(); }
