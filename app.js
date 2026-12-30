{
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ls={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};
const MODE=document.body.dataset.mode==='parent'?'parent':document.body.dataset.mode==='kids'?'kids':'';
/* 記録の場所（Apps Script の番号）は公開しない。最初に開くリンクの # の後ろで受け取り、端末に残す */
const ID_RE=/[#&]u=([A-Za-z0-9_-]{20,})/;
function setup(t){const m=ID_RE.exec(t||'');if(!m)return false;ls.set('gp_url',m[1]);if(/[#&]p=1/.test(t))ls.set('gp_own','1');return true}
setup(location.hash);
const SRV=()=>`https://script.google.com/macros/s/${ls.get('gp_url')}/exec`;
/* 親のiPhoneと決めた端末。暗証番号を入れると、いつも1日覚える */
const OWN=MODE==='parent'&&ls.get('gp_own')==='1';
const hex=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join('');
const fmt=n=>(+n||0).toLocaleString('ja-JP');
const when=t=>{const d=new Date(t);return `${d.getMonth()+1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2,'0')}`};

let S={ver:-1,kids:[],tasks:[],rewards:[],reqs:[],log:[],set:{chance:20,maxP:100,chanceT:20,maxT:15,playMax:30,playDay:0,overCut:true,alarmLock:false},hasPin:false};
let curId=ls.get('gp_kid'),ptab='give',loaded=false,scratching=false,skew=0,pin='',lastAct=Date.now(),opSeq=0,queued=0,skip='',pinOk=false,kept=false,stale=false,offl=false;

/* ---------- サーバー呼び出し ---------- */
const WAIT=25000; /* これ以上返事がなければ、届かなかったとみなす */
async function api(fn,...a){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),WAIT);let o;
  try{o=await(await fetch(SRV(),{method:'POST',body:JSON.stringify({fn,args:a}),signal:c.signal})).json()}
  catch(e){throw new Error('TIMEOUT')}finally{clearTimeout(t)}
  if(o.e!==undefined)throw new Error(o.e);
  return o.r;
}
const rid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,9);
const errText=e=>String(e&&e.message||e).replace(/^(Uncaught )?(Script)?Error:\s*/i,'');
/* 次に開いた時すぐ出せるよう、最後の記録を端末に残す。暗証番号は入っていない */
function save(){ls.set('gp_state',JSON.stringify({s:{...S,log:S.log.slice(0,80)},k:skew}))}
function apply(st,force){if(!st)return;S=st;if(st.now)skew=st.now-Date.now();loaded=true;stale=offl=false;save();render(force);tick(true)}
/* 操作は順番に1つずつ送る。返事が来ない時は同じ番号(rid)で送り直すので、二重にはならない */
let chain=Promise.resolve();
function act(fn,...a){
  queued++;
  const p=chain.then(()=>send(fn,a));
  chain=p.catch(()=>{});
  return p.finally(()=>{queued--});
}
async function send(fn,a){
  const id=rid();opSeq++;
  for(let i=0;;i++){
    try{
      const r=await api(fn,...(fn==='parentAction'?[pin,...a]:a),id);
      opSeq++;apply(r.state,true);return r.result;
    }catch(e){
      const m=errText(e);
      if(i<2&&(m==='TIMEOUT'||/network|NetworkError|接続|通信/i.test(m))){toast('つながりにくいので もう一度 送っています');await new Promise(r=>setTimeout(r,1500));continue}
      if(m==='PIN'){const d=pin[0]==='@';lockNow();toast(d?OLD:'暗証番号が違います')}
      else toast(m==='TIMEOUT'?'つながりませんでした。電波を確認してください':m||'通信に失敗しました');
      return undefined;
    }
  }
}
const P=(a,p)=>act('parentAction',a,p);
const OLD='1日たったので、暗証番号を入れてください';
function lockNow(){pinOk=kept=false;pin='';ls.set('gp_pin','');render(true)}
/* 暗証番号を確かめる。端末の番号を一緒に送ると、サーバーがその端末を1日だけ覚える。暗証番号は端末に残さない */
async function login(n,keep){
  const old=/^@([0-9a-f]{32})$/.exec(ls.get('gp_pin')||''),id=OWN||keep?(old?old[1]:hex()):'';
  if(!await api('login',n,id))return false;
  kept=!!id;pin=id?'@'+id:n;ls.set('gp_pin',id?pin:'');ls.set('gp_until',id?Date.now()+86400000:0);return true;
}

/* 送っている間は同じボタンを押せないようにする */
const flying=new Set();
const bkey=b=>b.id+'|'+JSON.stringify(b.dataset)+'|'+(b.dataset.req||b.dataset.give||b.dataset.spend?(curKid()||{}).id:'');
function mark(){document.querySelectorAll('button').forEach(b=>{const on=flying.has(bkey(b));b.classList.toggle('wait',on);if(b.dataset.req!==undefined&&on)b.textContent='おくっています…'})}

/* undoを渡すと「取り消す」も出す */
let toastE=null;
function toast(t,undo){
  if(toastE)toastE.remove();
  const e=toastE=document.createElement('div');e.className='toast';e.setAttribute('role','status');
  e.innerHTML=`<span>${esc(t)}</span>${undo?`<button data-undo="${esc(undo)}">取り消す</button>`:''}`;
  document.body.append(e);setTimeout(()=>e.remove(),undo?6000:2800);
}
const curKid=()=>S.kids.find(k=>k.id===curId)||S.kids[0];

/* ---------- ゲーム時間：表示と計算 ---------- */
const now=()=>Date.now()+skew;
const tokyo=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(now());
const hm=t=>{const d=new Date(t);return d.getHours()+':'+String(d.getMinutes()).padStart(2,'0')};
const mmss=ms=>{const t=Math.max(0,Math.ceil(ms/1000));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')};
const fun=m=>fmt(m)+(/[134680]$/.test(m)?'ぷん':'ふん');
const sign=n=>(n>0?'+':n<0?'−':'')+fmt(Math.abs(n));
const amt=x=>[x.pts||!x.min?sign(x.pts)+'pt':'',x.min?'ゲーム'+sign(x.min)+'分':''].filter(Boolean).join('・');
const dayLeft=k=>S.set.playDay?Math.max(0,S.set.playDay-(k.day&&k.day.d===tokyo()?k.day.min:0)):Infinity;
function gameCard(k){
  if(k.play)return `<div class="card game"><h2>ゲーム中（${hm(k.play.end)} まで）</h2><div class="big num" data-left="${esc(k.id)}">${mmss(k.play.end-now())}</div><div class="chips"><button id="bigBtn">タイマーを 大きくする</button></div></div>`;
  const have=k.gameMin||0,max=Math.min(have,S.set.playMax||Infinity,dayLeft(k));
  const opts=max>0?[...[10,20,30,45,60].filter(m=>m<max),max]:[];
  const msg=!have?'おてつだいなどで ためよう':max<=0?'きょうは もう おしまい。また あした！':'なんぷん あそぶ？';
  return `<div class="card game"><h2>ゲーム時間</h2><div class="big num">${fmt(have)}<small>分</small></div><p>${msg}</p>${opts.length?`<div class="chips">${opts.map(m=>`<button data-play="${m}">${fun(m)}</button>`).join('')}</div>`:''}</div>`;
}

/* ---------- ゲーム時間：アラーム ---------- */
let AC=null,warned={},lastDay='',bigOff=false,noLock=false;
const soundOn=()=>!!AC&&AC.state==='running';
function unlock(){try{AC=AC||new (window.AudioContext||window.webkitAudioContext)();if(AC.state!=='running')AC.resume().then(()=>setTimeout(()=>tick(true),350)).catch(()=>{})}catch(e){}}
document.addEventListener('pointerdown',unlock,true);document.addEventListener('click',unlock,true);
function beep(f,at,len,vol){
  if(!AC||AC.state!=='running')return;
  const o=AC.createOscillator(),g=AC.createGain(),t=AC.currentTime+at;
  o.type='square';o.frequency.value=f;g.gain.setValueAtTime(vol,t);g.gain.setValueAtTime(0,t+len);
  o.connect(g).connect(AC.destination);o.start(t);o.stop(t+len+.02);
}
/* やわらかく消える音。ベル・popup・当たりに使う */
function note(f,at,len,vol,type,to){
  if(!soundOn())return;
  const o=AC.createOscillator(),g=AC.createGain(),t=AC.currentTime+at;
  o.type=type||'triangle';o.frequency.value=f;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+.012);g.gain.exponentialRampToValueAtTime(.0001,t+len);
  o.connect(g).connect(to||AC.destination);o.start(t);o.stop(t+len+.02);
}
/* 終了のアラーム：学校のチャイム。1回7秒を、止めるまでくり返す */
let bellOut=null,bellEnd=0;
function ring(){
  if(!soundOn()||(bellOut&&AC.currentTime<bellEnd))return;
  ringOff();bellOut=AC.createGain();bellOut.gain.value=1.4;bellOut.connect(AC.destination);bellEnd=AC.currentTime+6.5;
  [[659,0],[523,.65],[587,1.3],[392,1.95],[392,3.25],[587,3.9],[659,4.55],[523,5.2]].forEach(([f,a])=>{note(f,a,1.5,.5,'sine',bellOut);note(f*2,a,1,.2,'sine',bellOut);note(f*3,a,.6,.12,'sine',bellOut)});
  try{navigator.vibrate&&navigator.vibrate([300,150,300])}catch(e){}
}
function ringOff(){if(bellOut){bellOut.disconnect();bellOut=null}}
const yatta=()=>{note(784,0,.25,.35);note(988,.12,.25,.35);note(1319,.24,.7,.4)};
const atari=top=>{
  if(!top){[523,659,784,1047].forEach((f,i)=>note(f,i*.1,.3,.35));[1047,1319,1568].forEach(f=>note(f,.42,.75,.2));return}
  [523,659,784,1047,1319,1568].forEach((f,i)=>note(f,i*.09,.3,.35));[1047,1319,1568].forEach(f=>{note(f,.6,.25,.2);note(f,.85,.25,.2);note(f,1.1,1.2,.22)});for(let i=0;i<8;i++)note(2093+i%3*330,1.2+i*.11,.25,.12);
};
let rubAt=0,rubBuf=null;
function rub(){ /* けずる音。指を動かしている間だけ */
  if(!soundOn()||AC.currentTime<rubAt)return;rubAt=AC.currentTime+.09;
  if(!rubBuf){const n=Math.floor(AC.sampleRate*.09);rubBuf=AC.createBuffer(1,n,AC.sampleRate);const d=rubBuf.getChannelData(0);for(let i=0;i<n;i++)d[i]=(Math.random()*2-1)*Math.sin(Math.PI*i/n)}
  const b=AC.createBufferSource(),f=AC.createBiquadFilter(),g=AC.createGain();b.buffer=rubBuf;f.type='bandpass';f.frequency.value=3200;f.Q.value=.8;g.gain.value=.35;b.connect(f).connect(g).connect(AC.destination);b.start();
}
const chime=()=>{beep(784,0,.18,.18);beep(1047,.25,.3,.18)};
let wl=null,wlBusy=false;
async function keepAwake(on){ /* 使える端末だけ、ゲーム中に画面が消えないようにする */
  if(!navigator.wakeLock){noLock=true;return}if(wlBusy)return;wlBusy=true;
  try{if(on&&!wl&&!document.hidden){wl=await navigator.wakeLock.request('screen');wl.addEventListener('release',()=>{wl=null});noLock=false}else if(!on&&wl){await wl.release();wl=null}}catch(e){noLock=true}
  wlBusy=false;
}
function tick(quiet){
  if(!loaded)return;
  showUpd();
  if(MODE==='kids'&&lastDay&&lastDay!==tokyo()){lastDay=tokyo();render()}
  lastDay=tokyo();
  const live=S.kids.filter(k=>k.play);
  if(MODE==='kids')showBig(live);
  document.querySelectorAll('[data-left]').forEach(e=>{
    const k=S.kids.find(x=>x.id===e.dataset.left);if(!k||!k.play)return;
    const left=k.play.end-now();e.textContent=left>0?mmss(left):'0:00';
    const c=e.closest('.game,.bp');if(c)c.classList.toggle('soon',left<300000);
  });
  document.querySelectorAll('[data-late]').forEach(e=>{const k=S.kids.find(x=>x.id===e.dataset.late),l=k&&k.play?now()-k.play.end:-1;e.hidden=l<0;if(l>=0)e.textContent=`${mmss(l)} 過ぎています`});
  if(MODE!=='kids')return;
  if(quiet!==true)keepAwake(live.length>0);
  if(stale&&!offl)return; /* 前の記録だけでアラームを鳴らさない。つながらない時は鳴らす */
  for(const k of live){
    const left=k.play.end-now();
    for(const m of [5,1])if(left>0&&left<=m*60000&&left>m*60000-5000&&k.play.end-k.play.start>m*60000){
      const id=k.id+k.play.end+'-'+m;if(!warned[id]){warned[id]=1;chime();toast(`${k.name}：あと ${fun(m)}だよ`)}
    }
  }
  const over=live.filter(k=>now()>=k.play.end);
  gate(live.length>0&&!over.length&&!soundOn());
  showAlarm(over,quiet===true);
}
/* 音が出せない状態（開き直した後など）を大きく知らせる */
function gate(on){
  let g=$('#gate');
  if(!on){if(g)g.remove();return}
  if(g)return;
  g=document.createElement('button');g.id='gate';g.className='gate';
  g.innerHTML='<b>がめんを タップしてね</b><span>タップすると アラームの 音が でるようになるよ</span>';document.body.append(g);
}
/* ゲーム中は、遊んでいる全員の残り時間を画面いっぱいに出す */
function showBig(live){
  let b=$('#big');
  if(!live.length)bigOff=false;
  if(!live.length||bigOff||scratching){if(b)b.remove();return}
  const key=JSON.stringify(live.map(k=>[k.id,k.name,k.play.end,k.play.ask]))+noLock;
  if(b&&b.dataset.key===key)return;
  if(b)b.remove();
  b=document.createElement('div');b.id='big';b.className='bigt n'+Math.min(live.length,3);b.dataset.key=key;
  b.innerHTML=`<div class="bigs">${live.map(k=>`<div class="bp" style="--kc:${esc(k.color)}"><div class="num nm">${esc(k.name)}</div><div class="num tm" data-left="${esc(k.id)}">${mmss(k.play.end-now())}</div><div class="en">${hm(k.play.end)} まで</div>${k.play.ask?'<button disabled>パパ・ママの かくにん まち</button>':`<button data-end="${esc(k.id)}">おわりにする</button>`}</div>`).join('')}</div><div class="bigf"><span>${noLock?'がめんが きえると アラームが なりません。きえない せっていに してね':''}</span><button id="bigClose">ポイントの がめんへ</button></div>`;
  document.body.append(b);mark();
}
function showAlarm(over,quiet){
  let a=$('#alarm');
  if(!over.length){ringOff();if(a)a.remove();return}
  const key=JSON.stringify(over.map(k=>[k.id,k.play.ask]))+S.set.alarmLock+soundOn();
  if(!a||a.dataset.key!==key){
    if(a)a.remove();
    a=document.createElement('div');a.id='alarm';a.className='alarm';a.dataset.key=key;a.setAttribute('role','alertdialog');a.setAttribute('aria-label','ゲーム終了のアラーム');
    a.innerHTML=`<h2>じかんです！<br>ゲームを おわろう</h2>${soundOn()?'':'<p>おとが でていません。がめんを タップしてね</p>'}${over.map(k=>`<p>${esc(k.name)}　<span data-over="${esc(k.id)}"></span></p>${k.play.ask?`<p>パパ・ママに とめてもらってね</p>`:`<button data-stop="${esc(k.id)}">${esc(k.name)}：ゲームを やめた</button>`}`).join('')}${S.set.overCut?'<p>すぎた じかんは ためた ぶんから へるよ</p>':''}`;
    document.body.append(a);mark();
  }
  over.forEach(k=>{const e=a.querySelector(`[data-over="${CSS.escape(k.id)}"]`);if(e)e.textContent=mmss(now()-k.play.end)+' オーバー'});
  if(!quiet){ring()}
}
/* はい・いいえの確認 */
function confirmBox(title,text,yes,no){
  return new Promise(res=>{
    const m=document.createElement('div');m.className='modal';m.style.zIndex=45;m.setAttribute('role','dialog');
    m.innerHTML=`<div class="sheet"><h2>${esc(title)}</h2>${text?`<p >${esc(text)}</p>`:''}<div class="ask"><button data-no="1">${esc(no)}</button><button class="go" data-yes="1">${esc(yes)}</button></div></div>`;
    m.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;e.stopPropagation();m.remove();res(!!b.dataset.yes)});
    document.body.append(m);
  });
}
async function kidStop(id,late){
  const k=S.kids.find(x=>x.id===id);if(!k)return;
  if(!late&&!await confirmBox('Switchの でんげんを きった？',`${k.name} の ゲームを おわりにするよ`,'きった','まだ'))return;
  const r=await act('kidGameStop',id);
  if(r)toast(r.asked?'パパ・ママに おしらせしたよ':stopMsg(r));
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(AC)unlock();tick();poll();checkApp()}});
setInterval(tick,1000);
const stopMsg=r=>!r.used?`${r.name}：始めたのを取り消しました（${r.back}分もどりました）`:`${r.name}：ゲーム終了（${r.used}分${r.over?`・${r.over}分オーバー`:''}${r.cut?`・貯金から${r.cut}分引きました`:''}${r.back?`・${r.back}分もどりました`:''}）`;

