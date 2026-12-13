// Bot Telegram Dava v4 — Cloudflare Worker. Menulis langsung ke Firebase Dava, aplikasi tidak perlu dibuka.
// Secret: BOT_TOKEN, TG_SECRET, API_KEY, ALLOWED_CHAT_ID, FIREBASE_API_KEY, FIREBASE_PROJECT_ID, FIREBASE_EMAIL, FIREBASE_PASSWORD
// KV "DAVA" opsional: dipakai sebagai cadangan kalau Firebase gagal (aplikasi mengambilnya saat dibuka).
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{...CORS,'Content-Type':'application/json'}});
const tg=(env,m,b)=>fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).catch(()=>0);
const rp=n=>'Rp'+n.toLocaleString('id-ID');
const DEF={i:['Gaji','Usaha','Bonus','Lainnya'],o:['Makanan','Transportasi','Belanja','Tagihan','Kesehatan','Hiburan','Lainnya']};
const wib=ts=>new Date(ts*1000).toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
const catsOf=(cfg,t)=>(t==='i'?cfg.income:cfg.expense)||DEF[t];
function warnText(cat,limit,spent,fmt,before){const pct=spent/limit*100,left=limit-spent,sisa=Math.max(0,Math.round(100-pct)),p=Math.round(pct),pick=a=>a[(Math.floor(spent/1000)+cat.length)%a.length],up=v=>before!=null&&before/limit*100<v&&pct>=v;
 if(pct<50)return pick([`Masih aman. Baru ${p}% anggaran ${cat} kepake, sisa ${fmt(left)}. Kamu on track.`,`Aman terkendali, ${cat} sisa ${fmt(left)}. Pertahankan ritmenya.`,`Keuanganmu lagi rapi. ${cat} baru ${p}%, sisa ${fmt(left)}. Mantap.`]);
 if(pct<75)return up(50)?`Anggaran ${cat} nyentuh 50%. Waspada, sisa ${fmt(left)}. Mulai dikontrol ya.`:pick([`Waspada, ${p}% anggaran ${cat} udah kepake. Sisa ${fmt(left)}.`,`${cat} udah lewat setengah jalan, sisa ${fmt(left)}. Rem dikit ya.`,`Sisa ${fmt(left)} buat ${cat}. Mulai pilih mana yang beneran perlu.`]);
 if(pct<100)return up(75)?`Anggaran ${cat} nyentuh 75%. Tinggal ${sisa}% (${fmt(left)}), dompetnya udah kasih kode merah.`:pick([`Tinggal ${sisa}% (${fmt(left)}) buat ${cat}. Masih mau checkout lagi?`,`Awas, ${cat} sisa ${fmt(left)} doang. Satu transaksi lagi bisa jebol.`,`${cat} udah merah, sisa ${fmt(left)}. Dompetnya mohon dikasihani.`]);
 if(left===0)return `Anggaran ${cat} pas habis. Sisa bulan ini jangan nambah di sini ya.`;
 return pick([`Anggaran ${cat} udah lewat ${fmt(-left)}. Mau nyadar dulu atau lanjut jebol?`,`${cat} jebol ${fmt(-left)} dari batas. Dompetnya udah capek, kamu kapan?`,`Anggaran ${cat} udah teriak cukup. Lewat ${fmt(-left)}, saatnya berhenti.`])}
