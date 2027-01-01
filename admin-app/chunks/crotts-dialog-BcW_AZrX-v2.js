import{Ct as e,St as t,Tt as n,lt as r,st as i,ut as a,wt as o}from"../admin-app.js";import{t as s}from"./image-plus-CboSxE6z-v2.js";import{t as c}from"./send-v3Lf3J8U-v2.js";import{t as l}from"./x-DLNEr8IQ-v2.js";var u=n(o(),1),d=e(),f=new Set([`events.html`,`gvdg-members.html`,`index.html`,`lost-found.html`,`pro-shop.html`,`ryder-cup.html`,`score.html`]),p=`mailto:greenvillediscgolf@gmail.com`;function m(e){let t=String(e??``).trim();if(!t)return``;if(t.toLowerCase()===p)return p;if(/^[a-z]+:/i.test(t)||t.startsWith(`//`)||t.includes(`\\`)||t.includes(`..`))return``;let n=t.indexOf(`#`),r=t.indexOf(`?`),i=[n,r].filter(e=>e>=0).sort((e,t)=>e-t)[0]??t.length,a=t.slice(0,i);if(!f.has(a))return``;let o=r>=0?t.slice(r+1,n>=0?n:void 0):``,s=n>=0?t.slice(n+1):``;if(a===`score.html`){if(!o)return`score.html`;let e=new URLSearchParams(o);if([...e.keys()].some(e=>e!==`event`&&e!==`watch`))return``;let t=function(e){return String(e??``).replace(/[^0-9]/g,``)}(e.get(`event`)),n=String(e.get(`watch`)||``);return e.has(`event`)&&!t||e.has(`watch`)&&n!==`1`?``:t&&n===`1`?`score.html?event=${t}&watch=1`:t?`score.html?event=${t}`:`score.html`}if(a===`events.html`){let e=s.match(/^event\/(\d+)$/);return e?`events.html#event/${e[1]}`:`events.html`}return a===`gvdg-members.html`?s.toLowerCase()===`apply`?`gvdg-members.html#apply`:`gvdg-members.html`:o||s?``:a}function h(e){if(!Array.isArray(e))return[];let t=[],n=new Set;for(let r of e){if(!r||typeof r!=`object`)continue;let e=m(r.href),i=String(r.label??``).trim().slice(0,80),a=String(r.id??``).trim().slice(0,40);if(e&&i&&!n.has(e)&&(n.add(e),t.push({href:e,id:a||e,label:i}),t.length>=4))break}return t}function g(e){return new Promise((t,n)=>{let r=new Image;r.onload=()=>t(r),r.onerror=()=>n(Error(`image`)),r.src=e})}function _(e,t){let n=e.videoWidth||e.naturalWidth||e.width,r=e.videoHeight||e.naturalHeight||e.height;if(!n||!r)return``;let i=Math.min(1,t/Math.max(n,r)),a=document.createElement(`canvas`);a.width=Math.max(1,Math.round(n*i)),a.height=Math.max(1,Math.round(r*i));let o=a.getContext(`2d`);return o?(o.drawImage(e,0,0,a.width,a.height),a.toDataURL(`image/jpeg`,.72)):``}async function v(e){let t=URL.createObjectURL(e);try{return _(await g(t),1280)}finally{URL.revokeObjectURL(t)}}function y(e,t){return Math.abs((e.currentTime||0)-t)<.01&&e.readyState>=2?Promise.resolve():new Promise((n,r)=>{let i=!1,a=(t,n)=>{i||(i=!0,window.clearTimeout(c),e.removeEventListener(`seeked`,o),e.removeEventListener(`error`,s),t(n))},o=()=>a(n),s=()=>a(r,Error(`video`)),c=window.setTimeout(()=>a(n),4e3);e.addEventListener(`seeked`,o,{once:!0}),e.addEventListener(`error`,s,{once:!0}),e.currentTime=t})}async function b(e,t){e.muted=!0,e.playsInline=!0,e.preload=`auto`,e.src=t,await new Promise((t,n)=>{e.onloadeddata=()=>t(),e.onerror=()=>n(Error(`video`))});let n=Number.isFinite(e.duration)?e.duration:0,r=[Math.min(.15,Math.max(0,n-.05))];n>.8&&r.push(n*.5),n>1.6&&r.push(Math.max(0,n-.15));let i=[];for(let t of r.slice(0,3)){await y(e,t);let n=_(e,960);n&&i.push(n)}return i}async function x(e){let t=document.createElement(`video`),n=URL.createObjectURL(e);try{return await b(t,n)}finally{t.removeAttribute(`src`),t.load(),URL.revokeObjectURL(n)}}var S=u.createElement,C=`img/crotts-avatar.jpg`,w=`img/crotts-avatar.webp`,T=`
dialog#crotts-panel {
  position: fixed;
  inset: calc(var(--crotts-vv-top, 0px) + max(.8rem, var(--safe-top))) .8rem calc(var(--crotts-keyboard, 0px) + max(.8rem, var(--safe-bottom)));
  margin: auto;
  box-sizing: border-box;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(calc(100% - 1.6rem), 28rem);
  max-width: calc(100% - 1.6rem);
  height: min(calc(100dvh - var(--crotts-vv-top, 0px) - var(--crotts-keyboard, 0px) - max(.8rem, var(--safe-top)) - max(.8rem, var(--safe-bottom))), 33rem);
  max-height: calc(100dvh - var(--crotts-vv-top, 0px) - var(--crotts-keyboard, 0px) - max(.8rem, var(--safe-top)) - max(.8rem, var(--safe-bottom)));
  min-height: 0;
  background: var(--bg-primary); color: var(--text-primary);
  padding: 0; border: 1px solid var(--border-color); border-radius: 16px;
  box-shadow: 0 18px 54px var(--card-shadow-hover); overflow: hidden;
  font-family: Archivo, system-ui, sans-serif;
  overscroll-behavior: contain;
}
dialog#crotts-panel:not([open]) { display: none; }
dialog#crotts-panel::backdrop {
  background: color-mix(in srgb, var(--member-chrome-bg) 66%, transparent);
}
#crotts-panel :is(button, a, textarea):focus-visible, #crotts-thread:focus-visible {
  outline: 2px solid var(--secondary-text); outline-offset: -3px;
}
#crotts-head {
  display: flex; align-items: center; gap: .7rem; padding: .65rem .8rem;
  background: var(--member-chrome-bg); color: var(--member-chrome-ink);
}
#crotts-head picture { display: contents; }
#crotts-head img {
  flex: 0 0 42px; width: 42px; height: 42px; border-radius: 50%;
  object-fit: cover; object-position: center 28%; border: 1px solid var(--member-chrome-line);
}
#crotts-head h2 { margin: 0; color: inherit; font-size: 1.15rem; font-weight: 775; line-height: 1.12; }
#crotts-head p { margin: .12rem 0 0; color: inherit; font-size: .78rem; line-height: 1.23; }
#crotts-panel button, .crotts-action {
  box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
  min-height: 44px; min-width: 44px; border-radius: 9px;
  font: 680 .84rem/1.25 Archivo, system-ui, sans-serif; cursor: pointer;
}
#crotts-close {
  flex: 0 0 44px; margin-inline-start: auto;
  border: 1px solid var(--member-chrome-line); background: transparent; color: inherit;
}
#crotts-close:hover { background: var(--member-chrome-hover); }
#crotts-close:focus-visible { outline-color: var(--member-chrome-focus); }
#crotts-thread {
  min-height: 0; overflow: auto; overscroll-behavior: contain;
  padding: .85rem; background: var(--bg-secondary);
}
#crotts-msgs { display: flex; flex-direction: column; gap: .5rem; }
.crotts-b {
  box-sizing: border-box; max-width: 92%; padding: .65rem .78rem;
  border-radius: 13px; font-size: .92rem; line-height: 1.46;
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.crotts-b.them {
  align-self: flex-start; border: 1px solid var(--border-color); border-end-start-radius: 4px;
  background: var(--bg-primary); color: var(--text-primary);
}
.crotts-b.me {
  align-self: flex-end; border-end-end-radius: 4px;
  background: var(--member-chrome-bg); color: var(--member-chrome-ink);
}
.crotts-actions { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .55rem; }
.crotts-action {
  max-width: 100%; padding: .35rem .62rem; border: 1px solid var(--border-color);
  background: var(--bg-secondary); color: var(--text-primary); text-decoration: none;
}
.crotts-action:hover { border-color: var(--secondary-text); text-decoration: underline; }
.crotts-composer { border-top: 1px solid var(--border-color); }
#crotts-form { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; gap: .35rem; padding: .55rem; }
#crotts-input {
  box-sizing: border-box; width: 100%; min-width: 0; min-height: 44px;
  resize: none; padding: .6rem .5rem; border: 1px solid var(--border-color); border-radius: 9px;
  font: inherit; font-size: max(16px, .86rem); line-height: 1.24;
  background: var(--bg-secondary); color: var(--text-primary);
}
#crotts-attach, .crotts-shot button {
  border: 1px solid var(--border-color); background: var(--bg-secondary); color: var(--text-primary);
}
#crotts-attach:hover:not(:disabled), .crotts-shot button:hover { border-color: var(--secondary-text); }
#crotts-send {
  gap: .34rem; padding: .34rem .62rem; border: 1px solid transparent;
  background: var(--member-chrome-bg); color: var(--member-chrome-ink);
}
#crotts-send:hover:not(:disabled) { background: var(--member-chrome-hover); }
#crotts-panel button:disabled { opacity: .58; cursor: default; }
#crotts-file { display: none; }
.crotts-shot {
  display: grid; grid-template-columns: 44px minmax(0, 1fr) auto; align-items: center;
  gap: .5rem; padding: .5rem .55rem 0; font-size: .82rem; line-height: 1.25;
}
.crotts-shot img { width: 42px; height: 42px; object-fit: cover; border-radius: 7px; border: 1px solid var(--border-color); }
.crotts-shot button { padding: 0 .55rem; }
.crotts-status { margin-top: .45rem; font-size: .86rem; line-height: 1.35; color: var(--text-secondary); }
.crotts-status.error {
  padding: .6rem .7rem; border: 1px solid var(--over); border-radius: 9px;
  background: var(--over-soft); color: var(--text-primary);
}
@media (max-width: 600px) {
  dialog#crotts-panel:not(.crotts-keyboard):not(.crotts-keyboard-guess) {
    inset: max(.8rem, var(--safe-top)) .45rem max(.45rem, var(--safe-bottom)) .45rem;
    margin: auto auto 0;
    width: min(calc(100% - .9rem), 28rem);
    max-width: calc(100% - .9rem);
  }
}
dialog#crotts-panel.crotts-keyboard {
  inset: calc(var(--crotts-vv-top, 0px) + .4rem) .8rem calc(var(--crotts-keyboard, 0px) + .4rem);
  height: calc(100dvh - var(--crotts-vv-top, 0px) - var(--crotts-keyboard, 0px) - .8rem);
  max-height: calc(100dvh - var(--crotts-vv-top, 0px) - var(--crotts-keyboard, 0px) - .8rem);
}
dialog#crotts-panel.crotts-keyboard-guess {
  inset: max(.4rem, var(--safe-top)) .8rem auto .8rem;
  margin: 0 auto;
  max-height: 46vh;
  max-height: 46dvh;
  min-height: 0;
}
@media (max-width: 360px) { #crotts-send svg { display: none; } }
`;function E(){return i({datasetKeys:[`apiBase`,`authBase`]})}function D(e,t=18,n){return S(e,{"aria-hidden":`true`,focusable:`false`,key:n,size:t,strokeWidth:2.3})}function O(e){return e.current+=1,`crotts-${e.current}`}function k({message:e,onClose:t}){let n=h(e.actions);return S(`div`,{className:`crotts-b ${e.kind}`},[e.content,n.length?S(`div`,{className:`crotts-actions`,key:`actions`},n.map(e=>S(`a`,{className:`crotts-action`,href:e.href,key:e.href,onClick:()=>{if(typeof window<`u`&&window.location?.href)try{let n=new URL(e.href,window.location.href),r=e=>e.replace(/\.html$/,``);n.origin===window.location.origin&&r(n.pathname)===r(window.location.pathname)&&t?.()}catch{}}},e.label))):null])}var A={content:`Ask me about club events, courses, scoring, or rules questions. Share a photo or short video of a lie for help with a ruling. I can also open the page you need.`,id:`crotts-welcome`,kind:`them`};function j({open:e,onClose:n,restoreFocusRef:i}){let[o,f]=u.useState(null),[p,m]=u.useState(``),[g,_]=u.useState(``),[y,b]=u.useState(null),[j,M]=u.useState(()=>[A]),N=u.useRef([]),P=u.useRef(null),F=u.useRef(null),I=u.useRef(null),L=u.useRef(null),R=u.useRef(null),z=u.useRef(0),B=u.useMemo(E,[]),V=u.useId(),H=o!=null,U=t({open:e,onClose:n,labelledBy:V,label:`Crotts assistant`,returnFocus:()=>i.current?.()}),W=function(e,t){let[n,i]=u.useState({top:0,bottom:0,guess:!1});return u.useEffect(()=>{if(!e)return;let n=window.visualViewport,o=navigator.virtualKeyboard,s=o?o.overlaysContent:null;if(o)try{o.overlaysContent=!0}catch{}let c=window.matchMedia?.(`(pointer: coarse)`).matches,l=0,u=!1,d=!1,f=0,p=0,m=0,h=0,g=()=>{let e=n?a(window.innerHeight,n.offsetTop,n.height):{top:0,bottom:0},s=r(e,o?.boundingRect?.height),c={...s,guess:d&&s.bottom<=72};i(e=>e.top===c.top&&e.bottom===c.bottom&&e.guess===c.guess?e:c);let l=t.current;(c.bottom>72||c.guess)&&l&&(l.scrollTop=l.scrollHeight)},_=()=>{cancelAnimationFrame(l),l=requestAnimationFrame(g)},v=()=>{_(),window.clearTimeout(f),window.clearTimeout(p),f=window.setTimeout(_,60),p=window.setTimeout(_,280)},y=e=>{e.target?.id===`crotts-input`&&(u=!0,v(),c&&!o&&(window.clearTimeout(m),m=window.setTimeout(()=>{u&&(d=!0,_())},450)))},b=e=>{e.target?.id===`crotts-input`&&(u=!1,d=!1,window.clearTimeout(h),h=window.setTimeout(_,120))};return g(),window.addEventListener(`resize`,_),n?.addEventListener(`resize`,_),n?.addEventListener(`scroll`,_),o?.addEventListener?.(`geometrychange`,_),document.addEventListener(`focusin`,y),document.addEventListener(`focusout`,b),()=>{if(cancelAnimationFrame(l),window.clearTimeout(f),window.clearTimeout(p),window.clearTimeout(m),window.clearTimeout(h),window.removeEventListener(`resize`,_),n?.removeEventListener(`resize`,_),n?.removeEventListener(`scroll`,_),o?.removeEventListener?.(`geometrychange`,_),document.removeEventListener(`focusin`,y),document.removeEventListener(`focusout`,b),o)try{o.overlaysContent=s}catch{}}},[e,t]),n}(e,R);u.useEffect(()=>{let e=R.current;e&&(e.scrollTop=e.scrollHeight)},[j,H,p]);function G(e){P.current=e,f(e)}async function K(e){let t=e.target.files?.[0];if(e.target.value=``,t&&!P.current){F.current?.focus({preventScroll:!0}),G(`attachment`),m(``);try{let e=t.type.startsWith(`video/`),n=e?await x(t):[await v(t)].filter(Boolean);if(!n.length){m(e?`No frames were found in this video. Try a photo of the lie.`:`Couldn’t read that photo. Try another one.`);return}b({images:n,kind:e?`video`:`photo`,label:e?`Video frame`+(n.length>1?`s`:``)+` attached`:`Photo attached`,preview:n[0]})}catch{m(`Couldn’t read that file. Try a photo of the lie.`)}finally{G(null)}}}async function q(){let e=g.trim(),t=y;if(!e&&!t||P.current)return;F.current?.focus({preventScroll:!0}),G(`send`),m(``);let n=[e,t?.label].filter(Boolean).join(`
`);try{let r={message:e,history:N.current.slice(-8)};t&&(r.images=t.images,r.mediaKind=t.kind);let i=await fetch(`${B}/assistant`,{body:JSON.stringify(r),headers:{"Content-Type":`application/json`},method:`POST`});if(!i.ok){i.status===413?m(`That message is too long. Please shorten it and try again.`):i.status===429?m(`Crotts is getting a lot of questions. Try again in a minute.`):m(`Crotts couldn’t answer. Try sending your question again.`);return}let a=await i.json(),o=a?.reply?String(a.reply):`Hmm, I didn't catch that.`,s=h(a?.actions),c={content:n,id:O(z),kind:`me`},l={actions:s,content:o,id:O(z),kind:`them`};M(e=>e.concat(c,l)),_(``),b(null),N.current=N.current.concat({role:`user`,content:n},{role:`assistant`,content:o}).slice(-16)}catch{m(`Couldn’t connect to Crotts. Check your connection and try again.`)}finally{G(null)}}return e?d.createPortal(S(`dialog`,{"aria-labelledby":V,"aria-modal":U.isolated?`true`:void 0,className:`crotts-dialog`+(W.bottom>72?` crotts-keyboard`:W.guess?` crotts-keyboard-guess`:``),"data-a11y-dialog":`true`,id:`crotts-panel`,ref:U.panelRef,style:{"--crotts-vv-top":W.top+`px`,"--crotts-keyboard":W.bottom+`px`},tabIndex:-1},[S(`style`,{key:`style`},T),S(`div`,{id:`crotts-head`,key:`head`},[S(`picture`,{key:`avatar`},[S(`source`,{key:`webp`,srcSet:w,type:`image/webp`}),S(`img`,{alt:``,height:42,key:`img`,src:C,width:42})]),S(`div`,{key:`titles`},[S(`h2`,{"aria-label":`Crotts assistant`,id:V,key:`title`},`Crotts`),S(`p`,{key:`subtitle`},`Club assistant`)]),S(`button`,{"aria-label":`Close Crotts assistant`,id:`crotts-close`,key:`close`,onClick:n,type:`button`},D(l,20))]),S(`div`,{"aria-label":`Conversation`,id:`crotts-thread`,key:`thread`,ref:R,role:`region`,tabIndex:0},[S(`div`,{"aria-label":`Messages`,id:`crotts-msgs`,key:`messages`,role:`log`},j.map(e=>S(k,{key:e.id,message:e,onClose:n}))),H&&S(`div`,{className:`crotts-status`,key:`progress`,role:`status`},o===`attachment`?`Preparing attachment…`:y?`Crotts is looking at your attachment…`:`Waiting for Crotts…`),p&&S(`div`,{className:`crotts-status error`,key:`error`,role:`alert`},p)]),S(`div`,{className:`crotts-composer`,key:`composer`},[y&&S(`div`,{className:`crotts-shot`,key:`shot`},[S(`img`,{alt:``,key:`preview`,src:y.preview}),S(`span`,{key:`label`,role:`status`},y.label),S(`button`,{"aria-label":`Remove attachment`,disabled:H,key:`clear`,onClick:()=>{L.current?.focus({preventScroll:!0}),b(null)},type:`button`},`Remove`)]),S(`form`,{id:`crotts-form`,key:`form`,onSubmit:e=>{e.preventDefault(),q()}},[S(`input`,{accept:`image/*,video/*`,id:`crotts-file`,key:`file`,onChange:e=>{K(e)},ref:I,type:`file`}),S(`button`,{"aria-label":`Attach a photo or video of the lie`,disabled:H,id:`crotts-attach`,key:`attach`,onClick:()=>I.current?.click(),ref:L,type:`button`},D(s)),S(`textarea`,{"aria-label":`Message Crotts`,id:`crotts-input`,key:`input`,maxLength:2e3,onChange:e=>_(e.target.value),onKeyDown:e=>{e.key===`Enter`&&!e.shiftKey&&!e.nativeEvent.isComposing&&(e.preventDefault(),q())},placeholder:y?`Ask about the lie`:`Ask Crotts`,readOnly:H,ref:F,rows:1,value:g}),S(`button`,{disabled:H||!g.trim()&&!y,id:`crotts-send`,key:`send`,type:`submit`},[D(c,15,`icon`),S(`span`,{key:`label`},o===`send`?`Sending`:`Send`)])])])]),document.body):null}export{j as CrottsDialog};