/* ---------- タブ ---------- */
function renderTabs(){
  const mb=$('#modeBtn');mb.hidden=MODE!=='parent';mb.href='./';
  const tabs=$('#tabs');
  if(!MODE||!S.kids.length||(MODE==='parent'&&!pinOk)){tabs.innerHTML='';return}
  const k=curKid();
  tabs.innerHTML=S.kids.map(x=>`<button role="tab" data-kid="${esc(x.id)}" aria-selected="${x.id===k.id}">${esc(x.name)}</button>`).join('');
}

/* ---------- 子ども画面 ---------- */
const items=key=>S.tasks.filter(t=>!gone.has(t.id)&&(key==='P'?t.pts>0:!t.pts&&t.min>0)).map(t=>({id:t.id,n:t.title,v:key==='P'?t.pts:t.min})).sort((a,b)=>b.v-a.v);
const U={P:'pt',G:'分'};
let hist=false;
function renderKids(){
  const app=$('#app'),k=curKid();
  if(!k){app.innerHTML='<p class="msg">まだ子どもが登録されていません。<br>親の画面の「設定」から名前を追加してください。</p>';return}
  const wait=new Set(S.reqs.filter(r=>r.kid===k.id).map(r=>r.task)),logs=S.log.filter(l=>l.kid===k.id).slice(0,20);
  const list=key=>`<ul class="list">${items(key).map(t=>{const w=wait.has(t.id);return `<li><span class="n">${esc(t.n)}</span><b class="v num">+${fmt(t.v)}${U[key]}</b><button data-req="${esc(t.id)}" ${w?'disabled':''}>${w?'かくにん まち':'できた！'}</button></li>`}).join('')||'<li class="none">まだ ないよ</li>'}</ul>`;
  app.innerHTML=`<div class="kd"><div class="col"><div class="card pt"><h2>ポイント</h2><div class="big num">${fmt(k.points)}<small>pt</small></div></div>${gameCard(k)}
  <details id="hist" ${hist?'open':''}><summary>りれき</summary><ul class="hist in">${logs.map(l=>`<li><i>${when(l.at)}</i><span>${esc(l.title)}</span><b>${amt(l)}</b></li>`).join('')||'<li>まだ ないよ</li>'}</ul></details></div>
  <div class="col"><section><h2>ポイントが もらえる</h2>${list('P')}</section><section class="g"><h2>ゲーム時間が もらえる</h2>${list('G')}</section></div></div>`;
  news(k);
}
/* 押し間違いを防ぐため、申請を送る前に中身を見せて確かめる */
function askReq(tid){
  const k=curKid(),t=S.tasks.find(x=>x.id===tid);if(!k||!t)return false;
  return confirmBox(`${t.title} できた？`,`${k.name}：${amt({pts:t.pts,min:t.min||0})} を おねがいするよ`,'おねがいする','やめる');
}
async function requestTask(tid){
  const k=curKid();if(!k)return;
  const r=await act('kidRequest',k.id,tid);
  if(r!==undefined)toast('パパ・ママに おしらせしたよ');
}
/* 親が承認・付与した時のpopup。どこまで見たかは端末に覚え、けずっていないスクラッチがあれば何度でも出す */
let pop=null;const seen={};
function news(k){
  if(stale)return;
  if(pop||scratching||(!bigOff&&S.kids.some(x=>x.play)))return;
  const key='gp_seen_'+k.id,E=S.log.filter(l=>l.kid===k.id&&l.type==='earn'),top=E.length?E[0].at:0;
  if(seen[k.id]==null){const v=ls.get(key);seen[k.id]=v==null?top:+v;if(v==null)ls.set(key,top)}
  const N=E.filter(l=>l.at>seen[k.id]),win=(k.scratches||[]).length>0;
  if(!N.length&&!win)return;
  const sum=f=>N.reduce((a,l)=>a+(l[f]||0),0),p=sum('pts'),g=sum('min');
  pop=document.createElement('div');pop.className='modal';pop.setAttribute('role','dialog');pop.setAttribute('aria-label','やったね！');
  pop.innerHTML=`<div class="sheet"><h2>${esc(k.name)}、やったね！</h2><p>${N.length?N.slice(0,5).map(l=>esc(l.title)).join('<br>')+(N.length>5?`<br>ほか ${N.length-5}こ`:''):'スクラッチが のこっているよ'}</p>${p?`<div class="got num">+${fmt(p)}pt</div>`:''}${g?`<div class="got gm num">ゲーム +${fmt(g)}分</div>`:''}${win?'<button class="scr num">スクラッチチャンス！</button>':'<button class="go">とじる</button>'}</div>`;
  document.body.append(pop);yatta();const b=pop.querySelector('button');b.focus();
  b.onclick=()=>{seen[k.id]=Math.max(seen[k.id],top);ls.set(key,seen[k.id]);pop.remove();pop=null;if(win)openScratch(k.id);else render()};
}

