/* Empire Parcel Scanner - shared code for scan.html (workers and drivers) and boss.html (the boss dashboard).
   Data lives in the boss's Firebase Realtime Database, under <database>/<secret code>/eps/ :
     current                      the work day the workers' phones follow, e.g. "2026-12-21"
     users/<id>                   {n: name, r: "admin"|"worker"|"driver", h: PIN hash, on: true}
     cfg/rates                    subcon rates {b1,b2,b3,kg,up}
     cfg/orders/<template>        route order list, one place per line ("Sg Tua / Sungai Tua")
     days/<day>/sheet             {name, at, areas:[{f,name,hex}], p:{waybill:[area, receiver, phone, address, postcode, settleKg, totalKg]}}
     days/<day>/routes/<id>       {name, drv, drvName, tpl, at, stops:[{n, ph, a, w:[waybills]}]}
     days/<day>/live              {sheetAt, routesAt, sort:{waybill:{u,t}}, load:{waybill:{u,t}}, dl:{waybill:{s:"ok"|"fail", r, u, t}}}
*/
(function(){
'use strict';
const EPS=window.EPS={};
const $=EPS.$=id=>document.getElementById(id);
EPS.esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ls=EPS.ls={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};
EPS.cleanW=s=>String(s??'').replace(/\s+/g,'').toUpperCase();
EPS.keyOk=w=>!!w&&!/[.#$\[\]\/]/.test(w);
EPS.loadScript=src=>new Promise((ok,no)=>{const s=document.createElement('script');s.src=src;s.onload=ok;s.onerror=()=>no(new Error('Could not load a library. Check the internet connection.'));document.head.appendChild(s)});
EPS.b64e=o=>btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
EPS.b64d=v=>{if(/%/.test(v))v=decodeURIComponent(v);return JSON.parse(decodeURIComponent(escape(atob(v.replace(/-/g,'+').replace(/_/g,'/').replace(/[^A-Za-z0-9+/=]/g,'')))))};
EPS.rid=p=>p+Math.random().toString(36).slice(2,8)+Date.now().toString(36).slice(-3);
EPS.today=()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
EPS.dayLabel=k=>{if(!k)return'';const[y,m,d]=k.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString('en-MY',{weekday:'short',day:'numeric',month:'short'})};
EPS.time=t=>t?new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'';
EPS.lum=h=>{const[r,g,b]=[0,2,4].map(i=>parseInt(String(h||'CCCCCC').slice(i,i+2),16));return(.299*r+.587*g+.114*b)/255};
EPS.ink=h=>EPS.lum(h)>.6?'#14161a':'#ffffff';
EPS.money=v=>'RM '+(Math.round((+v||0)*100)/100).toFixed(2);
EPS.kg=v=>(Math.round((+v||0)*100)/100)+' kg';

// ---------- connection: database address + secret code ----------
// The team link (scan.html#c=...) carries them, so workers never type them.
EPS.cfg=()=>ls.get('eps-cfg',null);
EPS.setCfg=c=>ls.set('eps-cfg',c?{u:String(c.u).trim().replace(/\/+$/,''),s:String(c.s).trim()}:null);
EPS.readLink=()=>{const h=location.hash.slice(1);if(!h)return null;const P={};
  for(const part of h.split('&')){const i=part.indexOf('=');if(i>0)P[part.slice(0,i)]=part.slice(i+1)}
  if(P.c){try{const j=EPS.b64d(P.c);if(j&&j.u&&j.s){const old=EPS.cfg();EPS.setCfg(j);if(!old||old.u!==EPS.cfg().u||old.s!==EPS.cfg().s)EPS.logout()}}catch(e){}}
  try{history.replaceState(null,'',location.pathname+location.search)}catch(e){}return P};
EPS.teamLink=()=>{const c=EPS.cfg();const base=location.origin+location.pathname.replace(/[^/]*$/,'');return base+'scan.html#c='+EPS.b64e({u:c.u,s:c.s})};
function url(path){const c=EPS.cfg();if(!c)throw new Error('Not set up');return c.u+'/'+encodeURIComponent(c.s)+'/eps'+(path?'/'+path:'')+'.json'}
async function req(method,path,body){const o={method};if(body!==undefined)o.body=JSON.stringify(body);
  const r=await fetch(url(path),o);if(!r.ok)throw new Error(r.status===401||r.status===403?'The database refused. Check the secret code.':'Database error '+r.status);return r.json()}
EPS.get=p=>req('GET',p);EPS.put=(p,v)=>req('PUT',p,v);EPS.patch=(p,v)=>req('PATCH',p,v);EPS.remove=p=>req('DELETE',p);

// ---------- outbox: scans and ticks are kept on the phone until the database has them ----------
let OUT=ls.get('eps-out',[]),flushing=false;EPS.net=true;EPS.onNet=null;
EPS.queue=(path,val)=>{OUT.push({p:path,v:val});ls.set('eps-out',OUT);flush()};
EPS.pending=()=>OUT.length;
async function flush(){if(flushing||!OUT.length||!EPS.cfg())return;flushing=true;const batch=OUT.slice(0,300),body={};batch.forEach(x=>{body[x.p]=x.v});
  try{await EPS.patch('',body);OUT=OUT.slice(batch.length);ls.set('eps-out',OUT);EPS.net=true}catch(e){EPS.net=false}
  flushing=false;EPS.onNet&&EPS.onNet();if(OUT.length&&EPS.net)setTimeout(flush,50)}
EPS.flush=flush;setInterval(flush,5000);addEventListener('online',flush);

// ---------- live copy of one database node (Firebase streaming, with a slow refresh as backup) ----------
function setAt(root,path,val){const ks=String(path).split('/').filter(Boolean);if(!ks.length)return val;
  if(root==null||typeof root!=='object')root={};let o=root;
  for(let i=0;i<ks.length-1;i++){if(o[ks[i]]==null||typeof o[ks[i]]!=='object')o[ks[i]]={};o=o[ks[i]]}
  const k=ks[ks.length-1];if(val==null)delete o[k];else o[k]=val;return root}
EPS.watch=(path,cb)=>{let data=null,es=null,poll=null,closed=false,fails=0,got=false;
  const emit=()=>{if(!closed)cb(data)};
  function startPoll(){if(poll||closed)return;const tick=async()=>{try{data=await EPS.get(path);EPS.net=true;emit()}catch(e){EPS.net=false}EPS.onNet&&EPS.onNet()};tick();poll=setInterval(tick,15000)}
  function startES(){if(!window.EventSource)return startPoll();try{es=new EventSource(url(path))}catch(e){return startPoll()}
    es.addEventListener('put',e=>{try{const m=JSON.parse(e.data);data=setAt(data,m.path,m.data);got=true;fails=0;EPS.net=true;emit()}catch(x){}});
    es.addEventListener('patch',e=>{try{const m=JSON.parse(e.data);for(const k in m.data)data=setAt(data,m.path.replace(/\/$/,'')+'/'+k,m.data[k]);fails=0;emit()}catch(x){}});
    es.addEventListener('cancel',()=>{es.close();startPoll()});
    es.onerror=()=>{fails++;EPS.net=got&&fails<2;EPS.onNet&&EPS.onNet();if(fails>=3||(!got&&fails>=2)){es.close();startPoll()}}}
  startES();
  return{close(){closed=true;es&&es.close();poll&&clearInterval(poll)},data:()=>data,refresh:async()=>{try{data=await EPS.get(path);emit()}catch(e){}}}};

// ---------- login: name + 4-digit PIN ----------
EPS.hash=async(id,pin)=>{const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('eps:'+id+':'+pin));return[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('')};
EPS.me=()=>ls.get('eps-me',null);
EPS.logout=()=>ls.del('eps-me');
let tries=ls.get('eps-tries',{n:0,until:0});
EPS.lockedFor=()=>Math.max(0,Math.ceil((tries.until-Date.now())/1000));
EPS.login=async(users,id,pin)=>{if(EPS.lockedFor())return'wait';const u=users&&users[id];
  if(!u||u.on===false||!/^\d{4}$/.test(pin)||await EPS.hash(id,pin)!==u.h){tries.n++;if(tries.n>=5){tries={n:0,until:Date.now()+30000}}ls.set('eps-tries',tries);return'bad'}
  tries={n:0,until:0};ls.set('eps-tries',tries);ls.set('eps-me',{id,n:u.n,r:u.r});return'ok'};
EPS.ROLES={admin:'Boss',worker:'Worker',driver:'Driver'};

// ---------- Excel: read the area colour and parcel details of each row ----------
const THEME=['FFFFFF','000000','E7E6E6','44546A','4472C4','ED7D31','A5A5A5','FFC000','5B9BD5','70AD47'];
const INDEXED={5:'FFFF00',10:'FF0000',2:'FF0000',4:'0000FF',7:'00FFFF',3:'00FF00',13:'FFFF00',11:'00FF00',12:'0000FF',15:'00FFFF',52:'FF9900',53:'FF6600',51:'FFCC00',43:'FFFF99'};
function tintHex(hex,t){if(!t)return hex;const c=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));return c.map(v=>Math.max(0,Math.min(255,Math.round(t<0?v*(1+t):v+(255-v)*t))).toString(16).padStart(2,'0')).join('').toUpperCase()}
function fillHex(f){if(!f||f.type!=='pattern'||!f.pattern||f.pattern==='none')return null;const c=f.fgColor||f.bgColor;if(!c)return null;
  let h=null;if(c.argb)h=c.argb.slice(-6).toUpperCase();else if(c.theme!==undefined)h=tintHex(THEME[c.theme]||'CCCCCC',c.tint||0);else if(c.indexed!==undefined){if([64,9,1].includes(c.indexed))return null;h=INDEXED[c.indexed]||'CCCCCC'}
  return h==='FFFFFF'?null:h}
function family(hex){if(!hex)return'none';const[r,g,b]=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255);const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn,l=(mx+mn)/2,s=d===0?0:d/(1-Math.abs(2*l-1));
  if(s<.15)return l>.85?'none':'grey';let h=d===0?0:mx===r?60*(((g-b)/d)%6):mx===g?60*((b-r)/d+2):60*((r-g)/d+4);if(h<0)h+=360;
  if(h<15||h>=340)return'red';if(h<42)return'orange';if(h<70)return(hex==='FFFF00'||(l>.45&&s>.6&&h>=50))?'yellow':'gold';if(h<165)return'green';if(h<250)return'blue';return'purple'}
