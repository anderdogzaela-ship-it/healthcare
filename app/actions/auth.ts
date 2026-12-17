'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createHash } from 'node:crypto';
import { pool } from '@/lib/db/pool';
import { auth } from '@/lib/db/auth';
import { requireUser } from '@/lib/db/server';
import { headers } from 'next/headers';
import { siteUrl } from '@/lib/db/env';
import { emailSchema, newPasswordSchema, signInSchema, signUpSchema } from '@/lib/validation';
import type { Messages } from '@/lib/i18n/messages';

/** Keys into messages.auth, so the client renders the text in its own language. */
export type AuthMessageKey = keyof Messages['auth'];

export type AuthResult =
  | { status: 'error'; messageKey: AuthMessageKey }
  | { status: 'success'; messageKey: AuthMessageKey; email?: string };

/** The consent text version accepted at sign-up; bump when the terms change. */
const CONSENT_VERSION = '2026-09-01';

// Calls through auth.api bypass the HTTP layer. Share limits across instances.
async function allowAttempt(action: string, email: string, limit: number) {
  const key = createHash('sha256').update(action + ':' + email.toLowerCase()).digest('hex');
  const { rows } = await pool().query(`
    insert into auth_attempts(key_hash) values ($1)
    on conflict(key_hash) do update set
      attempts = case when auth_attempts.started_at < now() - interval '1 minute'
        then 1 else auth_attempts.attempts + 1 end,
      started_at = case when auth_attempts.started_at < now() - interval '1 minute'
        then now() else auth_attempts.started_at end
    returning attempts`, [key]);
  return rows[0].attempts <= limit;
}

function authFailure(error: unknown): AuthResult {
  const err = error as {statusCode?: number; body?: {code?: string}};
  if (err.statusCode === 429) return {status: 'error', messageKey: 'rateLimited'};
  switch (err.body?.code) {
    case 'INVALID_EMAIL_OR_PASSWORD': return {status:'error', messageKey:'invalidCredentials'};
    case 'EMAIL_NOT_VERIFIED': return {status:'error', messageKey:'emailNotConfirmed'};
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL': return {status:'error', messageKey:'emailInUse'};
    default: return {status:'error', messageKey:'generic'};
  }
}

export async function verifyMyEmail(): Promise<AuthMessageKey> {
  const user = await requireUser();
  if (user.emailVerified) return 'generic';
  if (!await allowAttempt('verify', user.email, 2)) return 'rateLimited';
  try {
    await auth().api.sendVerificationEmail({
      headers: headers(), body: { email: user.email, callbackURL: '/settings' },
    });
    return 'confirmationResent';
  } catch {
    return 'generic';
  }
}

export async function signIn(formData: FormData): Promise<AuthResult> {
  const parsed = signInSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) return { status: 'error', messageKey: 'invalidCredentials' };

  if (!await allowAttempt('login', parsed.data.email, 10)) return {status:'error', messageKey:'rateLimited'};
  try {
    await auth().api.signInEmail({body: parsed.data, headers: headers()});
  } catch (error) { return authFailure(error); }

  const next = formData.get('next');
  revalidatePath('/', 'layout');
  redirect(typeof next === 'string' && /^\/(?![\/\\])/.test(next) ? next : '/dashboard');
}

export async function signUp(formData: FormData): Promise<AuthResult> {
  const parsed = signUpSchema.safeParse({
    fullName: formData.get('fullName'),
    email: formData.get('email'),
    password: formData.get('password'),
    locale: formData.get('locale') ?? 'en',
    consent: formData.get('consent') === 'true',
  });

  if (!parsed.success) {
    const failed = parsed.error.issues[0]?.path[0];
    if (failed === 'consent') return { status: 'error', messageKey: 'consentRequired' };
    if (failed === 'password') return { status: 'error', messageKey: 'weakPassword' };
    return { status: 'error', messageKey: 'generic' };
  }

  const { fullName, email, password, locale } = parsed.data;
  if (!await allowAttempt('signup', email, 3)) return {status:'error', messageKey:'rateLimited'};
  try {
    const data = await auth().api.signUpEmail({
      headers: headers(),
      body: { name: fullName, email, password, locale, consentVersion: CONSENT_VERSION, callbackURL: '/dashboard' },
    });
    if (!data.token) return { status: 'success', messageKey: 'checkEmail', email };
  } catch (error) { return authFailure(error); }

  revalidatePath('/', 'layout');
  redirect('/dashboard');
}

export async function signOut(): Promise<void> {
  await auth().api.signOut({headers: headers()});
  revalidatePath('/', 'layout');
  redirect('/login');
}

export async function requestPasswordReset(formData: FormData): Promise<AuthResult> {
  const parsed = emailSchema.safeParse({ email: formData.get('email') });
  // Always answer the same way, so the form cannot be used to discover which
  // email addresses have accounts.
  if (!parsed.success) return { status: 'success', messageKey: 'resetSent' };

  if (!await allowAttempt('reset', parsed.data.email, 2)) return {status:'success', messageKey:'resetSent'};
  await auth().api.requestPasswordReset({
    headers: headers(), body: {email: parsed.data.email, redirectTo: siteUrl() + '/reset-password'},
  }).catch(() => undefined);

  return { status: 'success', messageKey: 'resetSent' };
}

export async function updatePassword(formData: FormData): Promise<AuthResult> {
  const token = formData.get('token');
  if (typeof token !== 'string' || !token) return {status:'error', messageKey:'generic'};
  const parsed = newPasswordSchema.safeParse({ password: formData.get('password') });
  if (!parsed.success) return { status: 'error', messageKey: 'weakPassword' };

  try {
    await auth().api.resetPassword({headers: headers(), body: {token, newPassword: parsed.data.password}});
  } catch (error) { return authFailure(error); }

  return { status: 'success', messageKey: 'passwordUpdated' };
}

/**
 * Sends the sign-up confirmation email again. For someone whose first link
 * expired, was opened on the wrong device, or pointed somewhere it should not
 * have: without this there was no way to get a new one.
 */
export async function resendConfirmation(formData: FormData): Promise<AuthResult> {
  const parsed = emailSchema.safeParse({ email: formData.get('email') });
  // Same answer either way, so the form does not reveal which addresses exist.
  if (!parsed.success) return { status: 'success', messageKey: 'confirmationResent' };

  if (!await allowAttempt('verify', parsed.data.email, 2)) return {status:'success', messageKey:'confirmationResent'};
  await auth().api.sendVerificationEmail({
    headers: headers(), body: {email: parsed.data.email, callbackURL: '/dashboard'},
  }).catch(() => undefined);

  return { status: 'success', messageKey: 'confirmationResent' };
}