/* ---------- スクラッチ ---------- */
function openScratch(id){
  const k=S.kids.find(x=>x.id===id);if(scratching)return;if(!k||!(k.scratches||[]).length)return render();
  scratching=true;const raw=String(k.scratches[0]),tm=raw[0]==='m',prize=+raw.replace('m',''),kidId=id;let done=false;
  const m=document.createElement('div');m.className='modal';
  m.innerHTML=`<div class="sheet"><h2>スクラッチチャンス</h2><div class="scard"><div class="prize num">+${fmt(prize)}${tm?"分":""}<small>${tm?'ゲーム時間 あたり！':'ポイント あたり！'}</small></div><canvas></canvas></div><p id="sTxt">ゆびで ぎんいろを けずってね</p><button class="go" id="sClose" hidden>やったね！</button></div>`;
  document.body.append(m);
  const cv=m.querySelector('canvas'),box=m.querySelector('.scard');
  const r=box.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  cv.width=r.width*dpr;cv.height=r.height*dpr;
  const c=cv.getContext('2d');c.scale(dpr,dpr);
  const g=c.createLinearGradient(0,0,r.width,r.height);g.addColorStop(0,'#c9c9cf');g.addColorStop(.5,'#eeeef2');g.addColorStop(1,'#a9a9b1');
  c.fillStyle=g;c.fillRect(0,0,r.width,r.height);
  c.fillStyle='#7d7d86';c.font='800 22px "M PLUS Rounded 1c",sans-serif';c.textAlign='center';c.fillText('ここを けずってね',r.width/2,r.height/2+8);
  c.globalCompositeOperation='destination-out';
  let down=false,n=0,last=null;
  const pt=e=>{const b=cv.getBoundingClientRect();return[e.clientX-b.left,e.clientY-b.top]};
  const scratch=([x,y])=>{c.lineWidth=46;c.lineCap='round';c.beginPath();c.moveTo(...(last||[x,y]));c.lineTo(x,y);c.stroke();last=[x,y];if(++n%8===0)check()};
  const check=()=>{if(done)return;const d=c.getImageData(0,0,cv.width,cv.height).data;let clear=0,tot=0;for(let i=3;i<d.length;i+=64){tot++;if(d[i]===0)clear++}if(clear/tot>.5)reveal()};
  cv.addEventListener('pointerdown',e=>{down=true;last=null;cv.setPointerCapture(e.pointerId);scratch(pt(e))});
  cv.addEventListener('pointermove',e=>{if(down){rub();scratch(pt(e))}});
  cv.addEventListener('pointerup',()=>{down=false;last=null;check()});
  async function reveal(){
    done=true;cv.style.opacity=0;$('#sTxt').textContent=tm?'ゲーム時間が ふえたよ！':'ポイントが ふえたよ！';atari(prize>=(tm?S.set.maxT:S.set.maxP));$('#sClose').hidden=false;
    const res=await act('kidClaimScratch',kidId);
    if(res===undefined)$('#sTxt').textContent='ほぞんに しっぱいしました。あとで もういちど ためしてね';
  }
  m.addEventListener('click',e=>{if(e.target.id==='sClose'){m.remove();scratching=false;render()}});
}