const tierEmoji=(spent,limit)=>spent/limit>=.75?'🔴':spent/limit>=.5?'🟡':'🔵';
// ---- Firebase (REST) ----
const fbOn=env=>!!(env.FIREBASE_API_KEY&&env.FIREBASE_PROJECT_ID&&env.FIREBASE_EMAIL&&env.FIREBASE_PASSWORD);
let fbTok=null;
async function fbAuth(env){
  if(fbTok&&Date.now()<fbTok.exp)return fbTok;
  const r=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${env.FIREBASE_API_KEY}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:env.FIREBASE_EMAIL,password:env.FIREBASE_PASSWORD,returnSecureToken:true})}).then(r=>r.json());
  if(!r.idToken)throw Error('login Firebase gagal: '+(r.error?.message||'tidak diketahui'));
  return fbTok={t:r.idToken,uid:r.localId,exp:Date.now()+50*60000};
}
async function fbFetch(env,qs,opt={}){
  for(let i=0;i<2;i++){
    const a=await fbAuth(env);
    const r=await fetch(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/dava/${a.uid}${qs}`,{...opt,headers:{Authorization:'Bearer '+a.t,'Content-Type':'application/json'}});
    if(r.status===401&&!i){fbTok=null;continue}
    if(!r.ok)throw Error('firestore '+r.status);
    return r.json();
  }
}
const fbRead=async env=>{const d=await fbFetch(env,'');return{data:JSON.parse(d.fields.json.stringValue),updateTime:d.updateTime}};
const fbWrite=(env,data,ut)=>fbFetch(env,`?updateMask.fieldPaths=json&updateMask.fieldPaths=updatedAt&currentDocument.updateTime=${encodeURIComponent(ut)}`,{method:'PATCH',body:JSON.stringify({fields:{json:{stringValue:JSON.stringify(data)},updatedAt:{timestampValue:new Date().toISOString()}}})});
// Daftar akun, kategori, dan sisa anggaran dihitung langsung dari data Dava.
function cfgFrom(d){
  const m=wib(Date.now()/1000).slice(0,7),bs=(d.budgets||[]).filter(b=>b.month===m);
  const spent=c=>(d.transactions||[]).filter(t=>t.type==='Pengeluaran'&&t.category===c&&String(t.date).slice(0,7)===m).reduce((a,t)=>a+t.amount,0);
  const names=bs.map(b=>b.category);
  return{month:m,accounts:(d.accounts||[]).map(a=>({id:a.id,name:a.name})),
    expense:names.length?[...new Set([...names,'Lainnya'])]:(d.categories?.expense||DEF.o),
    income:d.categories?.income||DEF.i,
    budgets:Object.fromEntries(bs.map(b=>[b.category,{limit:b.limit,spent:spent(b.category)}]))};
}
let cc=null,ct=0;
const getCfg=async env=>{
  if(cc&&Date.now()-ct<10000)return cc;
  let c=null;
  if(fbOn(env))try{c=cfgFrom((await fbRead(env)).data)}catch(e){}
  if(!c&&env.DAVA)c=JSON.parse(await env.DAVA.get('config')||'{}');
  ct=Date.now();return cc=c||{};
};
// Simpan transaksi: langsung ke Firebase (coba 3x), cadangan ke KV inbox.
async function record(env,cfg,tx){
  if(fbOn(env))for(let i=0;i<3;i++)try{
    const{data,updateTime}=await fbRead(env),c=cfgFrom(data),b=c.budgets[tx.category];
    data.transactions=data.transactions||[];
    if(!data.transactions.some(t=>t.id===tx.id)){const{newCat,...t2}=tx;data.transactions.push(t2);if(newCat){const k=tx.type==='Pemasukan'?'income':'expense',L=(data.categories=data.categories||{});L[k]=L[k]||[];if(!L[k].includes(tx.category))L[k].push(tx.category)}await fbWrite(env,data,updateTime)}
    cc=null;return{b,spent:b?.spent||0,month:c.month};
  }catch(e){}
  if(!env.DAVA)throw Error('gagal menyimpan');
  const ib=((await env.DAVA.get('inbox','json'))||[]).filter(i=>i.id!==tx.id);
  const b=cfg.budgets?.[tx.category],pend=ib.filter(i=>i.type==='Pengeluaran'&&i.category===tx.category&&String(i.date).slice(0,7)===cfg.month).reduce((a,i)=>a+i.amount,0);
  ib.push(tx);await env.DAVA.put('inbox',JSON.stringify(ib));
  return{b,spent:(b?.spent||0)+pend,month:cfg.month};
}
function parseAmount(s){
  const m=s.toLowerCase().match(/^(\d+(?:[.,]\d+)*)(rb|ribu|k|jt|juta)?$/);if(!m)return 0;
  if(!m[2])return Number(m[1].replace(/[.,]/g,''));
  return Math.round(parseFloat(m[1].replace(',','.'))*(/jt|juta/.test(m[2])?1e6:1e3));
}
// Keadaan ada di callback_data & teks pesan: s=pilih akun, c=pilih kategori, p=kategori di aplikasi, g=ganti akun, x=batal
const grid=(items,n,mk)=>{const kb=[];items.forEach((v,i)=>{if(i%n==0)kb.push([]);kb[kb.length-1].push(mk(v,i))});return kb};
const accKb=(cfg,t,amt)=>({inline_keyboard:[...grid(cfg.accounts||[],2,(a,i)=>({text:'🏦 '+a.name,callback_data:`s|${t}|${amt}|${i}`})),[{text:'❌ Batal',callback_data:'x'}]]});
const kfmt=n=>{const a=Math.abs(n);return a>=1e6?(a/1e6).toFixed(1).replace('.0','').replace('.',',')+'jt':a>=1e3?Math.round(a/1e3)+'rb':String(a)};
const catLabel=(cfg,t,c)=>{const b=t==='o'&&cfg.budgets?.[c];if(!b||!b.limit)return c;const l=b.limit-b.spent;return `${tierEmoji(b.spent,b.limit)} ${c} · ${l>=0?'sisa '+kfmt(l):'lewat '+kfmt(-l)}`};
const catKb=(cfg,t,amt,acc)=>({inline_keyboard:[...grid(catsOf(cfg,t),2,(c,i)=>({text:catLabel(cfg,t,c),callback_data:`c|${t}|${amt}|${i}|${acc}`})),[{text:'➕ Kategori baru',callback_data:`n|${t}|${amt}|${acc}`},{text:'📱 Pilih di aplikasi',callback_data:`p|${t}|${amt}|${acc}`}],[{text:'❌ Batal',callback_data:'x'}]]});
const doneText=(tx,accName,needCat,r)=>{const lim=r.b?.limit,warn=tx.type==='Pengeluaran'&&!needCat&&lim&&tx.date.slice(0,7)===r.month?warnText(tx.category,lim,r.spent+tx.amount,rp,r.spent):'';return `✅ Tercatat\n${tx.type} ${rp(tx.amount)} — ${tx.description}\n🏦 ${accName||'-'}\n🏷 ${needCat?'Pilih kategori di aplikasi':tx.category+(tx.newCat?' (kategori baru)':'')}${warn?`\n\n${tierEmoji(r.spent+tx.amount,lim)} ${warn}`:(tx.type==='Pengeluaran'&&!needCat&&!lim?`\n\nℹ️ ${tx.category} belum punya anggaran bulan ini, jadi belum ada pantauan.`:'')}`};
const head=(t,amt,desc,cfg,acc)=>`${t==='i'?'💰 Masuk':'💸 Keluar'} ${rp(amt)} — ${desc}\n`+(acc==null?(t==='i'?'Masuk ke Kas & Bank yang mana?':'Keluar lewat Kas & Bank yang mana?'):`🏦 Akun: ${(cfg.accounts||[])[acc]?.name||'-'}\nPilih kategori anggaran:`);

async function onMessage(env,m){
  const chat=m.chat.id,say=t=>tg(env,'sendMessage',{chat_id:chat,text:t});
  if(String(chat)!==String(env.ALLOWED_CHAT_ID))return say(`Chat ID kamu: ${chat}\nIsi secret ALLOWED_CHAT_ID dengan angka ini.`);
  if(m.reply_to_message?.text?.startsWith('✏️ Kategori baru'))return onNewCat(env,m,m.reply_to_message.text);
  if(/^\/?(anggaran|budget)$/i.test((m.text||'').trim()))return budgetList(env,chat);
  const x=(m.text||'').trim().match(/^(masuk|keluar|in|out|\+|-)\s+(\d[\d.,]*)(?:\s*(rb|ribu|k|jt|juta)(?=\s|$))?\s*(.*)$/i);
  if(!x)return say('Contoh:\nkeluar 10 rb makan siang ayam\nmasuk 5jt gaji\nkeluar 30000 bensin @dana\nanggaran (lihat status semua anggaran)');
  const t=/^(masuk|in|\+)$/i.test(x[1])?'i':'o',amt=parseAmount(x[2]+(x[3]||''));
  if(!amt)return say('Nominal tidak terbaca. Contoh: 25000, 25.000, 25rb, 1,5jt');
  const cfg=await getCfg(env),accs=cfg.accounts||[];let desc=x[4],acc=null;
  const a=desc.match(/@(\S+)/);
  if(a){const f=accs.findIndex(z=>z.name.toLowerCase().replace(/\s/g,'').includes(a[1].toLowerCase()));if(f>=0)acc=f;desc=desc.replace(a[0],'')}
  if(acc==null&&accs.length<=1)acc=0;
  desc=desc.trim()||(t==='i'?'Pemasukan':'Pengeluaran');
  const note=accs.length?'':(fbOn(env)?'\n⚠️ Gagal membaca data Dava. Cek secret Firebase di Cloudflare.':'\n⚠️ Data akun & anggaran belum terhubung ke Dava. Lihat panduan.');
  return tg(env,'sendMessage',{chat_id:chat,text:head(t,amt,desc,cfg,acc)+note,reply_markup:acc==null?accKb(cfg,t,amt):catKb(cfg,t,amt,acc)});
}

async function budgetList(env,chat){
  const cfg=await getCfg(env),rows=Object.entries(cfg.budgets||{}).filter(([,b])=>b.limit).map(([c,b])=>({c,...b,pct:b.spent/b.limit*100})).sort((a,b)=>b.pct-a.pct);
  const text=rows.length?'📊 Anggaran bulan ini\n\n'+rows.map(x=>`${tierEmoji(x.spent,x.limit)} ${x.c}: ${Math.round(x.pct)}% (${rp(x.spent)} / ${rp(x.limit)}) · ${x.spent>x.limit?'lewat '+rp(x.spent-x.limit):'sisa '+rp(x.limit-x.spent)}${x.pct>=50?'\n    ↳ '+warnText(x.c,x.limit,x.spent,rp):''}`).join('\n\n')+'\n\n🔵 aman (0-50%)  🟡 waspada (50-75%)  🔴 hati-hati (75%+)':'Belum ada anggaran bulan ini yang terbaca dari Dava. Buat anggaran di menu Anggaran, lalu cek /test di worker kalau tetap kosong.';
  return tg(env,'sendMessage',{chat_id:chat,text});
}

async function onNewCat(env,m,rt){
  const chat=m.chat.id,say=t=>tg(env,'sendMessage',{chat_id:chat,text:t}),L=rt.split('\n');
  const x=(L[1]||'').match(/^(?:💸 Keluar|💰 Masuk) Rp([\d.]+) — (.*)$/),name=(m.text||'').trim().replace(/\s+/g,' ').slice(0,40);
  if(!x||!name)return say('Ketik nama kategorinya saja, misalnya: Skincare');
  const t=L[1].startsWith('💰')?'i':'o',cfg=await getCfg(env),accs=cfg.accounts||[],accName=(L[2]||'').replace('🏦 Akun: ','');
  const acc=Math.max(0,accs.findIndex(a=>a.name===accName)),ex=catsOf(cfg,t).find(c=>c.toLowerCase()===name.toLowerCase());
  const tx={id:'tgn'+m.message_id,type:t==='i'?'Pemasukan':'Pengeluaran',date:wib(m.date),description:x[2],category:ex||name[0].toUpperCase()+name.slice(1),amount:Number(x[1].replace(/\./g,'')),accountId:accs[acc]?.id||'',toAccountId:null,notes:'via Telegram'};
  if(!ex)tx.newCat=true;
  let r;try{r=await record(env,cfg,tx)}catch(e){return say('⚠️ Gagal menyimpan. Coba kirim ulang pesannya.')}
  return say(doneText(tx,accs[acc]?.name,false,r));
}

async function onCallback(env,q){
  const msg=q.message,chat=msg.chat.id;if(String(chat)!==String(env.ALLOWED_CHAT_ID))return;
  const d=q.data.split('|'),k=d[0];
  const edit=(text,rm)=>tg(env,'editMessageText',{chat_id:chat,message_id:msg.message_id,text,reply_markup:rm||{inline_keyboard:[]}});
  const ans=text=>tg(env,'answerCallbackQuery',{callback_query_id:q.id,text});
  if(k==='x')return Promise.all([ans(),edit('❌ Dibatalkan')]);
  const cfg=await getCfg(env),accs=cfg.accounts||[],t=d[1],amt=Number(d[2]);
  const desc=msg.text.split('\n')[0].split(' — ').slice(1).join(' — ');
  if(k==='s'){const acc=Number(d[3]);return Promise.all([ans(),edit(`${msg.text.split('\n')[0]}\n🏦 Akun: ${accs[acc]?.name||'-'} ✅`),tg(env,'sendMessage',{chat_id:chat,text:head(t,amt,desc,cfg,acc),reply_markup:catKb(cfg,t,amt,acc)})])}
  if(k==='n'){const acc=Number(d[3]),L=msg.text.split('\n');return Promise.all([ans(),edit(`⏳ Menunggu nama kategori baru…\n${L[0]}`),tg(env,'sendMessage',{chat_id:chat,text:`✏️ Kategori baru\n${L[0]}\n🏦 Akun: ${accs[acc]?.name||'-'}\nKetik nama kategorinya:`,reply_markup:{force_reply:true,input_field_placeholder:'Nama kategori'}})])}
  const acc=Number(k==='c'?d[4]:d[3]),needCat=k==='p',category=needCat?'':(catsOf(cfg,t)[Number(d[3])]||'Lainnya');
  const tx={id:'tgm'+msg.message_id,type:t==='i'?'Pemasukan':'Pengeluaran',date:wib(msg.date),description:desc,category,amount:amt,accountId:accs[acc]?.id||'',toAccountId:null,notes:'via Telegram'};
  if(needCat)tx.needCat=true;
  const quick=ans('Menyimpan…');
  let r;try{r=await record(env,cfg,tx)}catch(e){return Promise.all([quick,edit('⚠️ Gagal menyimpan. Coba kirim ulang pesannya.')])}
  return Promise.all([quick,edit(doneText(tx,accs[acc]?.name,needCat,r))]);
}

export default{async fetch(req,env,ctx){
  const u=new URL(req.url);if(req.method==='OPTIONS')return new Response(null,{headers:CORS});
  if(u.pathname==='/telegram'&&req.method==='POST'){
    if(req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.TG_SECRET)return new Response('no',{status:403});
    const up=await req.json();
    ctx.waitUntil(up.message?onMessage(env,up.message):up.callback_query?onCallback(env,up.callback_query):Promise.resolve());
    return new Response('ok');
  }
  if(u.pathname==='/test'){   // buka: https://ALAMAT-WORKER/test?key=API_KEY
    if(u.searchParams.get('key')!==env.API_KEY)return J({error:'unauthorized'},401);
    if(!fbOn(env))return J({firebase:'belum diisi',alasan:'Secret FIREBASE_* belum lengkap'});
    try{const c=cfgFrom((await fbRead(env)).data);return J({firebase:'ok',bulan:c.month,akun:c.accounts.map(a=>a.name),kategori_pengeluaran:c.expense,anggaran:Object.keys(c.budgets)})}
    catch(e){return J({firebase:'gagal',alasan:String(e.message)})}
  }
  if(req.headers.get('Authorization')!=='Bearer '+env.API_KEY)return J({error:'unauthorized'},401);
  if(!env.DAVA)return J({items:[]});
  if(u.pathname==='/inbox')return J({items:(await env.DAVA.get('inbox','json'))||[]});
  if(u.pathname==='/ack'){const{ids=[]}=await req.json(),ib=(await env.DAVA.get('inbox','json'))||[];await env.DAVA.put('inbox',JSON.stringify(ib.filter(t=>!ids.includes(t.id))));return J({ok:1})}
  if(u.pathname==='/config'){await env.DAVA.put('config',await req.text());cc=null;return J({ok:1})}
  return J({error:'not found'},404);
}};