EPS.AREA_DEF={none:'Batu Caves',yellow:'Selayang',red:'Gombak',blue:'Taman Wahyu',green:'Green',orange:'Orange',gold:'Gold',grey:'Grey',purple:'Purple'};
EPS.AREA_HEX={none:'F4F5F6',yellow:'FFE500',red:'E53935',blue:'00B0F0'};
EPS.AREA_ORDER=['none','yellow','red','blue','green','orange','gold','purple','grey'];
const txt=v=>{if(v==null)return'';if(typeof v==='object'){if(v.richText)return v.richText.map(x=>x.text).join('');if(v.text!=null)return String(v.text);if(v.result!=null)return String(v.result);if(v instanceof Date)return v.toISOString()}return String(v)};
const findCol=(h,ts)=>{for(const t of ts){const i=h.findIndex(x=>t.test(x));if(i>=0)return i}return-1};
EPS.readManifest=async file=>{if(!window.ExcelJS)await EPS.loadScript('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js');
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(await file.arrayBuffer());const ws=wb.worksheets.find(w=>w.rowCount>1)||wb.worksheets[0];
  let hr=0,hdr=[];
  for(let r=1;r<=Math.min(10,ws.rowCount);r++){const v=[];ws.getRow(r).eachCell({includeEmpty:true},(c,i)=>{v[i-1]=txt(c.value).trim().toLowerCase()});if(v.some(x=>/waybill|airway|tracking|awb/.test(x||''))){hr=r;hdr=[...v].map(x=>x||'');break}}
  if(!hr)throw new Error('No "Waybill No." column in the first 10 rows of '+file.name+'.');
  const cW=findCol(hdr,[/^waybill no/,/waybill/,/tracking/,/awb/]),cN=findCol(hdr,[/^receiver$/,/receiver name/,/recipient name/,/^receiver/,/consignee/]),
    cP=findCol(hdr,[/recipient.*(telephone|phone)/,/telephone/,/phone/,/mobile/,/contact/]),cA=findCol(hdr,[/recipient address/,/receiver address/,/address/]),
    cPC=findCol(hdr,[/postcode/,/post code/,/zip/]),cSW=findCol(hdr,[/settlement weight/]),cTW=findCol(hdr,[/total weight/,/^weight/,/weight/]);
  const g=(row,c)=>c<0?'':txt(row.getCell(c+1).value).replace(/\s+/g,' ').replace(/，/g,', ').trim();
  const out=[];for(let r=hr+1;r<=ws.rowCount;r++){const row=ws.getRow(r);const w=EPS.cleanW(g(row,cW));if(!w||!EPS.keyOk(w))continue;
    let hex=fillHex(row.getCell(cW+1).fill);if(!hex)for(let c=1;c<=hdr.length;c++){const h=fillHex(row.getCell(c).fill);if(h){hex=h;break}}
    let ph=g(row,cP).replace(/\D/g,'');if(ph&&!/^(0|60)/.test(ph))ph='0'+ph;
    const sw=parseFloat(g(row,cSW)),tw=parseFloat(g(row,cTW));
    out.push({w,hex,f:family(hex),n:g(row,cN).slice(0,60),ph,a:g(row,cA).slice(0,200),pc:g(row,cPC).slice(0,10),sw:isNaN(sw)?(isNaN(tw)?0:tw):sw,tw:isNaN(tw)?(isNaN(sw)?0:sw):tw})}
  return out};

