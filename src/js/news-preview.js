(() => {
'use strict';
const K='tachika:news-preview:v2',q=(p,s)=>p.querySelector(s),c=q(document,'.oracle-scroll');
if(!c)return;
const dt=q(c,'[data-news-date]'),bd=q(c,'[data-news-preview]'),ld=q(c,'[data-news-lead]'),ls=q(c,'[data-news-headlines]');
if(!bd||!ld||!ls)return;
const m=q(document,'meta[name="site-base"]')?.content||'';
const href=`${m?`/${m.replace(/^\/+|\/+$/g,'')}/`.replace('//','/'):'./'}p/daily-news/`;
const fmt=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const ok=v=>typeof v==='string'&&!!v.trim(),bl=s=>new TextEncoder().encode(s).length,ce=t=>document.createElement(t);
const mk=(t,k,x)=>Object.assign(ce(t),{className:k?'oracle-scroll__'+k:'',...(x!==undefined&&{textContent:x})});
const norm=d=>{
if(!d||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Number.isFinite(Date.parse(d.updated))||!Array.isArray(d.items))return null;
const it=d.items.slice(0,4).map(x=>x&&ok(x.region)&&ok(x.title)&&ok(x.source)?{region:x.region.trim(),title:x.title.trim(),source:x.source.trim()}:null);
return it.length&&it.every(Boolean)?{date:d.date,updated:d.updated,items:it}:null;
};
let shown=0;
const draw=d=>{
const ms=Date.parse(d.updated);
if(shown&&ms<=shown)return false;
if(dt){dt.textContent=`${d.date} · ${fmt.format(ms)} 更新`;dt.setAttribute('datetime',d.updated);}
const [lead,...rest]=d.items,meta=mk('div','lead-meta');
meta.append(mk('span','tag',lead.region),mk('span','source',lead.source));
ld.replaceChildren(meta,mk('strong','lead-title',lead.title));
if(ld.tagName==='A')ld.href=href;
ls.replaceChildren(...rest.map(x=>{const li=ce('li'),a=ce('a');a.href=href;a.append(mk('span','tag',x.region),mk('span','headline',x.title),mk('span','source',x.source));li.append(a);return li;}));
bd.hidden=false;c.classList.add('has-preview');shown=ms;return true;
};
try{const s=localStorage.getItem(K);if(s&&bl(s)<=4096){const p=norm(JSON.parse(s));if(p)draw(p);}}catch{}
const load=async()=>{
const n=navigator.connection;
if((n&&(n.saveData||/2g/.test(n.effectiveType||'')))||(shown&&Date.now()-shown<9e5))return;
const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),6e3);
try{const r=await fetch(href+'preview.json',{cache:'no-cache',credentials:'omit',signal:ac.signal});const d=r.ok?norm(await r.json()):null;if(d&&draw(d))try{const s=JSON.stringify(d);if(bl(s)<=4096)localStorage.setItem(K,s);}catch{}}catch{}finally{clearTimeout(tm);}
};
const go=()=>window.requestIdleCallback?requestIdleCallback(load,{timeout:1200}):setTimeout(load,300);
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',go,{once:true}):go();
})();
