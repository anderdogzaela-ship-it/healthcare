import { NextResponse, type NextRequest } from 'next/server';

const protectedPaths = ['/dashboard', '/health', '/appointments', '/clinic', '/chat', '/activity', '/settings', '/report'];

export function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Only an early redirect. The server verifies the database session.
  const hasCookie = request.cookies.has('better-auth.session_token') || request.cookies.has('__Secure-better-auth.session_token');
  if (!hasCookie && protectedPaths.some(p => pathname === p || pathname.startsWith(p + '/'))) {
    const url = new URL('/login', request.url);
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}
