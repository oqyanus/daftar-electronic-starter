import { toNextJsHandler } from 'better-auth/next-js';
import type { NextRequest } from 'next/server';
import { getAuth, isCloudAuthConfigured } from '@/lib/server/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function notConfigured() {
  return Response.json(
    { error: 'DAAP_CLOUD_NOT_CONFIGURED', message: 'سرویس حساب ابری هنوز به پایگاه داده و کلید امنیتی متصل نشده است.' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}

async function handle(request: NextRequest) {
  if (!isCloudAuthConfigured()) return notConfigured();
  try {
    const handlers = toNextJsHandler(getAuth());
    const handler = request.method === 'GET' ? handlers.GET : handlers.POST;
    if (!handler) return new Response('Method Not Allowed', { status: 405 });
    return await handler(request);
  } catch (error) {
    console.error('DAAP authentication request failed:', error instanceof Error ? error.message : 'unknown');
    return Response.json({ error: 'AUTH_SERVICE_UNAVAILABLE' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}

export const GET = handle;
export const POST = handle;
