'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { BookOpen, CloudOff, HardDrive, KeyRound, LogOut, Plus, Save, ShieldCheck, Wallet } from 'lucide-react';

type UserRow = { id:string; name:string; email:string; role:'user'|'admin'; banned:boolean; createdAt:string };
type PlanRow = { id:string; code:string; title:string; tier:string; days:number|null; months:number|null; amount:number|null; features:string[]; enabled:boolean };
type OrgRow = { id:string; name:string; slug:string; ownerEmail:string; status:'pending'|'active'|'suspended'|'rejected'; createdAt:string };
type SubRow = { id:string; userId:string; planId:string; status:'pending'|'active'|'rejected'|'cancelled'; createdAt:string; reviewedAt:string|null };
type AuditRow = { id:string; action:string; detail:string; createdAt:string };
type DemoData = { profile:{id:string;name:string;email:string}; users:UserRow[]; plans:PlanRow[]; orgs:OrgRow[]; subs:SubRow[]; settings:Record<string,string>; audit:AuditRow[] };

const STORE_KEY = 'daap-local-panel-demo-v1';
const USER_ID = 'local-demo-user';
const uid = () => globalThis.crypto?.randomUUID?.() || 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2,8);
const stamp = () => new Date().toISOString();
const faDate = (v:string) => new Date(v).toLocaleString('fa-IR');
const labels:Record<string,string> = {pending:'در انتظار بررسی',active:'فعال',rejected:'رد شده',cancelled:'لغو شده',suspended:'تعلیق‌شده',user:'کاربر',admin:'مدیر'};

function freshData():DemoData {
  const now = stamp();
  return {
    profile:{id:USER_ID,name:'کاربر آزمایشی',email:'demo-user@local.test'},
    users:[{id:USER_ID,name:'کاربر آزمایشی',email:'demo-user@local.test',role:'user',banned:false,createdAt:now}],
    plans:[
      {id:'demo-free',code:'free-demo',title:'رایگان آزمایشی · ۵ روز',tier:'free',days:5,months:null,amount:0,features:['دفترهای محلی','امکانات پایه'],enabled:true},
      {id:'demo-personal',code:'personal-demo',title:'شخصی',tier:'personal',days:null,months:1,amount:null,features:['طرح شخصی'],enabled:true},
    ],
    orgs:[],subs:[],settings:{cloud_sync_enabled:'false',payment_provider_enabled:'false',bulk_user_import_enabled:'false'},audit:[],
  };
}
function loadData():DemoData {
  const base=freshData();
  try {
    const raw=localStorage.getItem(STORE_KEY);
    if(!raw)return base;
    const value=JSON.parse(raw) as Partial<DemoData>;
    return {
      profile:value.profile&&typeof value.profile.id==='string'?{...base.profile,...value.profile}:base.profile,
      users:Array.isArray(value.users)?value.users:base.users,
      plans:Array.isArray(value.plans)?value.plans:base.plans,
      orgs:Array.isArray(value.orgs)?value.orgs:[],
      subs:Array.isArray(value.subs)?value.subs:[],
      settings:value.settings&&typeof value.settings==='object'?value.settings:base.settings,
      audit:Array.isArray(value.audit)?value.audit:[],
    };
  } catch { return base; }
}
function StateLabel({value}:{value:string}) { return <span className={'daap-local-state state-'+value}>{labels[value]||value}</span>; }

