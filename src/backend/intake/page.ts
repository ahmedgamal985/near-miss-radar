import { CATEGORY_LABEL } from '../../core/recommend';
import type { HazardCategory, Site } from '../../core/types';
import { i18nScript, langMenu } from './i18n';

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
const LINE_SEPARATORS = new RegExp('[\u2028\u2029]', 'g');
/** JSON safe to embed inside a <script> tag. */
export function scriptJson(v: unknown): string {
  // Emit the six characters \u003c (not "<") so "</script>" cannot close the tag.
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(LINE_SEPARATORS, '');
}

export const SECURITY_HEADERS: Record<string, string[]> = {
  'Content-Type': ['text/html; charset=utf-8'],
  'Content-Security-Policy': [
    "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  ],
  'Referrer-Policy': ['no-referrer'],
  'X-Content-Type-Options': ['nosniff'],
  'Cache-Control': ['no-store'],
};

/** Inline SVG icons (Tabler outline, MIT). No external requests from the page. */
const ICON: Record<HazardCategory | 'camera' | 'pin' | 'check' | 'shield' | 'cloud', string> = {
  cloud: '<path d="M7 18a4.6 4.4 0 0 1 0-9 5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7z"/><path d="M12 12v4m0 3h.01"/>',
  fall: '<path d="M12 4v10m-4-4 4 4 4-4M5 20h14"/>',
  struck_by: '<path d="M12 3v6m-3-3h6M5 21l4-8h6l4 8z"/>',
  electrical: '<path d="M13 3 5 14h6l-1 7 8-11h-6z"/>',
  caught_in: '<circle cx="8" cy="12" r="4"/><circle cx="16" cy="12" r="4"/>',
  slip_trip: '<path d="M4 18h16M7 14c2-3 4-3 6 0s4 3 6 0"/>',
  collapse: '<path d="M4 20h16M6 20V9l6-5 6 5v11M10 20v-5h4v5"/>',
  fire_explosion: '<path d="M12 21c4 0 6-3 6-6 0-4-3-6-4-10-2 2-3 4-3 6-1-1-2-2-2-4-2 2-3 5-3 8 0 3 2 6 6 6z"/>',
  chemical: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>',
  vehicle: '<path d="M3 17h2m14 0h2M5 17v-5l2-5h10l2 5v5zM5 12h14"/><circle cx="8" cy="17" r="2"/><circle cx="16" cy="17" r="2"/>',
  other: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/>',
  camera: '<path d="M5 7h3l2-3h4l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><circle cx="12" cy="13" r="3"/>',
  pin: '<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
};
const svg = (name: keyof typeof ICON, size = 28) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

const BASE_CSS = `
:root{--bg:#f7f8f9;--card:#fff;--text:#172b4d;--muted:#5e6c84;--line:#dfe1e6;--accent:#0c66e4;--accent-ink:#fff;--ok:#216e4e;--ok-bg:#dcfff1;--warn-bg:#fff7d6;--danger:#ae2e24;--danger-bg:#ffeceb}
@media (prefers-color-scheme:dark){:root{--bg:#1d2125;--card:#22272b;--text:#dee4ea;--muted:#9fadbc;--line:#384047;--accent:#579dff;--accent-ink:#1d2125;--ok:#7ee2b8;--ok-bg:#1c3329;--warn-bg:#332e1b;--danger:#fd9891;--danger-bg:#42221f}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans","Noto Sans Arabic","Noto Sans Devanagari",sans-serif}
main{max-width:480px;margin:0 auto;padding:16px 16px 40px}
header{display:flex;align-items:center;gap:10px;margin:4px 0 18px}
header .logo{width:36px;height:36px;border-radius:10px;background:var(--accent);color:var(--accent-ink);display:grid;place-items:center}
header b{display:block;font-size:17px}header span{color:var(--muted);font-size:13px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:22px 0 8px;color:var(--muted);font-weight:600}
.grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
.chip{display:flex;align-items:center;gap:10px;min-height:56px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--text);font:inherit;font-size:15px;text-align:start;cursor:pointer}
.chip[aria-pressed=true]{border:2px solid var(--accent);padding:9px 11px;background:color-mix(in srgb,var(--accent) 10%,var(--card))}
.chip:focus-visible,button:focus-visible,select:focus-visible,textarea:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
select,textarea,input[type=text]{width:100%;font:inherit;color:var(--text);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
textarea{min-height:96px;resize:vertical}
.photo{display:flex;align-items:center;justify-content:center;gap:10px;min-height:64px;border:1.5px dashed var(--line);border-radius:12px;background:var(--card);color:var(--muted);cursor:pointer}
.photo img{max-height:140px;max-width:100%;border-radius:8px}
.toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card);margin-top:8px}
.toggle input{width:44px;height:26px;accent-color:var(--accent)}.toggle label{flex:1;min-height:44px;display:flex;align-items:center;cursor:pointer}
::placeholder{color:var(--muted);opacity:1}
.send{display:block;width:100%;margin-top:22px;min-height:56px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-ink);font:inherit;font-size:17px;font-weight:600;cursor:pointer}
.send[disabled]{opacity:.6}
.send.secondary{background:transparent;color:var(--accent);border:1px solid var(--line);margin-top:12px}
.note{background:var(--ok-bg);color:var(--text);border-radius:12px;padding:12px;margin:0 0 16px}.note a{color:var(--accent)}
.error{color:var(--danger);background:var(--danger-bg);border-radius:10px;padding:10px 12px;margin-top:12px;display:none}
.muted{color:var(--muted);font-size:14px}.hidden{display:none}.vh{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}.photo:focus-within{outline:3px solid var(--accent);outline-offset:2px}
.code{font:600 34px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:6px;text-align:center;padding:16px;border-radius:12px;background:var(--card);border:1px solid var(--line);margin:12px 0}
.center{text-align:center}.badge{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;margin:12px auto}
.steps{list-style:none;padding:0;margin:16px 0}.steps li{display:flex;gap:10px;align-items:center;padding:8px 0;color:var(--muted)}
.steps li.done{color:var(--text)}.steps .dot{width:22px;height:22px;border-radius:50%;border:2px solid var(--line);display:grid;place-items:center}
.steps li.done .dot{border-color:var(--ok);background:var(--ok);color:var(--card)}
header .spacer{flex:1}.lang{font:inherit;font-size:14px;color:var(--text);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:6px 8px;max-width:120px;min-height:44px}
`;

function shell(title: string, body: string, i18n = false): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><title>${esc(title)}</title><style>${BASE_CSS}</style>${i18n ? i18nScript(scriptJson) : ''}</head><body><main>${body}</main></body></html>`;
}

function headerHtml(siteName: string, withLang = true): string {
  return `<header><div class="logo">${svg('shield', 22)}</div><div><b>Near-Miss Radar</b><span>${esc(siteName)}</span></div>${withLang ? `<span class="spacer"></span>${langMenu()}` : ''}</header>`;
}

export function reportPage(site: Site, zoneId: string | null): string {
  const zone = zoneId ? site.zones.find((z) => z.id === zoneId) ?? null : null;
  const categories = (Object.keys(CATEGORY_LABEL) as HazardCategory[])
    .map((c) => `<button type="button" class="chip" data-hazard="${c}" aria-pressed="false">${svg(c)}<span data-i18n="cat_${c}">${esc(CATEGORY_LABEL[c])}</span></button>`)
    .join('');
  const options = [
    `<option value="" data-i18n="whereUnsure">Not sure / somewhere else</option>`,
    ...site.zones.map((z) => `<option value="${esc(z.id)}"${z.id === zone?.id ? ' selected' : ''}>${esc(z.name)}</option>`),
  ].join('');

  const body = `${headerHtml(site.name)}
<div id="sent-later" class="note hidden" role="status"><span data-i18n="sentLater">Your saved report was sent. Your code:</span> <b id="sent-later-code" dir="ltr"></b> <a id="sent-later-link" href="#" data-i18n="checkStatus">Check status</a></div>
<section id="form-view">
<h1 data-i18n="reportTitle">Report a hazard</h1>
<p class="muted" data-i18n="reportIntro">Something that could hurt someone? Tell us in under a minute. You don't need to give your name.</p>
<h2 id="h-what" data-i18n="whatSaw">What did you see?</h2>
<div class="grid" role="group" aria-labelledby="h-what">${categories}</div>
<h2><label for="zone" data-i18n="where">Where?</label></h2>
<select id="zone">${options}</select>
<h2 data-i18n="photoOptional">Photo (optional)</h2>
<label class="photo" id="photo-label"><span id="photo-icon">${svg('camera')}</span><span id="photo-text" data-i18n="takePhoto">Take a photo</span><span id="photo-preview"></span><input id="photo" type="file" accept="image/*" capture="environment" class="vh"></label>
<h2><label for="text" data-i18n="ownWords">Tell us in your own words</label></h2>
<textarea id="text" dir="auto" maxlength="2000" placeholder="Any language is fine. Example: the scaffold at gate 4 is shaking" data-i18n-ph="ownWordsPh"></textarea>
<div class="toggle"><label for="anon" data-i18n="anon">Report without my name</label><input id="anon" type="checkbox" checked></div>
<div id="name-row" class="hidden" style="margin-top:8px"><input id="name" type="text" dir="auto" maxlength="80" autocomplete="name" placeholder="Your name (optional)" aria-label="Your name" data-i18n-ph="namePh" data-i18n-aria="namePh"></div>
<input id="website" type="text" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true">
<div class="error" id="error" role="alert"></div>
<button class="send" id="send" type="button" data-i18n="send">Send report</button>
<p class="muted center" style="margin-top:12px" data-i18n="footer">Reports go to the site safety team. Anonymous reports don't store your name, phone number or location.</p>
</section>
<section id="done-view" class="hidden center" aria-live="polite">
<div class="badge" style="background:var(--ok-bg);color:var(--ok)">${svg('check', 32)}</div>
<h1 data-i18n="thanks">Thank you</h1>
<p class="muted" data-i18n="sentText">Your report was sent to the safety team. Save this code to check what happened:</p>
<div class="code" id="code" dir="ltr"></div>
<a class="send" id="status-link" style="text-decoration:none;line-height:56px" href="#" data-i18n="checkStatus">Check status</a>
<button class="send secondary" id="another" type="button" data-i18n="another">Report something else</button>
</section>
<section id="saved-view" class="hidden center" aria-live="polite">
<div class="badge" style="background:var(--warn-bg);color:var(--text)">${svg('cloud', 32)}</div>
<h1 data-i18n="savedTitle">Saved on your phone</h1>
<p class="muted" data-i18n="savedText">No signal right now. Your report is saved on this phone and will be sent by itself when the signal comes back. Keep this page open, or open it again later.</p>
<p id="saved-state" role="status" data-i18n="savedWaiting">Waiting for signal...</p>
<button class="send" id="retry" type="button" data-i18n="retryNow">Try sending now</button>
<button class="send secondary" id="another2" type="button" data-i18n="another">Report something else</button>
</section>
<script>
(function(){
var CFG=${scriptJson({ site: site.id })};
var params=new URLSearchParams(location.search);var hazard=null;var photo=null;var compressing=false;
var $=function(id){return document.getElementById(id)};
var memDevice=null;function newId(){var a=new Uint8Array(18);crypto.getRandomValues(a);return btoa(String.fromCharCode.apply(null,a)).replace(/[+/=]/g,function(c){return c=='+'?'-':c=='/'?'_':''})}function device(){try{var d=localStorage.getItem('nmr-device');if(!d){d=newId();localStorage.setItem('nmr-device',d)}return d}catch(e){return memDevice||(memDevice=newId())}}
document.querySelectorAll('[data-hazard]').forEach(function(b){b.addEventListener('click',function(){var on=b.getAttribute('aria-pressed')!=='true';document.querySelectorAll('[data-hazard]').forEach(function(x){x.setAttribute('aria-pressed','false')});b.setAttribute('aria-pressed',on?'true':'false');hazard=on?b.dataset.hazard:null;hideError()})});
$('another').addEventListener('click',function(){location.reload()});$('another2').addEventListener('click',function(){location.reload()});
$('anon').addEventListener('change',function(){$('name-row').classList.toggle('hidden',this.checked)});
var SUB=newId();$('photo').addEventListener('change',function(){var f=this.files&&this.files[0];if(!f)return;compressing=true;$('photo-text').textContent=t('preparingPhoto');var img=new Image();var url=URL.createObjectURL(f);img.onload=function(){try{var max=1280,w=img.width,h=img.height,s=Math.min(1,max/Math.max(w,h));var c=document.createElement('canvas');c.width=Math.round(w*s);c.height=Math.round(h*s);c.getContext('2d').drawImage(img,0,0,c.width,c.height);photo=c.toDataURL('image/jpeg',0.72);var prev=$('photo-preview');prev.textContent='';var p=document.createElement('img');p.src=photo;p.alt='Selected photo';prev.appendChild(p);$('photo-icon').classList.add('hidden');$('photo-text').textContent=t('changePhoto');hideError()}catch(e){photo=null;$('photo-text').textContent=t('takePhoto');showError(t('errPhotoRead'))}finally{compressing=false;URL.revokeObjectURL(url)}};img.onerror=function(){compressing=false;photo=null;URL.revokeObjectURL(url);$('photo-text').textContent=t('takePhoto');showError(t('errPhotoRead'))};img.src=url});
function showError(m){var e=$('error');e.textContent=m;e.style.display='block'}function hideError(){$('error').style.display='none'}
$('send').addEventListener('click',function(){if(compressing){showError(t('errPhotoBusy'));return}var text=$('text').value.trim();if(!text&&!photo&&!hazard){showError(t('errEmpty'));return}
var btn=this;btn.disabled=true;btn.textContent=t('sending');
var item={u:location.pathname+location.search,b:JSON.stringify({site:CFG.site,t:params.get('t'),zone:$('zone').value||null,hazard:hazard,text:text,anonymous:$('anon').checked,name:$('anon').checked?'':$('name').value,device:device(),submission:SUB,photo:photo,website:$('website').value}),s:SUB,at:Date.now()};
post(item).then(function(res){if(res.kind==='ok'){showDone(res.code,item);return}
if(res.kind==='retry'&&res.status!==429){queue(item);showSaved();return}
var m=res.status==429?t('errTooMany'):res.j&&res.j.error===${scriptJson('Add a few words, a photo, or pick what you saw.')}?t('errEmpty'):(res.j&&res.j.error||t('errGeneric'));showError(m);btn.disabled=false;btn.textContent=t('send')})});
// Offline outbox: construction sites often have no signal. A report that can't be sent is kept
// on the phone and sent when the signal comes back. Each item carries its submission id, so the
// server turns a repeated send into the same report, never a duplicate.
function post(it){return fetch(it.u,{method:'POST',headers:{'Content-Type':'application/json'},body:it.b}).then(function(r){return r.json().then(function(j){return{r:r,j:j||{}}},function(){return{r:r,j:{}}})}).then(function(x){if(x.r.ok&&x.j.trackingCode)return{kind:'ok',code:x.j.trackingCode};if(x.r.status==429||x.r.status>=500)return{kind:'retry',status:x.r.status,j:x.j};return{kind:'drop',status:x.r.status,j:x.j}},function(){return{kind:'retry',status:0}})}
var OB='nmr-outbox',WEEK=7*864e5,box=[];try{box=JSON.parse(localStorage.getItem(OB)||'[]');if(!Array.isArray(box))box=[]}catch(e){box=[]}
box=box.filter(function(it){return it&&typeof it.u==='string'&&typeof it.b==='string'&&Date.now()-it.at<WEEK});
function save(){try{if(box.length)localStorage.setItem(OB,JSON.stringify(box));else localStorage.removeItem(OB)}catch(e){}}
function queue(it){box=box.filter(function(x){return x.s!==it.s});box.push(it);if(box.length>10)box=box.slice(-10);save()}
function statusHref(it,code){var b={};try{b=JSON.parse(it.b)}catch(e){}return '?'+new URLSearchParams({site:b.site||CFG.site,t:b.t||params.get('t')||'',status:code}).toString()}
function showDone(code,it){$('code').textContent=code;$('status-link').href=statusHref(it,code);['form-view','saved-view','sent-later'].forEach(function(id){$(id).classList.add('hidden')});$('done-view').classList.remove('hidden');window.scrollTo(0,0)}
function showSaved(){$('form-view').classList.add('hidden');$('saved-view').classList.remove('hidden');$('saved-state').textContent=t('savedWaiting');window.scrollTo(0,0)}
var flushing=false;function flush(){if(flushing||!box.length)return;flushing=true;$('saved-state').textContent=t('sending');var list=box.slice();
(function next(i){if(i>=list.length){flushing=false;save();$('saved-state').textContent=t('savedWaiting');return}var it=list[i];
post(it).then(function(res){if(res.kind==='retry'){flushing=false;save();$('saved-state').textContent=t('savedWaiting');return}
box=box.filter(function(x){return x.s!==it.s});save();
if(res.kind==='ok'){if(it.s===SUB)showDone(res.code,it);else{$('sent-later-code').textContent=res.code;$('sent-later-link').href=statusHref(it,res.code);$('sent-later').classList.remove('hidden')}}
else if(it.s===SUB){$('saved-view').classList.add('hidden');$('form-view').classList.remove('hidden');btn0.disabled=false;btn0.textContent=t('send');showError(res.j&&res.j.error||t('errGeneric'))}
next(i+1)})})(0)}
var btn0=$('send');$('retry').addEventListener('click',flush);window.addEventListener('online',flush);setInterval(function(){if(box.length&&navigator.onLine!==false)flush()},20000);
if(box.length)setTimeout(flush,500);
})();
</script>`;
  return shell(`Report a hazard - ${site.name}`, body, true);
}

export type PublicStatus = 'received' | 'reviewing' | 'fixing' | 'fixed' | 'closed';

const STATUS_COPY: Record<PublicStatus, { title: string; text: string }> = {
  received: { title: 'Report received', text: 'The safety team has your report.' },
  reviewing: { title: 'Under review', text: 'The safety team is looking into it.' },
  fixing: { title: 'Being fixed', text: 'A fix is under way. Keep away from the area until it is done.' },
  fixed: {
    title: 'Fixed. Thank you.',
    text: 'The hazard you reported has been fixed. Your report may have saved a coworker from getting hurt.',
  },
  closed: { title: 'Reviewed', text: 'The safety team reviewed your report and closed it.' },
};

export function statusPage(site: Site, code: string, status: PublicStatus | null): string {
  if (!status) {
    return shell('Report status', `${headerHtml(site.name)}<h1 data-i18n="codeNotFound">Code not found</h1><p class="muted" data-i18n="codeHint">Check the code and try again. Codes look like K7Q2M9.</p>`, true);
  }
  const order: PublicStatus[] = ['received', 'reviewing', 'fixing', 'fixed'];
  const idx = status === 'closed' ? 1 : order.indexOf(status);
  const steps = order
    .map((s, i) => `<li class="${i <= idx ? 'done' : ''}"><span class="dot">${i <= idx ? svg('check', 14) : ''}</span><span data-i18n="st_${s}_t">${esc(STATUS_COPY[s].title)}</span></li>`)
    .join('');
  const copy = STATUS_COPY[status];
  const badge = status === 'fixed' ? `<div class="badge" style="background:var(--ok-bg);color:var(--ok)">${svg('check', 32)}</div>` : '';
  // A fix that didn't hold is exactly what the safety team needs to hear about.
  const stillThere =
    status === 'fixed'
      ? `<section id="again" style="margin-top:8px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--card)">
<h2 style="margin:0 0 4px;color:var(--text)" data-i18n="stillQ">Is it still there?</h2>
<p class="muted" style="margin:0" data-i18n="stillText">If the hazard is back or wasn't really fixed, tell the safety team with one tap. It's sent without your name.</p>
<div class="error" id="error" role="alert"></div>
<button class="send" id="again-btn" type="button" style="margin-top:12px" data-i18n="stillBtn">Yes, it's still there</button>
</section>
<section id="again-done" class="hidden center" aria-live="polite"><h1 data-i18n="thanks">Thank you</h1><p class="muted" data-i18n="stillThanks">The safety team will look at it again. Your new code:</p><div class="code" id="code" dir="ltr"></div><a class="send" id="status-link" style="text-decoration:none;line-height:56px" href="#" data-i18n="checkStatus">Check status</a></section>
<script>
(function(){
var CFG=${scriptJson({ site: site.id, code })};
var params=new URLSearchParams(location.search);var $=function(id){return document.getElementById(id)};
var mem=null;function newId(){var a=new Uint8Array(18);crypto.getRandomValues(a);return btoa(String.fromCharCode.apply(null,a)).replace(/[+/=]/g,function(c){return c=='+'?'-':c=='/'?'_':''})}function device(){try{var d=localStorage.getItem('nmr-device');if(!d){d=newId();localStorage.setItem('nmr-device',d)}return d}catch(e){return mem||(mem=newId())}}
var SUB=newId();
$('again-btn').addEventListener('click',function(){var btn=this;btn.disabled=true;btn.textContent=t('sending');$('error').style.display='none';
fetch(location.pathname+'?'+new URLSearchParams({site:CFG.site,t:params.get('t')}).toString(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({site:CFG.site,t:params.get('t'),device:device(),submission:SUB,stillThere:CFG.code,website:''})})
.then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j||{}}},function(){return{ok:false,j:{}}})}).then(function(res){if(!res.ok||!res.j.trackingCode){var er=new Error(res.j.error||t('errGeneric'));er.name='ServerError';throw er}
$('code').textContent=res.j.trackingCode;$('status-link').href='?'+new URLSearchParams({site:CFG.site,t:params.get('t'),status:res.j.trackingCode}).toString();$('again').classList.add('hidden');$('again-done').classList.remove('hidden')})
.catch(function(e){var el=$('error');el.textContent=e&&e.name==='ServerError'?e.message:t('errOffline');el.style.display='block';btn.disabled=false;btn.textContent=t('stillBtn')})});
})();
</script>`
      : '';
  return shell(
    'Report status',
    `${headerHtml(site.name)}${badge}<p class="muted"><span data-i18n="report">Report</span> <span dir="ltr">${esc(code)}</span></p><h1 data-i18n="st_${status}_t">${esc(copy.title)}</h1><p data-i18n="st_${status}">${esc(copy.text)}</p><ul class="steps">${steps}</ul>${stillThere}`,
    true,
  );
}

export function messagePage(title: string, text: string): string {
  return shell(title, `<header><div class="logo">${svg('shield', 22)}</div><div><b>Near-Miss Radar</b></div></header><h1>${esc(title)}</h1><p class="muted">${esc(text)}</p>`);
}