/* ---------- 親画面 ---------- */
const num=v=>Math.floor(+v)>0?Math.floor(+v):0;
const tens=v=>num(v)?Math.max(10,Math.round(num(v)/10)*10):0;
const blank=()=>({n:'',v:'',free:false}),F={P:blank(),G:blank()},opened=new Set();
let drop='';
const fresh=()=>{skip='*';render(true);skip=''};
/* 付与の入力。項目を押すと、設定で決めた項目から選べる。数字は − と ＋ で10ずつ変わる */
function giveForm(key){
  const f=F[key],g=key==='G';
  return `<div class="fm"><div class="two"><div>${f.free?`<label for="n${key}">項目</label><input type="text" id="n${key}" data-f="${key}" data-k="n" maxlength="40" placeholder="内容を書く" value="${esc(f.n)}">`:`<div class="lb">項目</div><button class="pick ${f.n?'':'ph'}" data-pick="${key}" aria-haspopup="listbox" aria-expanded="${drop===key}">${esc(f.n)||'えらぶ'}</button>`}${drop===key?`<div class="ls" role="listbox" aria-label="項目">${items(key).map(o=>`<button role="option" aria-selected="${!f.free&&f.n===o.n}" data-choose="${key}" data-id="${esc(o.id)}">${esc(o.n)}</button>`).join('')}<button role="option" aria-selected="${f.free}" data-choose="${key}">自由に書く</button></div>`:''}</div>
  <div><label for="v${key}">${g?'時間':'ポイント数'}</label><div class="u"><button data-step="-10" data-for="v${key}" aria-label="10へらす">−</button><input type="number" inputmode="numeric" min="0" step="10" id="v${key}" data-f="${key}" data-k="v" value="${esc(f.v)}"><button data-step="10" data-for="v${key}" aria-label="10ふやす">＋</button>${U[key]}</div></div></div>${f.free?`<button class="link" data-pick="${key}">一覧からえらぶ</button>`:''}
  <button class="go ${g?'navy':''}" data-give="${key}">付与</button></div>`;
}
function giveTab(){
  const asks=S.kids.filter(x=>x.play&&x.play.ask);
  return `<section><h2>申請</h2><ul class="box">${asks.map(x=>`<li><p><b>${esc(x.name)}</b>：ゲームを終わりました</p><button class="go" data-gstop="${esc(x.id)}" data-ask="1">${hm(x.play.ask)}で終了</button></li>`).join('')}${reqs().map(r=>`<li><p><b>${esc(r.k.name)}</b>：${esc(r.t.title)}<br><span class="none">${amt(r.t)}</span></p><button class="ghost" data-ng="${esc(r.id)}">却下</button><button class="go" data-ok="${esc(r.id)}">承認</button></li>`).join('')||(asks.length?'':'<li class="none">今はありません</li>')}</ul></section>
  <section><h2>付与</h2><h3 style="margin-top:0">ポイント</h3>${giveForm('P')}<h3 class="g">ゲーム</h3>${giveForm('G')}</section>`;
}
function useTab(){
  const one=(key,t)=>`<div class="fm"><label for="u${key}">つかう${t}</label><div class="u"><input type="number" inputmode="numeric" min="1" id="u${key}">${U[key]}</div><button class="go ${key==='G'?'navy':''}" data-spend="${key}">つかう</button></div>`;
  return `<section><h3 style="margin-top:0">ポイント</h3>${one('P','ポイント数')}<h3 class="g">ゲーム時間</h3>${one('G','時間')}</section>`;
}
const scrSet=(t,c,m,u,st,mx)=>`<h3 class="${u==='分'?'g':''}">${t}を付けた時</h3><div class="fld"><label for="s_${c}">出る確率</label><span class="q"><input id="s_${c}" data-set="${c}" type="number" inputmode="numeric" min="0" max="100" value="${esc(S.set[c])}">%</span></div><div class="fld"><label for="s_${m}">1回の当たりの上限</label><span class="q"><input id="s_${m}" data-set="${m}" type="number" inputmode="numeric" min="${st}" max="${mx}" step="${st}" value="${esc(S.set[m])}">${u}</span></div>`;
function setTab(){
  const row=(id,t,s,body)=>`<details data-d="${id}" ${opened.has(id)?'open':''}><summary>${t}<span>${s}</span></summary><div class="in">${body}</div></details>`;
  const list=key=>items(key).map(o=>`<button class="li" data-edit="${key}" data-id="${esc(o.id)}"><span>${esc(o.n)}</span><b class="num">${fmt(o.v)}${U[key]}</b><i>変更</i></button>`).join('')+`<button class="go" data-edit="${key}">項目を追加</button>`;
  const L=S.log.slice(0,60);
  return `<section><p class="sub" style="margin:0">あげる（項目は子どもの画面にも出ます）</p>
  ${row('P','ポイントの項目',items('P').length+'件',list('P'))}
  ${row('G','ゲームの項目',items('G').length+'件',list('G'))}
  ${row('C','スクラッチ',`${fmt(S.set.chance)}%・${fmt(S.set.chanceT)}%`,scrSet('ポイント','chance','maxP','pt',10,1000)+scrSet('ゲーム時間','chanceT','maxT','分',5,120)+'<p class="hint">当たりはポイントが10pt、時間が5分きざみで、小さいほど出やすくなります。確率を0にすると出なくなります。</p>')}
  <p class="sub">そのほか</p>
  ${row('H','履歴・取り消し','',L.map(l=>`<div class="ed"><p><b>${esc(l.name)}</b>：${esc(l.title)}<br><span class="none">${when(l.at)}　${amt(l)}</span></p><button data-undo="${esc(l.id)}">取り消す</button></div>`).join('')||'<p class="none">まだありません</p>')}
  ${row('K','子ども',S.kids.map(x=>esc(x.name)).join('・'),S.kids.map(x=>`<div class="ed"><p>${esc(x.name)}</p><button data-delkid="${esc(x.id)}">削除</button></div>`).join('')+'<form id="addKid" class="ed"><input id="akN" type="text" maxlength="20" placeholder="名前" aria-label="名前" required><button class="go">追加</button></form>')}
  ${row('T','通知',pushText(),`${pushCan()?'<button class="go" data-push="1">'+(ls.get('gp_push')?'通知を受け取り直す':'通知を受け取る')+'</button>':''}<p class="hint">${pushCan()?'子どもが申請した時に、この端末へ通知します。押すと、確認の通知が1回届きます。':pushHelp()}</p>`)}
  ${row('N','暗証番号','','<form id="setF" class="ed"><input id="stK" type="password" inputmode="numeric" autocomplete="off" placeholder="4〜12けたの数字" aria-label="新しい暗証番号" required><button class="go">変更</button></form><p class="hint">忘れた時は、スプレッドシートのメニュー「がんばりPay」→「暗証番号をリセット」で消せます。</p>')}</section>`;
}
const reqs=()=>S.reqs.map(r=>({...r,k:S.kids.find(x=>x.id===r.kid),t:S.tasks.find(x=>x.id===r.task)})).filter(r=>r.k&&r.t);
function renderParent(){
  const app=$('#app');
  if(!S.hasPin){
    app.innerHTML=`<form class="pin" id="newPinF"><h2>暗証番号を決めてください</h2><p class="hint">子どもが親の操作をできないようにします。4〜12けたの数字です。忘れた時は、スプレッドシートのメニュー「がんばりPay」から消せます。</p><input id="npIn" type="password" inputmode="numeric" autocomplete="off" aria-label="新しい暗証番号"><button class="go">決める</button></form>`;return}
  if(!pinOk){
    app.innerHTML=`<form class="pin" id="pinF"><h2>親モード</h2><input id="pinIn" type="password" inputmode="numeric" autocomplete="off" aria-label="暗証番号">${OWN?'':'<label class="ck"><input id="pinKeep" type="checkbox">この端末では1日きかない</label>'}<button class="go">ひらく</button><p class="hint">${OWN?'入れると、このiPhoneでは1日聞きません。':'チェックは親の端末だけで使ってください。チェックしない時は、10分さわらないと鍵がかかります。'}</p></form>`;return}
  const k=curKid(),n=reqs().length+S.kids.filter(x=>x.play&&x.play.ask).length;
  if(!k){ptab='set';opened.add('K')}
  app.innerHTML=`<div class="pa">${S.kids.filter(x=>x.play).map(x=>`<div class="late"><span>${esc(x.name)}：ゲーム中 あと <i data-left="${esc(x.id)}">${mmss(x.play.end-now())}</i><br><small data-late="${esc(x.id)}" hidden></small></span><button data-gstop="${esc(x.id)}">終了にする</button></div>`).join('')}${k?`<div class="bal"><div><span>ポイント</span><b class="num">${fmt(k.points)}<small>pt</small></b></div><div class="g"><span>ゲーム時間</span><b class="num">${fmt(k.gameMin)}<small>分</small></b></div></div>`:''}
  <div class="tabs" role="tablist">${[['give','あげる'],['use','つかう'],['set','設定']].map(([i,t])=>`<button role="tab" data-pt="${i}" aria-selected="${ptab===i}">${t}${i==='give'&&n?`<span class="badge">${n}</span>`:''}</button>`).join('')}</div>
  ${ptab==='give'?giveTab():ptab==='use'?useTab():setTab()}</div>`;
}
/* 項目の追加・変更 */
function editor(key,id){
  const o=items(key).find(x=>x.id===id),g=key==='G',m=g?1:10,D=$('#dlg');
  D.innerHTML=`<div class="dh"><h2>${o?'項目を変更':'項目を追加'}</h2><button data-close="1">閉じる</button></div><form class="ef" id="itemF" data-key="${key}" data-id="${o?esc(o.id):''}"><label>項目<input id="itN" type="text" maxlength="40" required value="${o?esc(o.n):''}"></label><label>${g?'時間（分）':'ポイント数（pt）'}<input id="itV" type="number" inputmode="numeric" min="${m}" step="${m}" required value="${o?o.v:''}"></label><button class="go">${o?'保存':'追加'}</button>${o?`<button type="button" class="ghost" data-delitem="${esc(o.id)}">削除</button>`:''}</form>`;
  D.showModal();
}
/* 項目は1回押すと、返事を待たずに一覧から消す。失敗したら元に戻す */
const gone=new Set();
async function delTask(id){
  $('#dlg').close();gone.add(id);fresh();
  const r=await P('del',{coll:'tasks',id});
  gone.delete(id);
  if(r===undefined)render(true);else toast('削除しました');
}

