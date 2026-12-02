import { rewrite } from '@vercel/functions';

export const config = {
  matcher: '/api/:path*',
};

export default function middleware(request) {
  const url = new URL(request.url);
  if (url.pathname === '/api/proxy' || url.pathname.startsWith('/api/proxy/')) {
    return;
  }
  const dest = new URL('/api/proxy', request.url);
  dest.searchParams.set('gsmApiPath', `${url.pathname}${url.search}`);
  return rewrite(dest);
}
