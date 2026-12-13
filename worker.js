// Bot Telegram Dava v2 — Cloudflare Worker (cepat, tanpa perlu aplikasi terbuka).
// Binding KV: DAVA | Secret: BOT_TOKEN, TG_SECRET, API_KEY, ALLOWED_CHAT_ID
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{...CORS,'Content-Type':'application/json'}});
const tg=(env,m,b)=>fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).catch(()=>0);
const rp=n=>'Rp'+n.toLocaleString('id-ID');
const DEF={i:['Gaji','Usaha','Bonus','Lainnya'],o:['Makanan','Transportasi','Belanja','Tagihan','Kesehatan','Hiburan','Lainnya']};
let cc=null,ct=0;
const getCfg=async env=>{if(cc&&Date.now()-ct<10000)return cc;cc=JSON.parse(await env.DAVA.get('config')||'{}');ct=Date.now();return cc};
const wib=ts=>new Date(ts*1000).toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
const catsOf=(cfg,t)=>(t==='i'?cfg.income:cfg.expense)||DEF[t];

function warnText(cat,limit,spent,fmt){const pct=spent/limit*100,left=limit-spent,pick=a=>a[Math.floor(Math.random()*a.length)];
 if(pct<50)return '';
 if(pct<80)return pick([`Udah kepake ${Math.round(pct)}% anggaran ${cat}. Sisa ${fmt(left)} buat sisa bulan ini, atur pelan-pelan ya.`,`Anggaran ${cat} tinggal ${fmt(left)}. Baru separuh jalan, jangan sampai kebablasan.`]);
 if(pct<100)return pick([`Awas, anggaran ${cat} tinggal ${fmt(left)}. Rem dulu ya, belum akhir bulan.`,`Sisa ${fmt(left)} lagi buat ${cat}. Mending mikir dua kali sebelum belanja lagi.`]);
 if(left===0)return `Anggaran ${cat} pas habis. Sisa bulan ini jangan nambah di kategori ini ya.`;
 return `Anggaran ${cat} udah lewat ${fmt(-left)} dari batas. Stop dulu ya, ini udah kebablasan.`}
function parseAmount(s){
  const m=s.toLowerCase().match(/^(\d+(?:[.,]\d+)*)(rb|ribu|k|jt|juta)?$/);if(!m)return 0;
  if(!m[2])return Number(m[1].replace(/[.,]/g,''));
  return Math.round(parseFloat(m[1].replace(',','.'))*(/jt|juta/.test(m[2])?1e6:1e3));
}
// Semua keadaan disimpan di callback_data & teks pesan, jadi tanpa baca/tulis KV saat memilih (cepat).
function keyboard(cfg,t,amt,acc){
  const kb=[];
  (cfg.accounts||[]).forEach((a,i)=>{if(i%3==0)kb.push([]);kb[kb.length-1].push({text:(i==acc?'✓ ':'')+a.name,callback_data:`a|${t}|${amt}|${i}`})});
  catsOf(cfg,t).forEach((c,i)=>{if(i%2==0)kb.push([]);kb[kb.length-1].push({text:c,callback_data:`c|${t}|${amt}|${i}|${acc}`})});
  kb.push([{text:'📱 Pilih di aplikasi',callback_data:`p|${t}|${amt}|${acc}`},{text:'❌ Batal',callback_data:'x'}]);
  return {inline_keyboard:kb};
}
const head=(t,amt,desc,cfg,acc)=>`${t==='i'?'💰 Masuk':'💸 Keluar'} ${rp(amt)} — ${desc}\n🏦 Akun: ${(cfg.accounts||[])[acc]?.name||'-'}\nPilih kategori:`;