/* ---------- 描画 ---------- */
/* 文字を入力している間は描き直しを待つ。描き直す時は、入力途中の欄を元に戻す */
let pending=false;
const typing=()=>{const a=document.activeElement;return a&&a.closest('#app')&&(a.tagName==='SELECT'||a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&a.type!=='checkbox'))};
document.addEventListener('focusout',()=>setTimeout(()=>{if(pending&&!typing())render()},50));
const changed=e=>e.type==='checkbox'?e.checked!==e.defaultChecked:e.tagName==='SELECT'?![...e.options].some(o=>o.selected&&o.defaultSelected)&&e.selectedIndex>0:e.value!==e.defaultValue;
function render(force){
  if(!force&&typing()){pending=true;return}
  pending=false;
  const keep=skip==='*'?[]:[...document.querySelectorAll('#app input,#app select,#app textarea')].filter(e=>e.id&&!e.dataset.f&&!/^(pinIn|npIn|pinKeep)$/.test(e.id)&&!(e.form&&e.form.id===skip)&&changed(e)).map(e=>[e.id,e.type==='checkbox'?e.checked:e.value]);
  draw();
  keep.forEach(([id,v])=>{const e=document.getElementById(id);if(e){if(e.type==='checkbox')e.checked=v;else e.value=v}});
  mark();
}
function draw(){
  renderTabs();
  if(!MODE){
    $('#app').innerHTML='<div class="choose"><a href="kodomo.html"><b>こどもの画面</b><span>タブレット用</span></a><a href="oya.html"><b>親の画面</b><span>iPhone用</span></a></div>';return}
  if(!loaded)return;
  if(MODE==='kids'){if(!scratching)renderKids()}else renderParent();
}