// ---------- route arranger: area order list -> same street together -> house number ----------
EPS.TPL={
  bcg:{name:'Batu Caves + Gombak',lines:['Sungai Tua / Sg Tua / Sg. Tua','Sungai Kertas / Sg Kertas / Sg. Kertas','Nakhoda','Laksamana','Raintree','Bayu Residensi / Bayu','Pinggiran','Gombak','Bolton','Sri Gombak / Seri Gombak','Bukit Permata','Villa Kristal','Koperasi Polis','Samudera','Dolomite','Sri Batu Caves / SBC / Seri Batu Caves']},
  sel:{name:'Selayang',lines:['Selayang Heights','Selayang Mutiara','Bandar Baru Selayang / BBS / Selayang Baru','Selayang Jaya','Prima Selayang','Desa Bakti','Selayang Utama / Industri Selayang','Bukit Idaman','Bidara']},
  tw:{name:'Taman Wahyu',lines:['Lakeville','Seri Wahyu / Sri Wahyu / Taman Wahyu','Aradia','Baron','Jalan Sibu','Villa Mas','Kipark / Residensi Kipark / Taman Residensi','99 Residence','Lakepark','Sri Utara / Bandar Utara','Wilayah Selayang']},
  gom:{name:'Gombak',lines:['Bayu Residensi / Bayu','Pinggiran','Gombak','Bolton','Sri Gombak / Seri Gombak','Bukit Permata','Villa Kristal','Koperasi Polis','Samudera']},
  gen:{name:'Other (street order only)',lines:[]}};