async function onMessage(env,m){
  const chat=m.chat.id,say=t=>tg(env,'sendMessage',{chat_id:chat,text:t});
  if(String(chat)!==String(env.ALLOWED_CHAT_ID))return say(`Chat ID kamu: ${chat}\nIsi secret ALLOWED_CHAT_ID dengan angka ini.`);
  const x=(m.text||'').trim().match(/^(masuk|keluar|in|out|\+|-)\s+(\S+)\s*(.*)$/i);
  if(!x)return say('Contoh:\nkeluar 25rb makan siang\nmasuk 5jt gaji\nkeluar 30000 bensin @dana');
  const t=/^(masuk|in|\+)$/i.test(x[1])?'i':'o',amt=parseAmount(x[2]);
  if(!amt)return say('Nominal tidak terbaca. Contoh: 25000, 25.000, 25rb, 1,5jt');
  const cfg=await getCfg(env),accs=cfg.accounts||[];let desc=x[3],acc=Math.max(0,accs.findIndex(a=>a.id===cfg.defaultAccount));
  const a=desc.match(/@(\S+)/);
  if(a){const f=accs.findIndex(z=>z.name.toLowerCase().replace(/\s/g,'').includes(a[1].toLowerCase()));if(f>=0)acc=f;desc=desc.replace(a[0],'')}
  desc=desc.trim()||(t==='i'?'Pemasukan':'Pengeluaran');
  return tg(env,'sendMessage',{chat_id:chat,text:head(t,amt,desc,cfg,acc),reply_markup:keyboard(cfg,t,amt,acc)});
}

async function onCallback(env,q){
  const msg=q.message,chat=msg.chat.id;if(String(chat)!==String(env.ALLOWED_CHAT_ID))return;
  const d=q.data.split('|'),k=d[0];
  const edit=(text,rm)=>tg(env,'editMessageText',{chat_id:chat,message_id:msg.message_id,text,reply_markup:rm||{inline_keyboard:[]}});
  const ans=text=>tg(env,'answerCallbackQuery',{callback_query_id:q.id,text});
  if(k==='x')return Promise.all([ans(),edit('❌ Dibatalkan')]);
  const cfg=await getCfg(env),accs=cfg.accounts||[],t=d[1],amt=Number(d[2]);
  const desc=msg.text.split('\n')[0].split(' — ').slice(1).join(' — ');
  if(k==='a'){const acc=Number(d[3]);return Promise.all([ans(),edit(head(t,amt,desc,cfg,acc),keyboard(cfg,t,amt,acc))])}
  const acc=Number(k==='c'?d[4]:d[3]),needCat=k==='p',category=needCat?'':(catsOf(cfg,t)[Number(d[3])]||'Lainnya');
  const tx={id:'tgm'+msg.message_id,type:t==='i'?'Pemasukan':'Pengeluaran',date:wib(msg.date),description:desc,category,amount:amt,accountId:accs[acc]?.id||'',toAccountId:null,notes:'via Telegram'};
  if(needCat)tx.needCat=true;
  const save=(async()=>{const ib=((await env.DAVA.get('inbox','json'))||[]).filter(i=>i.id!==tx.id);const pend=ib.filter(i=>i.type==='Pengeluaran'&&i.category===category&&String(i.date).slice(0,7)===cfg.month).reduce((a,i)=>a+i.amount,0);ib.push(tx);await env.DAVA.put('inbox',JSON.stringify(ib));return pend})();
  const pend=await save,b=t==='o'&&!needCat&&cfg.budgets?.[category];
  const warn=b&&b.limit&&tx.date.slice(0,7)===cfg.month?warnText(category,b.limit,b.spent+pend+amt,rp):'';
  return Promise.all([ans('Tercatat ✅'),edit(`✅ Tercatat\n${tx.type} ${rp(amt)} — ${desc}\n🏦 ${accs[acc]?.name||'-'}\n🏷 ${needCat?'Pilih kategori di aplikasi':category}${warn?'\n\n⚠️ '+warn:''}`)]);
}

export default{async fetch(req,env,ctx){
  const u=new URL(req.url);if(req.method==='OPTIONS')return new Response(null,{headers:CORS});
  if(u.pathname==='/telegram'&&req.method==='POST'){
    if(req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.TG_SECRET)return new Response('no',{status:403});
    const up=await req.json();
    ctx.waitUntil(up.message?onMessage(env,up.message):up.callback_query?onCallback(env,up.callback_query):Promise.resolve());
    return new Response('ok');   // balas Telegram seketika, proses jalan di belakang
  }
  if(req.headers.get('Authorization')!=='Bearer '+env.API_KEY)return J({error:'unauthorized'},401);
  if(u.pathname==='/inbox')return J({items:(await env.DAVA.get('inbox','json'))||[]});
  if(u.pathname==='/ack'){const{ids=[]}=await req.json(),ib=(await env.DAVA.get('inbox','json'))||[];await env.DAVA.put('inbox',JSON.stringify(ib.filter(t=>!ids.includes(t.id))));return J({ok:1})}
  if(u.pathname==='/config'){await env.DAVA.put('config',await req.text());cc=null;return J({ok:1})}
  return J({error:'not found'},404);
}};