document.addEventListener('click',async e=>{
  if(e.target.id==='dlg')return e.target.close();
  const b=e.target.closest('button'),d=b?b.dataset:{};lastAct=Date.now();
  if(drop&&!d.pick&&!d.choose&&!e.target.closest('.ls')){drop='';const m=$('.ls'),q=$('[data-pick][aria-expanded=true]');if(m)m.remove();if(q)q.setAttribute('aria-expanded','false')}
  if(!b)return;
  if(b.classList.contains('wait')){toast('おくっています。ちょっと まってね');return}
  if(d.req&&!await askReq(d.req))return;
  const key=bkey(b),net=!b.form&&(d.req||d.stop||d.end||d.play||d.give||d.spend||d.ok||d.ng||d.gstop||d.undo||(d.delkid&&b.classList.contains('arm')));
  if(net){flying.add(key);mark()}
  try{await onBtn(b,d)}finally{if(net){flying.delete(key);if(d.req!==undefined)render(true);mark()}}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drop){drop='';render(true)}});
async function onBtn(b,d){
  if(d.kid){curId=d.kid;ls.set('gp_kid',d.kid);F.P=blank();F.G=blank();fresh();return}
  if(d.req)return requestTask(d.req);
  if(b.id==='upd')return update();
  if(b.id==='ntf'||d.push)return pushOn();
  if(b.id==='bigBtn'){bigOff=false;tick(true);return}
  if(b.id==='bigClose'){bigOff=true;tick(true);render();return}
  if(d.stop)return kidStop(d.stop,true);
  if(d.end)return kidStop(d.end,false);
  if(d.play){const kk=curKid();if(!await confirmBox(`${kk.name} が ${fun(+d.play)} あそぶ？`,'スタートを おしたら じかんが へりはじめるよ','スタート','やめる'))return;
    bigOff=false;const r=await act('kidGameStart',kk.id,+d.play);if(r!==undefined)toast(`${kk.name}：${fun(+d.play)} スタート！`);return}
  if(d.pt){ptab=d.pt;fresh();scrollTo(0,0);return}
  if(d.close)return $('#dlg').close();
  if(d.edit)return editor(d.edit,d.id);
  if(d.delitem)return delTask(d.delitem);
  if(d.pick){F[d.pick].free=false;drop=drop===d.pick?'':d.pick;fresh();if(drop)$('.ls').scrollIntoView({block:'nearest'});return}
  if(d.choose){const o=items(d.choose).find(x=>x.id===d.id);F[d.choose]=o?{n:o.n,v:o.v,free:false}:{n:'',v:'',free:true};drop='';fresh();if(!o)$('#n'+d.choose).focus();return}
  if(d.step){const i=$('#'+d.for),s=+d.step,v=num(i.value);i.value=Math.max(0,s>0?Math.floor(v/10)*10+10:Math.ceil(v/10)*10-10)||'';F[i.dataset.f].v=i.value;return}
  const k=curKid(),luck=r=>{if(r)toast(`${r.name}に ${amt(r)}${r.lucky?'　スクラッチも出ました！':''}`,r.id)};
  if(d.give){
    const key=d.give,g=key==='G',f=F[key],v=g?num(f.v):tens(f.v),n=f.n.trim();
    if(!n)return toast('項目を入れてください');if(!v)return toast(g?'時間を入れてください':'ポイント数を入れてください');
    const r=await P('change',{kid:k.id,pts:g?0:v,min:g?v:0,title:n,chance:true});
    if(r){if(F[key]===f)F[key]=blank();fresh();luck(r)}return}
  if(d.spend){
    const g=d.spend==='G',v=num($('#u'+d.spend).value);
    if(!v)return toast('数字を入れてください');if(v>((g?k.gameMin:k.points)||0))return toast(g?'ゲーム時間が足りません':'ポイントが足りません');
    const r=await P('change',{kid:k.id,pts:g?0:-v,min:g?-v:0,title:g?'ゲーム時間をつかった':'ポイントをつかった'});
    if(r){fresh();toast(`${r.name}が ${fmt(v)}${U[d.spend]} つかいました`,r.id)}return}
  if(d.gstop){const r=await P('gameStop',{kid:d.gstop,useAsk:!!d.ask});if(r)toast(stopMsg(r));return}
  if(d.ok){luck(await P('approve',{id:d.ok}));return}
  if(d.ng){if(await P('reject',{id:d.ng})!==undefined)toast('却下しました');return}
  if(d.undo){if(await P('undo',{id:d.undo})!==undefined)toast('取り消しました');return}
  if(d.delkid){
    if(!b.classList.contains('arm')){b.classList.add('arm');b.textContent='もう一度';setTimeout(()=>{if(b.isConnected){b.classList.remove('arm');b.textContent='削除'}},3000);return}
    if(await P('del',{coll:'kids',id:d.delkid})!==undefined)toast('削除しました')}
}
document.addEventListener('change',async e=>{
  const t=e.target;
  if(t.id==='vP')F.P.v=t.value=tens(t.value)||'';
  if(t.dataset.set){if(t.value===''){t.value=S.set[t.dataset.set];return}const r=await P('settings',{[t.dataset.set]:t.value});if(r!==undefined){fresh();toast('保存しました')}}
});
document.addEventListener('toggle',e=>{const t=e.target,i=t.dataset&&t.dataset.d;if(t.id==='hist')hist=t.open;if(i)t.open?opened.add(i):opened.delete(i)},true);

