'use client';
import { useState } from 'react';
export default function DevPanelPreview({ panel }: { panel: 'account' | 'admin' }) {
  const admin = panel === 'admin';
  const items = admin
    ? [['Ú©Ø§Ø±Ø¨Ø±Ø§Ù†','Ø­Ø³Ø§Ø¨â€ŒÙ‡Ø§ Ùˆ ÙˆØ¶Ø¹ÛŒØª Ø¯Ø³ØªØ±Ø³ÛŒ'],['Ø³Ø§Ø²Ù…Ø§Ù†â€ŒÙ‡Ø§','ÙØ¶Ø§Ù‡Ø§ÛŒ Ú©Ø§Ø±ÛŒ Ùˆ Ø§Ø¹Ø¶Ø§'],['Ø§Ø´ØªØ±Ø§Ú©â€ŒÙ‡Ø§','Ø·Ø±Ø­â€ŒÙ‡Ø§ Ùˆ Ø§Ø¹ØªØ¨Ø§Ø±'],['Ù¾Ø±Ø¯Ø§Ø®Øªâ€ŒÙ‡Ø§','ØªØ±Ø§Ú©Ù†Ø´â€ŒÙ‡Ø§ Ùˆ ÙˆØ¶Ø¹ÛŒØª Ù¾Ø±Ø¯Ø§Ø®Øª'],['Ø¯Ø³ØªÚ¯Ø§Ù‡â€ŒÙ‡Ø§','Ø¯Ø³ØªÚ¯Ø§Ù‡â€ŒÙ‡Ø§ÛŒ Ù…ØªØµÙ„'],['Ú¯Ø²Ø§Ø±Ø´ Ø§Ù…Ù†ÛŒØªÛŒ','Ø±ÙˆÛŒØ¯Ø§Ø¯Ù‡Ø§ Ùˆ Ø³ÙˆØ§Ø¨Ù‚'],['ØªÙ†Ø¸ÛŒÙ…Ø§Øª','Ù¾ÛŒÚ©Ø±Ø¨Ù†Ø¯ÛŒ Ø¨Ø±Ù†Ø§Ù…Ù‡']]
    : [['Ù…Ø´Ø®ØµØ§Øª Ú©Ø§Ø±Ø¨Ø±ÛŒ','Ø§Ø·Ù„Ø§Ø¹Ø§Øª Ø­Ø³Ø§Ø¨ Ùˆ Ø§Ù…Ù†ÛŒØª'],['Ø¯ÙØªØ±Ù‡Ø§ÛŒ Ù…Ù†','Ø¯ÙØªØ±Ù‡Ø§ÛŒ Ø°Ø®ÛŒØ±Ù‡â€ŒØ´Ø¯Ù‡ Ø±ÙˆÛŒ Ø¯Ø³ØªÚ¯Ø§Ù‡'],['Ø¯Ø³ØªÚ¯Ø§Ù‡â€ŒÙ‡Ø§','Ø¯Ø³ØªÚ¯Ø§Ù‡â€ŒÙ‡Ø§ÛŒ Ù…ØªØµÙ„'],['Ù‡Ù…Ú¯Ø§Ù…â€ŒØ³Ø§Ø²ÛŒ','ÙˆØ¶Ø¹ÛŒØª Ù¾Ø´ØªÛŒØ¨Ø§Ù† Ø±Ù…Ø²Ú¯Ø°Ø§Ø±ÛŒâ€ŒØ´Ø¯Ù‡'],['Ø§Ø´ØªØ±Ø§Ú© Ù…Ù†','Ø·Ø±Ø­ Ùˆ Ø§Ø¹ØªØ¨Ø§Ø±'],['ÙØ¶Ø§ÛŒ Ø°Ø®ÛŒØ±Ù‡â€ŒØ³Ø§Ø²ÛŒ','ÙˆØ¶Ø¹ÛŒØª ÙØ¶Ø§ÛŒ Ù…Ø­Ù„ÛŒ Ùˆ Ø§Ø¨Ø±ÛŒ']];
  const [busy, setBusy] = useState(false);
  async function logout() { setBusy(true); await fetch('/api/dev-panel-logout',{method:'DELETE'}); window.location.reload(); }
  return <main dir="rtl" style={{minHeight:'100vh',padding:24,background:'#f2f5f9',color:'#172b45',fontFamily:'Tahoma,Arial,sans-serif'}}>
    <div style={{maxWidth:1100,margin:'0 auto'}}>
      <header style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,flexWrap:'wrap',padding:'10px 0 22px'}}>
        <div style={{display:'flex',alignItems:'center',gap:12}}><img src="/daap-logo.png" alt="DAAP" style={{width:54,height:54,objectFit:'contain'}}/><div><small style={{color:'#a77a29',fontWeight:700}}>DAAP Â· LOCAL TEST</small><h1 style={{margin:'5px 0',fontSize:23}}>{admin?'Ù¾Ù†Ù„ Ù…Ø¯ÛŒØ±ÛŒØª':'Ù¾Ù†Ù„ Ú©Ø§Ø±Ø¨Ø±ÛŒ'}</h1></div></div>
        <button onClick={()=>void logout()} disabled={busy} style={{border:'1px solid #d5dde7',borderRadius:9,background:'#fff',padding:'10px 16px',cursor:'pointer'}}>{busy?'...':'Ø®Ø±ÙˆØ¬'}</button>
      </header>
      <section style={{borderRadius:14,padding:16,background:'#fff6df',border:'1px solid #ecd59e',marginBottom:20,color:'#76541e',fontSize:13,lineHeight:2}}><b>Ù¾ÛŒØ´â€ŒÙ†Ù…Ø§ÛŒØ´ Ù…Ø­Ù„ÛŒ</b> â€” Ø§ÛŒÙ† ØµÙØ­Ù‡ Ø¨Ø±Ø§ÛŒ Ø¢Ø²Ù…Ø§ÛŒØ´ ÙˆØ±ÙˆØ¯ Ùˆ Ø¸Ø§Ù‡Ø± Ù¾Ù†Ù„ Ø§Ø³ØªØ› ØªØ§ Ø§ØªØµØ§Ù„ PostgreSQLØŒ Ø¯Ø§Ø¯Ù‡â€ŒÙ‡Ø§ Ùˆ Ø¹Ù…Ù„ÛŒØ§Øª ÙˆØ§Ù‚Ø¹ÛŒ ÙØ¹Ø§Ù„ Ù†ÛŒØ³ØªÙ†Ø¯.</section>
      <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:14}}>{items.map(([title,detail])=><article key={title} style={{background:'#fff',border:'1px solid #e1e7ef',borderRadius:14,padding:20,boxShadow:'0 5px 18px #18395d0b'}}><h2 style={{fontSize:16,margin:'0 0 10px'}}>{title}</h2><p style={{color:'#738196',fontSize:12,lineHeight:1.9,margin:0}}>{detail}</p><small style={{display:'inline-block',marginTop:14,color:'#9a742e'}}>Ø¯Ø± Ø§Ù†ØªØ¸Ø§Ø± Ø§ØªØµØ§Ù„ Ø¨Ù‡ Ø³Ø±ÙˆÛŒØ³</small></article>)}</section>
      <footer style={{marginTop:22,display:'flex',justifyContent:'space-between',gap:12,flexWrap:'wrap',color:'#8290a0',fontSize:11}}><span>Ø¯ÙØªØ±Ù‡Ø§ÛŒ Ù…Ø­Ù„ÛŒ Ùˆ Ø±Ù…Ø²Ú¯Ø°Ø§Ø±ÛŒâ€ŒØ´Ø¯Ù‡ Ù…Ø³ØªÙ‚Ù„ Ø¨Ø§Ù‚ÛŒ Ù…ÛŒâ€ŒÙ…Ø§Ù†Ù†Ø¯.</span><a href="/" style={{color:'#42658b'}}>Ø¨Ø§Ø²Ú¯Ø´Øª Ø¨Ù‡ Ø¯ÙØªØ±Ù‡Ø§</a></footer>
    </div>
  </main>;
}