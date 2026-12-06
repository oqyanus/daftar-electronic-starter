import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createDevPanelToken, devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export const runtime = 'nodejs';
export async function POST(request: NextRequest) {
  if (!devPanelEnabled()) return NextResponse.json({error:'Not available'}, {status:404});
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({error:'Forbidden'}, {status:403});
  const body = await request.json().catch(()=>null);
  const rawPassword = typeof body?.password === 'string' ? body.password : '';
  const normalizeDigits = (value: string) => value
    .replace(/[Û°-Û¹]/g, (digit) => String('Û°Û±Û²Û³Û´ÛµÛ¶Û·Û¸Û¹'.indexOf(digit)))
    .replace(/[Ù -Ù©]/g, (digit) => String('Ù Ù¡Ù¢Ù£Ù¤Ù¥Ù¦Ù§Ù¨Ù©'.indexOf(digit)))
    .trim();
  const supplied = normalizeDigits(rawPassword);
  const expected = normalizeDigits(process.env.DAAP_DEV_PANEL_PASSWORD ?? '');
  const a=Buffer.from(supplied), b=Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a,b)) return NextResponse.json({error:'رمز ورود نادرست است.'},{status:401});
  const response=NextResponse.json({ok:true});
  response.cookies.set(DEV_PANEL_COOKIE,createDevPanelToken(),{httpOnly:true,secure:false,sameSite:'strict',path:'/',maxAge:4*60*60});
  return response;
}