EPS.pickTpl=fams=>{const s=new Set(fams);if(!s.size)return'gen';
  if([...s].every(f=>f==='none'||f==='red'))return s.has('none')?'bcg':'gom';
  if(s.size===1&&s.has('yellow'))return'sel';if(s.size===1&&s.has('blue'))return'tw';return'gen'};
const normA=a=>String(a||'').toLowerCase().replace(/[^a-z0-9]/g,'');
EPS.groupStops=parcels=>{const m=new Map();
  for(const p of parcels){const k=normA(p.a)||('w'+p.w);if(!m.has(k))m.set(k,{n:p.n,ph:p.ph,a:p.a,w:[]});const s=m.get(k);s.w.push(p.w);if(!s.ph&&p.ph)s.ph=p.ph}
  return[...m.values()]};
// Which line of the order list an address belongs to. Addresses go from the building to the taman to the town,
// so the place named first in the address wins ("Lakeville Residence, Jalan Sibu, Taman Wahyu" -> Lakeville);
// at the same spot the longer name wins ("Taman Sri Gombak" -> Sri Gombak, not Gombak).
EPS.lineOf=(a,lines)=>{const t=' '+String(a||'').toLowerCase().replace(/[^a-z0-9]+/g,' ')+' ';let best=-1,pos=1e9,len=0;
  lines.forEach((l,i)=>String(l).split('/').map(x=>x.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()).filter(Boolean).forEach(k=>{const at=t.indexOf(' '+k+' ');
    if(at>=0&&(at<pos||(at===pos&&k.length>len))){best=i;pos=at;len=k.length}}));return best};
