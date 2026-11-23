'use client';
import { useState } from 'react';
export default function DevPanelPreview({ panel }: { panel: 'account' | 'admin' }) {
  const admin = panel === 'admin';
  const items = admin
    ? [['کاربران','حساب‌ها و وضعیت دسترسی'],['سازمان‌ها','فضاهای کاری و اعضا'],['اشتراک‌ها','طرح‌ها و اعتبار'],['پرداخت‌ها','تراکنش‌ها و وضعیت پرداخت'],['دستگاه‌ها','دستگاه‌های متصل'],['گزارش امنیتی','رویدادها و سوابق'],['تنظیمات','پیکربندی برنامه']]
    : [['مشخصات کاربری','اطلاعات حساب و امنیت'],['دفترهای من','دفترهای ذخیره‌شده روی دستگاه'],['دستگاه‌ها','دستگاه‌های متصل'],['همگام‌سازی','وضعیت پشتیبان رمزگذاری‌شده'],['اشتراک من','طرح و اعتبار'],['فضای ذخیره‌سازی','وضعیت فضای محلی و ابری']];
  const [busy, setBusy] = useState(false);
  async function logout() { setBusy(true); await fetch('/api/dev-panel-logout',{method:'DELETE'}); window.location.reload(); }
  return <main dir="rtl" style={{minHeight:'100vh',padding:24,background:'#f2f5f9',color:'#172b45',fontFamily:'Tahoma,Arial,sans-serif'}}>
    <div style={{maxWidth:1100,margin:'0 auto'}}>
      <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,flexWrap:'wrap',padding:'10px 0 22px'}}>
        <div style={{display:'flex',alignItems:'center',gap:12}}><img src="/daap-logo.png" alt="DAAP" style={{width:54,height:54,objectFit:'contain'}}/><div><small style={{color:'#a77a29',fontWeight:700}}>DAAP Â· LOCAL TEST</small><h1 style={{margin:'5px 0',fontSize:23}}>{admin?'پنل مدیریت':'پنل کاربری'}</h1></div></div>
        <button onClick={()=>void logout()} disabled={busy} style={{border:'1px solid #d5dde7',borderRadius:9,background:'#fff',padding:'10px 16px',cursor:'pointer'}}>{busy?'...':'خروج'}</button>
      </header>
      <section style={{borderRadius:14,padding:16,background:'#fff6df',border:'1px solid #ecd59e',marginBottom:20,color:'#76541e',fontSize:13,lineHeight:2}}><b>پیش‌نمایش محلی</b> â€” این صفحه برای آزمایش ورود و ظاهر پنل است؛ تا اتصال PostgreSQL، داده‌ها و عملیات واقعی فعال نیستند.</section>
      <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:14}}>{items.map(([title,detail])=><article key={title} style={{background:'#fff',border:'1px solid #e1e7ef',borderRadius:14,padding:20,boxShadow:'0 5px 18px #18395d0b'}}><h2 style={{fontSize:16,margin:'0 0 10px'}}>{title}</h2><p style={{color:'#738196',fontSize:12,lineHeight:1.9,margin:0}}>{detail}</p><small style={{display:'inline-block',marginTop:14,color:'#9a742e'}}>در انتظار اتصال به سرویس</small></article>)}</section>
      <footer style={{marginTop:22,display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap',color:'#8290a0',fontSize:11}}><span>دفترهای محلی و رمزگذاری‌شده مستقل باقی می‌مانند.</span><a href="/" style={{color:'#42658b'}}>بازگشت به دفترها</a></footer>
    </div>
  </main>;
}