export default function InteractiveLocalPanel({panel}:{panel:'account'|'admin'}) {
  const admin=panel==='admin';
  const [data,setData]=useState<DemoData|null>(null);
  const [tab,setTab]=useState(admin?'overview':'home');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [orgName,setOrgName]=useState('');
  const [planCode,setPlanCode]=useState('');
  const [planTitle,setPlanTitle]=useState('');
  const [planTier,setPlanTier]=useState('personal');
  const [days,setDays]=useState('');
  const [months,setMonths]=useState('');
  const [amount,setAmount]=useState('');
  const [features,setFeatures]=useState('');
  const [settingKey,setSettingKey]=useState('');
  const [settingValue,setSettingValue]=useState('');

  useEffect(()=>{setData(loadData());},[]);
  const mySubs=data?.subs.filter(x=>x.userId===USER_ID)??[];
  const pendingSubs=data?.subs.filter(x=>x.status==='pending')??[];
  const pendingOrgs=data?.orgs.filter(x=>x.status==='pending')??[];
  const currentPlan=mySubs.length&&data?data.plans.find(p=>p.id===[...mySubs].sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0].planId)??null:null;

  function change(mutator:(old:DemoData)=>DemoData,action:string,detail:string) {
    setData(old=>{
      if(!old)return old;
      const next=mutator(old);
      const saved={...next,audit:[{id:uid(),action,detail,createdAt:stamp()},...next.audit].slice(0,200)};
      try { localStorage.setItem(STORE_KEY,JSON.stringify(saved)); }
      catch { setError('ذخیره‌سازی محلی انجام نشد؛ فضای مرورگر را بررسی کن.'); }
      return saved;
    });
    setMessage('تغییر در داده‌های آزمایشی همین مرورگر ذخیره شد.');
    setError('');
  }
  async function logout() {
    try { await fetch('/api/dev-panel-logout',{method:'DELETE'}); window.location.reload(); }
    catch { setError('خروج از پنل انجام نشد.'); }
  }
  function saveProfile(e:FormEvent) {
    e.preventDefault();
    const n=name.trim(),mail=email.trim().toLowerCase();
    if(n.length<2||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)){setError('نام یا ایمیل معتبر نیست.');return;}
    change(old=>({...old,profile:{...old.profile,name:n,email:mail},users:old.users.map(u=>u.id===USER_ID?{...u,name:n,email:mail}:u),orgs:old.orgs.map(o=>o.ownerEmail===old.profile.email?{...o,ownerEmail:mail}:o)}),'profile.updated','مشخصات کاربر آزمایشی تغییر کرد.');
  }
  function addUser(e:FormEvent) {
    e.preventDefault();
    const n=name.trim(),mail=email.trim().toLowerCase();
    if(n.length<2||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)){setError('نام یا ایمیل کاربر معتبر نیست.');return;}
    if(data?.users.some(u=>u.email===mail)){setError('این ایمیل قبلاً ثبت شده است.');return;}
    change(old=>({...old,users:[...old.users,{id:uid(),name:n,email:mail,role:'user',banned:false,createdAt:stamp()}]}),'user.created','کاربر آزمایشی '+mail+' افزوده شد.');
    setName('');setEmail('');
  }
  function addOrganization(e:FormEvent) {
    e.preventDefault();
    const n=orgName.trim();
    if(n.length<2||n.length>100){setError('نام سازمان باید بین ۲ تا ۱۰۰ نویسه باشد.');return;}
    const slug=n.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||('org-'+Date.now());
    change(old=>({...old,orgs:[...old.orgs,{id:uid(),name:n,slug,ownerEmail:admin?(old.users[0]?.email||old.profile.email):old.profile.email,status:admin?'active':'pending',createdAt:stamp()}]}),admin?'organization.created':'organization.requested','سازمان '+n+' ثبت شد.');
    setOrgName('');
  }
  function addPlan(e:FormEvent) {
    e.preventDefault();
    const code=planCode.trim().toLowerCase(),title=planTitle.trim();
    const d=days?Number(days):null,m=months?Number(months):null,price=amount===''?null:Number(amount);
    if(!/^[a-z0-9-]{2,40}$/.test(code)||title.length<2||(d&&m)||(d!==null&&(!Number.isInteger(d)||d<1))||(m!==null&&(!Number.isInteger(m)||m<1))||(price!==null&&(!Number.isFinite(price)||price<0))){setError('اطلاعات طرح معتبر نیست.');return;}
    if(data?.plans.some(p=>p.code===code)){setError('کد طرح تکراری است.');return;}
    change(old=>({...old,plans:[...old.plans,{id:uid(),code,title,tier:planTier,days:d,months:m,amount:price,features:features.split('\n').map(x=>x.trim()).filter(Boolean).slice(0,20),enabled:true}]}),'plan.created','طرح '+title+' ساخته شد.');
    setPlanCode('');setPlanTitle('');setDays('');setMonths('');setAmount('');setFeatures('');
  }
  function requestPlan(planId:string) {
    if(data?.subs.some(x=>x.userId===USER_ID&&['pending','active'].includes(x.status))){setError('درخواست در انتظار یا اشتراک فعال داری.');return;}
    change(old=>({...old,subs:[...old.subs,{id:uid(),userId:USER_ID,planId,status:'pending',createdAt:stamp(),reviewedAt:null}]}),'subscription.requested','درخواست طرح آزمایشی ثبت شد.');
  }
  function reviewSub(subId:string,status:SubRow['status']) {
    change(old=>({...old,subs:old.subs.map(x=>x.id===subId?{...x,status,reviewedAt:stamp()}:x)}),'subscription.reviewed','وضعیت درخواست به '+labels[status]+' تغییر کرد.');
  }
  function toggleUser(userId:string,field:'role'|'banned') {
    const target=data?.users.find(x=>x.id===userId);if(!target)return;
    if(field==='role'&&target.role==='admin'&&data?.users.filter(x=>x.role==='admin').length===1){setError('آخرین مدیر آزمایشی را نمی‌توان حذف کرد.');return;}
    change(old=>({...old,users:old.users.map(x=>x.id===userId?{...x,[field]:field==='role'?(x.role==='admin'?'user':'admin'):!x.banned}:x)}),'user.updated','کاربر '+target.email+' تغییر کرد.');
  }
  function setOrg(idValue:string,status:OrgRow['status']) {
    change(old=>({...old,orgs:old.orgs.map(x=>x.id===idValue?{...x,status}:x)}),'organization.updated','وضعیت سازمان به '+labels[status]+' تغییر کرد.');
  }
  function togglePlan(planId:string) {
    change(old=>({...old,plans:old.plans.map(x=>x.id===planId?{...x,enabled:!x.enabled}:x)}),'plan.updated','وضعیت طرح تغییر کرد.');
  }
  function saveSetting(e:FormEvent) {
    e.preventDefault();const key=settingKey.trim();
    if(!/^[a-zA-Z][a-zA-Z0-9_.-]{1,63}$/.test(key)||/(secret|token|password|private|api.?key)/i.test(key)){setError('کلید تنظیم معتبر نیست یا محرمانه است.');return;}
    change(old=>({...old,settings:{...old.settings,[key]:settingValue.trim()}}),'setting.updated','تنظیم '+key+' تغییر کرد.');
    setSettingKey('');setSettingValue('');
  }

  const adminTabs=[['overview','نمای کلی'],['users','کاربران'],['organizations','سازمان‌ها'],['plans','طرح‌ها'],['subscriptions','درخواست اشتراک'],['payments','پرداخت‌ها'],['settings','تنظیمات'],['audit','گزارش فعالیت']];
  const userTabs=[['home','نمای کلی'],['profile','مشخصات کاربری'],['plans','طرح‌ها'],['subscriptions','اشتراک من'],['organizations','سازمان‌ها'],['devices','دستگاه‌ها'],['storage','فضای ذخیره‌سازی'],['security','امنیت']];
  const tabs=admin?adminTabs:userTabs;

  if(!data)return <main className="daap-dev-shell" dir="rtl"><div className="daap-dev-container"><div className="daap-dev-card">در حال آماده‌سازی پنل محلی…</div></div></main>;

  return <main className="daap-dev-shell daap-interactive-panel" dir="rtl">
   <div className="daap-dev-container">
    <header className="daap-dev-header">
     <div className="daap-dev-brand"><span className="daap-dev-logo"><img src="/daap-logo.png" alt="نشان داپ"/></span><div><div className="daap-dev-kicker">DAAP <span>·</span> محیط آزمایشی محلی</div><h1>{admin?'پنل مدیریت داپ':'پنل کاربری داپ'}</h1><p>{admin?'مدیریت آزمایشی کاربران و خدمات':'فضای شخصی '+data.profile.name}</p></div></div>
     <div className="daap-interactive-actions"><Link href={admin?'/account':'/admin'} className="daap-interactive-switch">{admin?'پنل کاربر':'پنل مدیریت'}</Link><button className="daap-dev-logout" onClick={()=>void logout()}><LogOut size={16}/> خروج</button></div>
    </header>
    <div className="daap-interactive-warning"><ShieldCheck size={17}/><span>داده‌های این پنل فقط در همین مرورگر ذخیره می‌شوند؛ این محیط به کاربران واقعی، پایگاه داده، پیامک، پرداخت یا همگام‌سازی ابری متصل نیست.</span></div>
    {(message||error)&&<div className={'daap-interactive-message '+(error?'is-error':'')} role="status">{error||message}<button onClick={()=>{setMessage('');setError('');}}>×</button></div>}
    <nav className="daap-interactive-tabs">{tabs.map(([key,label])=><button key={key} className={tab===key?'active':''} onClick={()=>{setTab(key);setMessage('');setError('');}}>{label}</button>)}</nav>

    {admin?<>
     {tab==='overview'&&<>
      <section className="daap-interactive-stats"><article><small>کاربران آزمایشی</small><b>{data.users.length.toLocaleString('fa-IR')}</b></article><article><small>سازمان‌ها</small><b>{data.orgs.length.toLocaleString('fa-IR')}</b></article><article><small>طرح‌های فعال</small><b>{data.plans.filter(x=>x.enabled).length.toLocaleString('fa-IR')}</b></article><article><small>درخواست‌های منتظر</small><b>{pendingSubs.length.toLocaleString('fa-IR')}</b></article><article><small>درخواست سازمان</small><b>{pendingOrgs.length.toLocaleString('fa-IR')}</b></article></section>
      <div className="daap-interactive-two"><section className="daap-dev-card"><h2>درخواست‌های اخیر</h2>{pendingSubs.slice(0,5).map(x=><div className="daap-interactive-row" key={x.id}><span>{data.users.find(u=>u.id===x.userId)?.email} · {data.plans.find(p=>p.id===x.planId)?.title}</span><StateLabel value={x.status}/></div>)}{!pendingSubs.length&&<p className="daap-interactive-empty">درخواستی در انتظار بررسی نیست.</p>}</section><section className="daap-dev-card"><h2>وضعیت سرویس‌ها</h2>{['پایگاه داده ابری','درگاه پرداخت','همگام‌سازی ابری'].map(x=><div className="daap-interactive-row" key={x}><span>{x}</span><StateLabel value="suspended"/></div>)}<p className="daap-interactive-note">برای فعال‌سازی واقعی، اتصال PostgreSQL و ارائه‌دهنده‌های معتبر لازم است.</p></section></div>
     </>}
     {tab==='users'&&<section className="daap-dev-card"><h2>مدیریت کاربران آزمایشی</h2><form className="daap-interactive-form" onSubmit={addUser}><label>نام کاربر<input value={name} onChange={e=>setName(e.target.value)} required minLength={2}/></label><label>ایمیل کاربر<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required dir="ltr"/></label><button type="submit"><Plus size={15}/> افزودن کاربر</button></form><div className="daap-interactive-table"><table><thead><tr><th>نام</th><th>ایمیل</th><th>نقش</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{data.users.map(x=><tr key={x.id}><td>{x.name}</td><td dir="ltr">{x.email}</td><td><StateLabel value={x.role}/></td><td><StateLabel value={x.banned?'suspended':'active'}/></td><td><button onClick={()=>toggleUser(x.id,'banned')}>{x.banned?'رفع تعلیق':'تعلیق'}</button><button onClick={()=>toggleUser(x.id,'role')}>{x.role==='admin'?'حذف مدیریت':'اعطای مدیریت'}</button></td></tr>)}</tbody></table></div><p className="daap-interactive-note">افزودن کاربر فقط رکورد آزمایشی می‌سازد و حساب ورود واقعی یا دعوت‌نامه نمی‌فرستد.</p></section>}
     {tab==='organizations'&&<section className="daap-dev-card"><h2>سازمان‌ها</h2><form className="daap-interactive-form" onSubmit={addOrganization}><label>نام سازمان<input value={orgName} onChange={e=>setOrgName(e.target.value)} required minLength={2}/></label><button type="submit"><Plus size={15}/> ایجاد سازمان</button></form>{data.orgs.map(x=><div className="daap-interactive-record" key={x.id}><div><b>{x.name}</b><small>{x.slug} · مالک: {x.ownerEmail}</small></div><StateLabel value={x.status}/><select value={x.status} onChange={e=>setOrg(x.id,e.target.value as OrgRow['status'])}><option value="pending">در انتظار بررسی</option><option value="active">فعال</option><option value="suspended">تعلیق</option><option value="rejected">رد شده</option></select></div>)}{!data.orgs.length&&<p className="daap-interactive-empty">سازمانی ساخته نشده است.</p>}</section>}
     {tab==='plans'&&<section className="daap-dev-card"><h2>طرح‌ها</h2>{data.plans.map(x=><div className="daap-interactive-record" key={x.id}><div><b>{x.title}</b><small>{x.code} · {x.tier} · {x.days?x.days+' روز':x.months?x.months+' ماه':'مدت توافقی'} · {x.amount===null?'قیمت تعریف نشده':x.amount.toLocaleString('fa-IR')+' ریال'}</small></div><StateLabel value={x.enabled?'active':'suspended'}/><button onClick={()=>togglePlan(x.id)}>{x.enabled?'غیرفعال‌سازی':'فعال‌سازی'}</button></div>)}<form className="daap-interactive-form daap-interactive-form-grid" onSubmit={addPlan}><label>کد طرح<input value={planCode} onChange={e=>setPlanCode(e.target.value)} pattern="[a-z0-9-]{2,40}" required/></label><label>عنوان<input value={planTitle} onChange={e=>setPlanTitle(e.target.value)} required minLength={2}/></label><label>سطح<input value={planTier} onChange={e=>setPlanTier(e.target.value)} required/></label><label>مدت روز<input type="number" min="1" value={days} onChange={e=>{setDays(e.target.value);if(e.target.value)setMonths('');}}/></label><label>مدت ماه<input type="number" min="1" value={months} onChange={e=>{setMonths(e.target.value);if(e.target.value)setDays('');}}/></label><label>مبلغ ریال<input type="number" min="0" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label className="wide">امکانات، هر خط یک مورد<textarea rows={3} value={features} onChange={e=>setFeatures(e.target.value)}/></label><button type="submit"><Plus size={15}/> ثبت طرح</button></form><p className="daap-interactive-note">قیمت‌ها آزمایشی‌اند و هیچ تراکنش واقعی ایجاد نمی‌کنند.</p></section>}
     {tab==='subscriptions'&&<section className="daap-dev-card"><h2>درخواست اشتراک</h2>{data.subs.map(x=><div className="daap-interactive-record" key={x.id}><div><b>{data.users.find(u=>u.id===x.userId)?.name||'کاربر'} · {data.plans.find(p=>p.id===x.planId)?.title||'طرح'}</b><small>{faDate(x.createdAt)}</small></div><StateLabel value={x.status}/>{x.status==='pending'&&<><button onClick={()=>reviewSub(x.id,'active')}>تأیید آزمایشی</button><button className="danger" onClick={()=>reviewSub(x.id,'rejected')}>رد درخواست</button></>}</div>)}{!data.subs.length&&<p className="daap-interactive-empty">درخواستی وجود ندارد؛ از پنل کاربر طرحی درخواست کن.</p>}</section>}
     {tab==='payments'&&<section className="daap-dev-card"><h2>پرداخت‌ها</h2><div className="daap-interactive-lock"><Wallet size={22}/><div><b>درگاه پرداخت متصل نیست</b><span>تا زمان اتصال درگاه واقعی و اعتبارسنجی پاسخ آن، ایجاد و تأیید پرداخت غیرفعال است.</span></div></div></section>}
     {tab==='settings'&&<section className="daap-dev-card"><h2>تنظیمات آزمایشی</h2>{Object.entries(data.settings).map(([k,v])=><div className="daap-interactive-record" key={k}><b>{k}</b><code>{v}</code></div>)}<form className="daap-interactive-form" onSubmit={saveSetting}><label>کلید<input value={settingKey} onChange={e=>setSettingKey(e.target.value)} required/></label><label>مقدار<input value={settingValue} onChange={e=>setSettingValue(e.target.value)} required/></label><button type="submit"><Save size={15}/> ذخیره</button></form></section>}
     {tab==='audit'&&<section className="daap-dev-card"><h2>گزارش فعالیت</h2>{data.audit.map(x=><div className="daap-interactive-record" key={x.id}><div><b>{x.action}</b><small>{x.detail}</small></div><small>{faDate(x.createdAt)}</small></div>)}{!data.audit.length&&<p className="daap-interactive-empty">گزارش پس از انجام عملیات ثبت می‌شود.</p>}</section>}
    </>:<>
     {tab==='home'&&<><section className="daap-interactive-stats"><article><small>اشتراک فعال</small><b>{mySubs.filter(x=>x.status==='active').length.toLocaleString('fa-IR')}</b></article><article><small>سازمان فعال</small><b>{data.orgs.filter(x=>x.ownerEmail===data.profile.email&&x.status==='active').length.toLocaleString('fa-IR')}</b></article><article><small>درخواست در انتظار</small><b>{mySubs.filter(x=>x.status==='pending').length.toLocaleString('fa-IR')}</b></article><article><small>دفترها</small><b>محلی</b></article></section><div className="daap-interactive-two"><section className="daap-dev-card"><h2>حساب من</h2><div className="daap-interactive-row"><span>نام</span><b>{data.profile.name}</b></div><div className="daap-interactive-row"><span>ایمیل آزمایشی</span><b dir="ltr">{data.profile.email}</b></div><div className="daap-interactive-row"><span>طرح جاری</span><b>{currentPlan?.title||'بدون اشتراک فعال'}</b></div></section><section className="daap-dev-card"><h2>خدمات</h2><div className="daap-interactive-row"><span>ذخیره محلی</span><StateLabel value="active"/></div><div className="daap-interactive-row"><span>همگام‌سازی ابری</span><StateLabel value="suspended"/></div><div className="daap-interactive-row"><span>پرداخت آنلاین</span><StateLabel value="suspended"/></div></section></div></>}
     {tab==='profile'&&<section className="daap-dev-card"><h2>مشخصات کاربری</h2><form className="daap-interactive-form" onSubmit={saveProfile}><label>نام نمایشی<input value={name} onChange={e=>setName(e.target.value)} required minLength={2}/></label><label>ایمیل آزمایشی<input type="email" dir="ltr" value={email} onChange={e=>setEmail(e.target.value)} required/></label><button type="submit"><Save size={15}/> ذخیره مشخصات</button></form><p className="daap-interactive-note">این تغییر فقط نمایه آزمایشی همین مرورگر را تغییر می‌دهد.</p></section>}
     {tab==='plans'&&<section className="daap-dev-card"><h2>طرح‌ها</h2><div className="daap-interactive-plan-grid">{data.plans.filter(x=>x.enabled).map(x=><article key={x.id}><small>{x.tier}</small><h3>{x.title}</h3><p>{x.days?x.days+' روز':x.months?x.months+' ماه':'مدت توافقی'}</p><b>{x.amount===null?'قیمت تعریف نشده':x.amount===0?'رایگان':x.amount.toLocaleString('fa-IR')+' ریال'}</b><ul>{x.features.map(f=><li key={f}>{f}</li>)}</ul><button disabled={mySubs.some(s=>['pending','active'].includes(s.status))} onClick={()=>requestPlan(x.id)}>درخواست آزمایشی طرح</button></article>)}</div></section>}
     {tab==='subscriptions'&&<section className="daap-dev-card"><h2>اشتراک من</h2>{mySubs.map(x=><div className="daap-interactive-record" key={x.id}><div><b>{data.plans.find(p=>p.id===x.planId)?.title||'طرح'}</b><small>ثبت: {faDate(x.createdAt)}{x.reviewedAt?' · بررسی: '+faDate(x.reviewedAt):''}</small></div><StateLabel value={x.status}/></div>)}{!mySubs.length&&<p className="daap-interactive-empty">هنوز درخواست اشتراکی ثبت نشده است.</p>}<p className="daap-interactive-note">درخواست‌ها فقط در همین محیط آزمایشی بررسی می‌شوند.</p></section>}
     {tab==='organizations'&&<section className="daap-dev-card"><h2>سازمان‌ها</h2>{data.orgs.filter(x=>x.ownerEmail===data.profile.email).map(x=><div className="daap-interactive-record" key={x.id}><div><b>{x.name}</b><small>{x.slug}</small></div><StateLabel value={x.status}/></div>)}<form className="daap-interactive-form" onSubmit={addOrganization}><label>نام سازمان<input value={orgName} onChange={e=>setOrgName(e.target.value)} required minLength={2}/></label><button type="submit"><Plus size={15}/> درخواست سازمان</button></form><p className="daap-interactive-note">درخواست در پنل مدیریت آزمایشی دیده می‌شود.</p></section>}
     {tab==='devices'&&<section className="daap-dev-card"><h2>دستگاه‌ها</h2><div className="daap-interactive-record"><div><b>این مرورگر</b><small>دستگاه محلی · دفترهای همین دستگاه</small></div><StateLabel value="active"/></div><p className="daap-interactive-empty">مدیریت دستگاه ابری تا زمان فعال‌شدن همگام‌سازی در دسترس نیست.</p></section>}
     {tab==='storage'&&<section className="daap-dev-card"><h2>فضای ذخیره‌سازی</h2><div className="daap-interactive-lock"><HardDrive size={22}/><div><b>دفترهای محلی</b><span>دفترها و دست‌نوشته‌ها در IndexedDB همین دستگاه ذخیره می‌شوند.</span></div></div><div className="daap-interactive-lock"><CloudOff size={22}/><div><b>فضای ابری خاموش است</b><span>بارگذاری یا همگام‌سازی خودکار انجام نمی‌شود.</span></div></div><Link href="/" className="daap-interactive-link"><BookOpen size={15}/> بازگشت به دفترها</Link></section>}
     {tab==='security'&&<section className="daap-dev-card"><h2>امنیت حساب</h2><div className="daap-interactive-lock"><KeyRound size={22}/><div><b>ورود محلی آزمایشی</b><span>این ورود برای نمایش پنل در حالت توسعه است و جایگزین حساب ابری یا رمزنگاری محتوای دفترها نیست.</span></div></div><div className="daap-interactive-lock"><ShieldCheck size={22}/><div><b>صندوق رمز‌شده</b><span>نسخه رمز‌شده را از کتابخانه بساز؛ نسخه اصلی دست‌نخورده می‌ماند.</span></div></div></section>}
    </>}
    <footer className="daap-dev-footer"><span>داپ · دفتر الکترونیک پَلمه</span><span>داده آزمایشی فقط در همین مرورگر</span><Link href="/">بازگشت به دفترها</Link></footer>
   </div>
  </main>;
}
