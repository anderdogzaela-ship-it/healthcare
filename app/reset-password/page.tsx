import { redirect } from 'next/navigation';
import ResetPasswordForm from '@/components/auth/ResetPasswordForm';

export default function ResetPasswordPage({searchParams}: {searchParams: {token?: string}}) {
  const token = searchParams.token;
  if (!token || typeof token !== 'string') redirect('/login?next=%2Freset-password');
  return <ResetPasswordForm token={token} />;
}
