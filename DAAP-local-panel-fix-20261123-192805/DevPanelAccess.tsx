'use client';
import { useState, type FormEvent } from 'react';
export default function DevPanelAccess({ panel }: { panel: 'account' | 'admin' }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch('/api/dev-panel-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'ÙˆØ±ÙˆØ¯ Ø§Ù†Ø¬Ø§Ù… Ù†Ø´Ø¯.');
      window.location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Ø®Ø·Ø§ Ø¯Ø± ÙˆØ±ÙˆØ¯'); }
    finally { setBusy(false); }
  }
  return <main dir="rtl" style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:20,background:'linear-gradient(145deg,#071a35,#153d65)',fontFamily:'Tahoma,Arial,sans-serif'}}>
    <form onSubmit={submit} style={{width:'min(100%,390px)',padding:28,borderRadius:20,background:'#fff',display:'grid',gap:15,boxShadow:'0 24px 70px #0005'}}>
      <img src="/daap-logo.png" alt="DAAP" style={{width:68,height:68,objectFit:'contain',justifySelf:'center'}} />
      <small style={{textAlign:'center',color:'#a77a29',fontWeight:700}}>DAAP Â· LOCAL TEST</small>
      <h1 style={{textAlign:'center',fontSize:21,color:'#172b45',margin:0}}>{panel === 'admin' ? 'ÙˆØ±ÙˆØ¯ Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒ Ù¾Ù†Ù„ Ù…Ø¯ÛŒØ±ÛŒØª' : 'ÙˆØ±ÙˆØ¯ Ø¢Ø²Ù…Ø§ÛŒØ´ÛŒ Ù¾Ù†Ù„ Ú©Ø§Ø±Ø¨Ø±ÛŒ'}</h1>
      <p style={{textAlign:'center',fontSize:12,color:'#68788b',margin:0}}>Ø±Ù…Ø² ÙÙ‚Ø· Ø¯Ø± Ø§Ø¬Ø±Ø§ÛŒ Ù…Ø­Ù„ÛŒ ÙØ¹Ø§Ù„ Ø§Ø³Øª.</p>
      <input type="password" inputMode="numeric" autoComplete="off" aria-label="Ø±Ù…Ø² ÙˆØ±ÙˆØ¯" placeholder="Ø±Ù…Ø² ÙˆØ±ÙˆØ¯" value={password} onChange={e=>setPassword(e.target.value)} required style={{padding:13,border:'1px solid #d8e0e9',borderRadius:10,textAlign:'center',fontSize:18}} />
      {error && <p role="alert" style={{color:'#b42318',margin:0,textAlign:'center'}}>{error}</p>}
      <button disabled={busy || !password} style={{padding:13,border:0,borderRadius:10,background:'#d6a64c',color:'#172b45',fontWeight:800}}>{busy ? 'Ø¯Ø± Ø­Ø§Ù„ ÙˆØ±ÙˆØ¯...' : 'ÙˆØ±ÙˆØ¯'}</button>
      <a href="/" style={{textAlign:'center',color:'#42658b',fontSize:13}}>Ø¨Ø§Ø²Ú¯Ø´Øª Ø¨Ù‡ Ø¯ÙØªØ±Ù‡Ø§</a>
    </form>
  </main>;
}