(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var LS={get:function(k){try{return JSON.parse(localStorage.getItem('ecd_'+k))}catch(e){return null}},set:function(k,v){try{localStorage.setItem('ecd_'+k,JSON.stringify(v))}catch(e){}}};
var CFG=LS.get('cfg')||{};
(function(){var h=location.hash.replace(/^#/,'');if(!h)return;var p={};h.split('&').forEach(function(x){var i=x.indexOf('=');if(i>0)p[x.slice(0,i)]=decodeURIComponent(x.slice(i+1))});
  if(p.u&&p.s&&p.d){CFG={u:p.u.replace(/\/+$/,''),s:p.s,d:p.d};LS.set('cfg',CFG)}})();
var ROUTE=LS.get('route'),STAT=LS.get('stat')||{},QUEUE=LS.get('queue')||[],GPS=null,lastSend=0,lastPos=null,online=true,wake=null;
var REASONS=['No one home','Wrong address','Refused','Office closed','Cannot find address','Other'];
function ok(){return CFG&&CFG.u&&CFG.s&&CFG.d}
function fb(method,path,body){var u=CFG.u+'/'+CFG.s+'/'+path+'.json',o={method:method};if(body!==undefined)o.body=JSON.stringify(body);
  return fetch(u,o).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()})}
function nowT(){var d=new Date(),h=d.getHours(),m=d.getMinutes();return (h<10?'0':'')+h+':'+(m<10?'0':'')+m}
function nav(s){return 'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(s.a.replace(/[，,;()]+/g,' ').replace(/\s+/g,' ').trim()+(/selangor|kuala lumpur|batu caves|gombak|selayang/i.test(s.a)?'':' Batu Caves'))}
function navLL(s){return 'https://www.google.com/maps/dir/?api=1&destination='+s.lat+','+s.lon+'&travelmode=driving'}
function setNet(t){var n=$('net');n.hidden=!t;n.textContent=t||''}

function render(){
  var sc=window.scrollY;
  if(!ok()){$('who').textContent='Empire Driver';$('sub').textContent='';$('list').innerHTML='<div class="empty">Open the link your boss sent you to load your route.</div>';$('next').innerHTML='';return}
  if(!ROUTE||!ROUTE.stops||!ROUTE.stops.length){$('who').textContent=(ROUTE&&ROUTE.name)||CFG.d;$('sub').textContent='Waiting for your route...';$('list').innerHTML='<div class="empty">No route yet. It appears here when your boss sends it.</div>';$('next').innerHTML='';$('bar').style.width='0';return}
  var st=ROUTE.stops,done=0,fail=0,next=-1;
  st.forEach(function(s,i){var x=STAT[s.id];if(x&&x.st==='ok')done++;else if(x&&x.st==='fail')fail++;else if(next<0)next=i});
  $('who').textContent=ROUTE.name||CFG.d;
  $('sub').textContent=done+' delivered · '+fail+' failed · '+(st.length-done-fail)+' left'+(ROUTE.km?' · about '+ROUTE.km+' km':'');
  $('bar').style.width=Math.round((done+fail)/st.length*100)+'%';
  $('next').innerHTML=next>=0?'<a class="btn primary nextbtn" target="_blank" rel="noopener" href="'+esc(nav(st[next]))+'">Navigate to stop '+(next+1)+'</a>':'<div class="empty">All stops are done. Well done!</div>';
  var h='';
  st.forEach(function(s,i){var x=STAT[s.id]||{},a=String(s.a),c=a.search(/[,，]/),b=c<0?a:a.slice(0,c),r=c<0?'':a.slice(c+1);
    h+='<div class="stop'+(x.st==='ok'?' ok':x.st==='fail'?' fail':'')+(i===next?' nxt':'')+'"><span class="num">'+(i+1)+'</span><span class="eta">'+esc(s.eta||'')+'</span>'+
      '<div class="nm">'+esc(s.n||b)+'</div><div class="ad">'+esc(a)+'</div>'+(s.biz?'<span class="tag">Office hours</span>':'')+
      '<div class="pl">'+(s.ps||[]).map(function(p){return '📦 '+esc(p.w)+' · '+esc(p.kg)+' kg'}).join('<br>')+'</div>'+
      (x.st?'<div class="st">'+(x.st==='ok'?'✅ Delivered':'❌ Failed: '+esc(x.reason||''))+(x.at?' · '+esc(x.at):'')+'</div>':'')+
      '<div class="act">'+(s.ph||[]).map(function(p){return '<a class="btn" href="tel:'+esc(p)+'">📞 '+esc(p)+'</a>'}).join('')+'<a class="btn" target="_blank" rel="noopener" href="'+esc(nav(s))+'">🗺️ Navigate</a></div>'+
      '<div class="act"><button type="button" class="good" data-ok="'+esc(s.id)+'">✅ Delivered</button><select data-fr="'+esc(s.id)+'"><option value="">❌ Failed...</option>'+REASONS.map(function(r){return '<option>'+esc(r)+'</option>'}).join('')+'</select>'+(x.st?'<button type="button" data-un="'+esc(s.id)+'">Undo</button>':'')+'</div>'+
      '<input class="note" data-note="'+esc(s.id)+'" placeholder="Note (optional)" value="'+esc(x.note||'')+'"></div>'});
  $('list').innerHTML=h;window.scrollTo(0,sc);
  document.querySelectorAll('[data-ok]').forEach(function(b){b.onclick=function(){setSt(b.dataset.ok,{st:'ok',at:nowT()})}});
  document.querySelectorAll('[data-fr]').forEach(function(s){s.onchange=function(){if(s.value)setSt(s.dataset.fr,{st:'fail',reason:s.value,at:nowT()})}});
  document.querySelectorAll('[data-un]').forEach(function(b){b.onclick=function(){setSt(b.dataset.un,{})}});
  document.querySelectorAll('[data-note]').forEach(function(i){i.onchange=function(){var o=STAT[i.dataset.note]||{};o=JSON.parse(JSON.stringify(o));o.note=i.value.trim();setSt(i.dataset.note,o)}});
}
function setSt(id,val){
  var o=Object.assign({},val);if(!o.st&&!o.note){delete STAT[id];o=null}else STAT[id]=o;
  LS.set('stat',STAT);QUEUE=QUEUE.filter(function(q){return q.id!==id});QUEUE.push({id:id,v:o});LS.set('queue',QUEUE);render();flush();
}
function flush(){
  if(!ok()||!QUEUE.length)return Promise.resolve();
  var q=QUEUE.slice();
  return Promise.all(q.map(function(it){return fb('PUT','status/'+CFG.d+'/'+it.id,it.v)})).then(function(){QUEUE=QUEUE.filter(function(x){return q.indexOf(x)<0});LS.set('queue',QUEUE);setNet(QUEUE.length?'Some updates are waiting to send.':null)},function(){setNet('No connection. Your updates are saved and will send when the signal is back.')});
}
function pull(){
  if(!ok())return;
  fb('GET','routes/'+CFG.d).then(function(r){online=true;
    if(r&&(!ROUTE||r.v!==ROUTE.v)){ROUTE=r;LS.set('route',ROUTE);render()}
    else if(!r&&ROUTE){ROUTE=null;LS.set('route',null);render()}
    if(!QUEUE.length)setNet(null);
  },function(){online=false;setNet('No connection. Showing your saved route.')});
  fb('GET','status/'+CFG.d).then(function(s){if(QUEUE.length)return;var cur=JSON.stringify(STAT||{}),nw=JSON.stringify(s||{});if(cur!==nw){STAT=s||{};LS.set('stat',STAT);render()}},function(){});
}
function sendPos(p,force){
  if(!ok())return;var t=Date.now();if(!force&&t-lastSend<10000)return;lastSend=t;
  var o={lat:+p.coords.latitude.toFixed(6),lon:+p.coords.longitude.toFixed(6),spd:Math.round((p.coords.speed||0)*3.6),acc:Math.round(p.coords.accuracy||0),t:t,n:(ROUTE&&ROUTE.name)||CFG.d};
  var go=function(bat){if(bat!=null)o.bat=bat;fb('PUT','pos/'+CFG.d,o).then(function(){setNet(QUEUE.length?'Some updates are waiting to send.':null)},function(){})};
  if(navigator.getBattery){navigator.getBattery().then(function(b){go(Math.round(b.level*100))},function(){go(null)})}else go(null);
}
function startGps(){
  if(!navigator.geolocation){$('sub').textContent='This phone cannot share GPS.';return}
  GPS=navigator.geolocation.watchPosition(function(p){lastPos=p;sendPos(p,false);$('gps').textContent='Trip on · GPS shared'},function(e){$('gps').className='primary';$('gps').textContent='Start trip';GPS=null;setNet(e.code===1?'Location is blocked. Allow location for this page in the browser settings.':'Cannot get GPS. Check that location is on.')},{enableHighAccuracy:true,maximumAge:5000,timeout:30000});
  $('gps').className='on';$('gps').textContent='Starting GPS...';
  try{if(navigator.wakeLock)navigator.wakeLock.request('screen').then(function(w){wake=w},function(){})}catch(e){}
  LS.set('trip',true);
}
function stopGps(){if(GPS!=null)navigator.geolocation.clearWatch(GPS);GPS=null;try{if(wake)wake.release()}catch(e){}wake=null;$('gps').className='primary';$('gps').textContent='Start trip';LS.set('trip',false);if(ok())fb('DELETE','pos/'+CFG.d).catch(function(){})}
$('gps').onclick=function(){if(GPS==null)startGps();else stopGps()};
document.addEventListener('visibilitychange',function(){if(!document.hidden&&GPS!=null){try{if(navigator.wakeLock)navigator.wakeLock.request('screen').then(function(w){wake=w},function(){})}catch(e){}}});
$('rep').onclick=function(){
  if(!ROUTE)return;var st=ROUTE.stops,ok_=[],fl=[],lf=[],SEP='\n\n-------------\n\n';
  st.forEach(function(s,i){var x=STAT[s.id]||{},h='Stop '+(i+1)+' - '+(s.n||'')+((s.ph||[]).length?' - '+s.ph.join(' / '):''),w=(s.ps||[]).map(function(p){return p.w}).join(', ');
    if(x.st==='ok')ok_.push(h+'\n📦 '+w+(x.at?'  ('+x.at+')':'')+(x.note?'\n📝 '+x.note:''));else if(x.st==='fail')fl.push(h+'\n📍 '+s.a+'\n📦 '+w+'\n❌ '+(x.reason||'')+(x.note?' - '+x.note:''));else lf.push(h+'\n📍 '+s.a+'\n📦 '+w)});
  var t='DELIVERY REPORT - '+(ROUTE.name||CFG.d)+'\n'+new Date().toLocaleDateString('en-GB')+'\n✅ Delivered '+ok_.length+' of '+st.length+(fl.length?'\n❌ Failed '+fl.length:'')+(lf.length?'\n⏳ Not done '+lf.length:'');
  if(fl.length)t+='\n\nFAILED'+SEP+fl.join(SEP);if(lf.length)t+='\n\nNOT DONE'+SEP+lf.join(SEP);if(ok_.length)t+='\n\nDELIVERED'+SEP+ok_.join(SEP);
  var b=$('rep');try{navigator.clipboard.writeText(t).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy report'},1800)},function(){b.textContent='Copy blocked'})}catch(e){b.textContent='Copy blocked'}
};
render();pull();setInterval(function(){pull();flush()},15000);
if(LS.get('trip')&&ok())$('gps').textContent='Resume trip';
window.__D={pull:pull,startGps:startGps};
})();
