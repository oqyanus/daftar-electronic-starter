import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createDevPanelToken, devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export const runtime = 'nodejs';
export async function POST(request: NextRequest) {
  if (!devPanelEnabled()) return NextResponse.json({error:'Not available'}, {status:404});
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({error:'Forbidden'}, {status:403});
  const body = await request.json().catch(()=>null);
  const supplied = typeof body?.password === 'string' ? body.password : '';
  const expected = process.env.DAAP_DEV_PANEL_PASSWORD ?? '';
  const a=Buffer.from(supplied), b=Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a,b)) return NextResponse.json({error:'Ø±Ù…Ø² ÙˆØ±ÙˆØ¯ Ù†Ø§Ø¯Ø±Ø³Øª Ø§Ø³Øª.'},{status:401});
  const response=NextResponse.json({ok:true});
  response.cookies.set(DEV_PANEL_COOKIE,createDevPanelToken(),{httpOnly:true,secure:false,sameSite:'strict',path:'/',maxAge:4*60*60});
  return response;
}