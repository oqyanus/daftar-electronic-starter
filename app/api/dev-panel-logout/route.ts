import { NextResponse } from 'next/server';
import { devPanelEnabled, DEV_PANEL_COOKIE } from '@/lib/server/dev-panel';
export async function DELETE() {
  if (!devPanelEnabled()) return NextResponse.json({error:'Not available'},{status:404});
  const response=NextResponse.json({ok:true});
  response.cookies.set(DEV_PANEL_COOKIE,'',{httpOnly:true,secure:false,sameSite:'strict',path:'/',maxAge:0});
  return response;
}