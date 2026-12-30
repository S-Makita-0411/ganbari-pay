/* 画面の部品を端末に置き、通信を待たずに開く。V は release.py が中身から決める */
const V='c331bfdbdf',NAME='gp-'+V;
const FILES=['index.html','kodomo.html','oya.html','app.js','app.css','kodomo.webmanifest','oya.webmanifest','icon-180.png','icon-192.png','icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(NAME).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'}))))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(a=>Promise.all(a.filter(k=>k.startsWith('gp-')&&k!==NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data==='go')self.skipWaiting()});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const f=u.pathname.endsWith('/')?new URL('index.html',u).href:u.origin+u.pathname;
  e.respondWith(caches.open(NAME).then(c=>c.match(f)).then(r=>r||fetch(e.request)));
});
self.addEventListener('push',e=>{
  let m={};try{m=e.data.json()}catch(x){}
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.t||'がんばりPay',{body:m.b||'お知らせがあります',icon:'icon-192.png'}),
    self.clients.matchAll({type:'window'}).then(a=>a.forEach(c=>c.postMessage('poll')))
  ]));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(a=>a.length?a[0].focus():page().then(p=>self.clients.openWindow(p))));
});
/* この端末で使っている画面。通知を登録した時に画面側が残す */
const page=()=>caches.open('cfg').then(c=>c.match('mode')).then(r=>r?r.text():'index.html');