function streetOf(a){const t=String(a||'').toLowerCase().replace(/\bjln\b\.?/g,'jalan').replace(/\blrg\b\.?/g,'lorong');const m=t.match(/\b(jalan|lorong|persiaran|lebuh)\b[^,]*/);return m?m[0].replace(/\s+/g,' ').trim():''}
function houseOf(a){const m=String(a||'').match(/^\s*(?:no\.?\s*:?\s*)?(?:lot\s*)?([a-z]{0,2}-?\d+)/i);if(!m)return 1e9;const d=m[1].match(/\d+/);return d?+d[0]:1e9}
EPS.arrange=(stops,lines)=>{const L=lines||[];
  return stops.map(s=>({...s,g:EPS.lineOf(s.a,L),st:streetOf(s.a),hn:houseOf(s.a)}))
    .sort((x,y)=>((x.g<0?1e6:x.g)-(y.g<0?1e6:y.g))||x.st.localeCompare(y.st)||(x.hn-y.hn)||String(x.a).localeCompare(String(y.a)))
    .map(s=>({n:s.n,ph:s.ph,a:s.a,w:s.w,g:s.g}))};
EPS.orderLines=(cfg,tpl)=>{const o=cfg&&cfg.orders&&cfg.orders[tpl];return o!=null?String(o).split('\n').map(x=>x.trim()).filter(Boolean):((EPS.TPL[tpl]||EPS.TPL.gen).lines)};

// ---------- subcon pay ----------
EPS.RATES={b1:2.5,b2:4.5,b3:7.5,kg:0.2,up:true};
EPS.rates=cfg=>Object.assign({},EPS.RATES,(cfg&&cfg.rates)||{});
EPS.band=kg=>kg<=5?0:kg<=15?1:kg<=30?2:3;
EPS.pay=(kg,R)=>{kg=+kg||0;if(kg<=5)return+R.b1;if(kg<=15)return+R.b2;if(kg<=30)return+R.b3;const x=kg-30;return+R.b3+(+R.kg)*(R.up?Math.ceil(x-1e-9):x)};

// ---------- WhatsApp text: driver list (8 stops a message) and loading list ----------
EPS.mapLink=a=>'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(String(a||'').replace(/\s+/g,' ').trim());
EPS.navLink=a=>'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination='+encodeURIComponent(String(a||'').replace(/\s+/g,' ').trim());
EPS.driverParts=(route,P,per=8)=>{const st=route.stops||[],parts=[],n=Math.ceil(st.length/per)||1;
  for(let i=0;i<n;i++){const ch=st.slice(i*per,i*per+per);
    parts.push(`*${route.name.toUpperCase()} – Part ${i+1} of ${n} (Stop ${i*per+1}–${i*per+ch.length})*\n\n`+ch.map((s,j)=>[`☐ *Stop ${i*per+j+1}*`,`👤 ${s.n||''}`,s.ph?`📞 ${s.ph}`:'',`📍 ${s.a||''}`,`🗺️ ${EPS.mapLink(s.a)}`,...(s.w||[]).map(w=>`📦 ${w} ⚖️ ${P[w]?(+P[w][6]||+P[w][5]||0):0} kg`)].filter(Boolean).join('\n')).join('\n- - - - - - - - - -\n'))}
  return parts};
EPS.loadingText=(route,P)=>{const st=route.stops||[];let k=0;const lines=[];
  for(let i=st.length-1;i>=0;i--){const s=st[i];for(const w of (s.w||[])){k++;lines.push(`${k}. ☐ Stop ${i+1}\n📦 ${w} ⚖️ ${P[w]?(+P[w][6]||+P[w][5]||0):0} kg\n👤 ${s.n||''}\n📍 ${s.a||''}`)}}
  return`*LOADING LIST – ${route.name}*\n(last stop goes in first)\n\n`+lines.join('\n\n')};

// ---------- copy text (with a fallback box when the phone blocks copying) ----------
EPS.copy=async(text,msgEl,done)=>{const old=msgEl&&msgEl.parentNode&&msgEl.parentNode.querySelector('textarea.copybox');if(old)old.remove();
  try{await navigator.clipboard.writeText(text);if(msgEl)msgEl.textContent=done||'Copied.';return true}
  catch(e){if(msgEl){msgEl.textContent='Copy was blocked. Select the text below and copy it.';const x=document.createElement('textarea');x.className='copybox';x.readOnly=true;x.value=text;msgEl.after(x);x.select()}return false}};
})();