document.addEventListener('submit',async e=>{
  e.preventDefault();lastAct=Date.now();
  const G=e.target,f=G.id,key='form|'+f;
  if(flying.has(key)){toast('送っています');return}
  const val={...G.dataset};G.querySelectorAll('input').forEach(x=>{val[x.id]=x.type==='checkbox'?x.checked:x.value.trim()});
  if(document.activeElement)document.activeElement.blur();
  flying.add(key);skip=f;G.querySelectorAll('button').forEach(x=>{x.disabled=true});
  try{await onForm(f,val)}finally{flying.delete(key);skip='';const g=document.getElementById(f);if(g)g.querySelectorAll('button').forEach(x=>{x.disabled=false})}
});
/* 番号を決めた・変えた後に、この端末を覚え直す。失敗しても、開いている間は新しい番号で使える */
async function relogin(n,k){if(OWN||k)try{await login(n,k)}catch(e){kept=false}else kept=false}
async function onForm(f,v){
  if(f==='urlF'){if(setup(v.urlIn.replace(/^[^#]*/,'')))location.reload();else toast('リンクが違います。全部貼りつけてください');return}
  if(f==='newPinF'){const n=v.npIn;if(!/^\d{4,12}$/.test(n)){toast('4〜12けたの数字にしてください');return}pinOk=true;const r=await P('setPin',{pin:n});if(r===undefined){pinOk=false;return}pin=n;await relogin(n,false);render(true);toast('暗証番号を決めました');return}
  if(f==='pinF'){const n=v.pinIn;let ok=false;try{ok=await login(n,v.pinKeep)}catch(e){toast(errText(e)==='TIMEOUT'?'つながりませんでした':errText(e));return}if(ok){pinOk=true;render(true)}else{toast('暗証番号が違います');const x=$('#pinIn');if(x)x.value=''}return}
  if(f==='addKid'){if(await P('addKid',{name:v.akN})!==undefined)toast('追加しました');return}
  if(f==='itemF'){
    const g=v.key==='G',o={title:v.itN,pts:g?0:num(v.itV),min:g?num(v.itV):0};
    const r=v.id?await P('edit',{...o,coll:'tasks',id:v.id}):await P('addTask',o);
    if(r!==undefined){$('#dlg').close();toast(v.id?'保存しました':'追加しました')}return}
  if(f==='setF'){const n=v.stK;if(await P('settings',{pin:n})!==undefined){const k=kept;pin=n;await relogin(n,k);toast('暗証番号を変えました')}}
}

/* ---------- 起動・同期（8秒ごとに更新を確認） ---------- */
let polling=false;
async function poll(){
  if(!loaded||document.hidden||queued||polling)return;
  polling=true;const seq=opSeq;
  try{
    const ver=await api('getVer');
    if(ver!==S.ver){const st=await api('getState');if(seq===opSeq&&!queued)apply(st)} /* 途中で操作があれば、古い内容なので捨てる */
  }catch(e){}finally{polling=false}
}
/* 新しい版は裏で受け取っておき、押した時に切りかえる。子どもの画面では、ゲーム中とスクラッチ中は出さない */
let newer=null,swr=null;
const swOn='serviceWorker' in navigator;
function checkApp(){if(swr&&!document.hidden)swr.update().catch(()=>{})}
function showUpd(){
  const u=$('#upd'),K=MODE==='kids';u.textContent=K?'あたらしくなったよ（おして こうしん）':'新しい版があります（押して更新）';
  u.hidden=!newer||(K&&(scratching||!!pop||S.kids.some(x=>x.play)));
  const n=$('#ntf');n.hidden=!(MODE&&pushCan()&&!ls.get('gp_push')&&(K||pinOk))||!u.hidden;
  n.textContent=K?'おしらせを うけとる（おしてね）':'通知を受け取る（押して許可）';
}
function update(){if(newer)newer.postMessage('go');else location.reload()}
async function worker(){
  if(!swOn)return;
  try{
    const had=!!navigator.serviceWorker.controller;let done=false;
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had&&!done){done=true;location.reload()}});
    navigator.serviceWorker.addEventListener('message',e=>{if(e.data==='poll')poll()});
    swr=await navigator.serviceWorker.register('sw.js',{updateViaCache:'none'});
    const see=()=>{if(swr.waiting&&navigator.serviceWorker.controller){newer=swr.waiting;tick(true)}};
    see();swr.addEventListener('updatefound',()=>{const w=swr.installing;if(w)w.addEventListener('statechange',see)});
  }catch(e){}
}

/* ---------- 通知 ---------- */
const pushCan=()=>swOn&&'PushManager' in window&&'Notification' in window&&Notification.permission!=='denied';
const pushText=()=>!pushCan()?'使えません':ls.get('gp_push')?'受け取る':'まだ';
const pushHelp=()=>'Notification' in window?'この端末で通知が止められています。端末の設定から「がんばりPay」の通知を許可してください。':'ホーム画面に追加した「がんばりPay」のアイコンから開くと、通知を使えます。';
const un64=t=>Uint8Array.from(atob(t.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function pushSend(){
  const r=await navigator.serviceWorker.ready;let sub=await r.pushManager.getSubscription();
  if(!sub)sub=await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:un64(await api('pushKey'))});
  await api('subscribe',MODE,sub.toJSON(),pin);ls.set('gp_push',sub.endpoint);
  try{await(await caches.open('cfg')).put('mode',new Response(MODE==='kids'?'kodomo.html':'oya.html'))}catch(e){}
}
async function pushOn(){
  if(!pushCan())return toast('この端末では通知を使えません');
  if(await Notification.requestPermission()!=='granted'){tick(true);render(true);return toast(MODE==='kids'?'おしらせが とめられています。パパ・ママに きいてね':'通知が許可されませんでした')}
  toast(MODE==='kids'?'じゅんびしています…':'準備しています…');
  try{await pushSend();toast(MODE==='kids'?'おしらせが とどくように なったよ':'通知を受け取れるようになりました')}
  catch(e){const m=errText(e);if(m==='PIN')lockNow();toast(m==='PIN'?OLD:m==='TIMEOUT'?'つながりませんでした。もう一度押してください':'通知の準備に失敗しました（'+m.slice(0,60)+'）')}
  tick(true);render(true);
}
/* 端末側で通知の宛先が変わっていたら、登録し直す */
async function pushKeep(){
  if(!ls.get('gp_push')||!pushCan()||Notification.permission!=='granted'||(MODE==='parent'&&!pinOk))return;
  try{const sub=await(await navigator.serviceWorker.ready).pushManager.getSubscription();if(!sub||sub.endpoint!==ls.get('gp_push'))await pushSend()}catch(e){}
}

/* 覚えた端末は、画面を出してから裏で確かめる。操作のたびにサーバーでも必ず照合している */
function recheck(p){
  api('checkPin',p).then(ok=>{if(ok===false&&pin===p){lockNow();toast(OLD)}else pushKeep()})
    .catch(e=>{const m=errText(e);if(m!=='TIMEOUT'&&/まちがえ/.test(m)){pinOk=false;pin='';render(true);toast(m)}});
}
function setupView(){
  $('#app').innerHTML='<form class="pin" id="urlF"><h2>さいしょの設定</h2><p class="hint">パソコンのClaudeから送られた設定用のリンクを、そのまま貼りつけてください。</p><input id="urlIn" type="text" autocomplete="off" autocapitalize="off" aria-label="設定用のリンク"><button class="go">設定する</button></form>';
}
function bar(t){let e=$('#bar');if(!t){if(e)e.remove();return}if(!e){e=document.createElement('div');e.id='bar';e.className='bar';document.body.append(e)}e.textContent=t}
async function boot(){
  worker();
  if(!MODE)return render();
  if(!ID_RE.test('#u='+(ls.get('gp_url')||'')))return setupView();
  if(matchMedia('(display-mode:standalone),(display-mode:fullscreen)').matches)unlock(); /* アプリとして開いた時は、さわらなくても音を出せる端末がある */
  if(MODE==='parent'){
    const p=ls.get('gp_pin')||'';
    if(p[0]==='@'&&+ls.get('gp_until')>Date.now()){pin=p;pinOk=kept=true;recheck(p)}
  }
  try{const c=JSON.parse(ls.get('gp_state'));if(c&&c.s&&c.s.kids){S=c.s;skew=+c.k||0;loaded=stale=true;render(true);tick(true);bar('さいしんに しています…')}}catch(e){}
  for(;;){
    const seq=opSeq;
    try{const st=await api('getState');if(seq===opSeq&&!queued)apply(st);bar('');break}
    catch(e){
      const m=errText(e),t=/こわれ/.test(m)?m:'つながりません。自動でもう一度ためしています…';offl=true;
      if(loaded){if(stale)bar(t);else{bar('');break}}else $('#app').innerHTML=`<p class="msg">${esc(t)}</p>`;
      await new Promise(r=>setTimeout(r,5000));
    }
  }
  if(MODE==='kids')pushKeep();
  setInterval(poll,8000);
  setInterval(checkApp,300000);
  if(MODE==='parent')setInterval(()=>{if(pinOk&&!kept&&!queued&&Date.now()-lastAct>600000)lockNow()},15000);
}
document.addEventListener('input',e=>{lastAct=Date.now();const d=e.target.dataset;if(d.f)F[d.f][d.k]=e.target.value});
boot();
}
