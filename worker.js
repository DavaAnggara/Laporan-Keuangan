// Bot Telegram Dava — Cloudflare Worker.
// Binding KV: DAVA | Secret: BOT_TOKEN, TG_SECRET, API_KEY, ALLOWED_CHAT_ID
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'};
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{...CORS,'Content-Type':'application/json'}});
const tg=(env,m,b)=>fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});
const kget=async(env,k,d)=>JSON.parse(await env.DAVA.get(k)||'null')??d;
const rp=n=>'Rp'+n.toLocaleString('id-ID');
const DEF={expense:['Makanan','Transportasi','Belanja','Tagihan','Pendidikan','Kesehatan','Hiburan','Lainnya'],income:['Gaji','Usaha','Bonus','Lainnya']};

function parseAmount(s){
  const m=s.toLowerCase().match(/^(\d+(?:[.,]\d+)*)(rb|ribu|k|jt|juta)?$/);if(!m)return 0;
  if(!m[2])return Number(m[1].replace(/[.,]/g,''));          // 50.000 -> 50000
  const mul=/jt|juta/.test(m[2])?1e6:1e3;                      // 1,5jt -> 1500000
  return Math.round(parseFloat(m[1].replace(',','.'))*mul);
}

async function onMessage(env,m){
  const chat=m.chat.id,say=t=>tg(env,'sendMessage',{chat_id:chat,text:t});
  if(String(chat)!==String(env.ALLOWED_CHAT_ID))return say(`Chat ID kamu: ${chat}\nIsi secret ALLOWED_CHAT_ID dengan angka ini.`);
  const x=(m.text||'').trim().match(/^(masuk|keluar|in|out|\+|-)\s+(\S+)\s*(.*)$/i);
  if(!x)return say('Contoh:\nkeluar 25rb makan siang\nmasuk 5jt gaji\nkeluar 30000 bensin @dana');
  const type=/^(masuk|in|\+)$/i.test(x[1])?'Pemasukan':'Pengeluaran',amount=parseAmount(x[2]);
  if(!amount)return say('Nominal tidak terbaca. Contoh: 25000, 25.000, 25rb, 1,5jt');
  const cfg=await kget(env,'config',{});let desc=x[3],accountId=cfg.defaultAccount;
  const a=desc.match(/@(\S+)/);
  if(a){const f=(cfg.accounts||[]).find(z=>z.name.toLowerCase().replace(/\s/g,'').includes(a[1].toLowerCase()));if(f)accountId=f.id;desc=desc.replace(a[0],'')}
  desc=desc.trim()||type;
  const id='tg'+m.message_id+Date.now().toString(36),cats=(type==='Pemasukan'?cfg.income:cfg.expense)||DEF[type==='Pemasukan'?'income':'expense'];
  const date=new Date(m.date*1000).toLocaleDateString('en-CA',{timeZone:'Asia/Jakarta'});
  await env.DAVA.put('p:'+id,JSON.stringify({id,type,amount,description:desc,accountId,date,cats}),{expirationTtl:86400});
  const kb=[];cats.forEach((c,i)=>{if(i%2==0)kb.push([]);kb[kb.length-1].push({text:c,callback_data:`c|${id}|${i}`})});
  return tg(env,'sendMessage',{chat_id:chat,text:`${type==='Pemasukan'?'💰 Masuk':'💸 Keluar'} ${rp(amount)} — ${desc}\nPilih kategori:`,reply_markup:{inline_keyboard:kb}});
}

async function onCallback(env,q){
  const chat=q.message.chat.id;if(String(chat)!==String(env.ALLOWED_CHAT_ID))return;
  const [,id,i]=q.data.split('|'),p=await kget(env,'p:'+id,null);
  if(!p)return tg(env,'answerCallbackQuery',{callback_query_id:q.id,text:'Sudah tercatat atau kedaluwarsa'});
  const category=p.cats[i]||'Lainnya',inbox=await kget(env,'inbox',[]);
  inbox.push({id:p.id,type:p.type,date:p.date,description:p.description,category,amount:p.amount,accountId:p.accountId,toAccountId:null,notes:'via Telegram'});
  await env.DAVA.put('inbox',JSON.stringify(inbox));await env.DAVA.delete('p:'+id);
  await tg(env,'answerCallbackQuery',{callback_query_id:q.id});
  return tg(env,'editMessageText',{chat_id:chat,message_id:q.message.message_id,text:`✅ Tercatat\n${p.type} ${rp(p.amount)} — ${p.description}\nKategori: ${category}`});
}

export default{async fetch(req,env){
  const u=new URL(req.url);if(req.method==='OPTIONS')return new Response(null,{headers:CORS});
  if(u.pathname==='/telegram'&&req.method==='POST'){
    if(req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.TG_SECRET)return new Response('no',{status:403});
    const up=await req.json();if(up.message)await onMessage(env,up.message);else if(up.callback_query)await onCallback(env,up.callback_query);
    return new Response('ok');
  }
  if(req.headers.get('Authorization')!=='Bearer '+env.API_KEY)return J({error:'unauthorized'},401);
  if(u.pathname==='/inbox')return J({items:await kget(env,'inbox',[])});
  if(u.pathname==='/ack'){const{ids=[]}=await req.json(),inbox=await kget(env,'inbox',[]);await env.DAVA.put('inbox',JSON.stringify(inbox.filter(t=>!ids.includes(t.id))));return J({ok:1})}
  if(u.pathname==='/config'){await env.DAVA.put('config',await req.text());return J({ok:1})}
  return J({error:'not found'},404);
}};
