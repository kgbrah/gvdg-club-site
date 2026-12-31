import{b as e,g as t,i as n,m as r,p as i,r as a,v as o,y as s}from"../public-app.js";import{t as c}from"./image-plus-BZVirQhg-v2.js";var l={name:`send`,size:24,node:[[`path`,{d:`M10.03 15.76a3 3 0 0 0-1.8-1.8l-5.71-2.08a1 1 0 0 1 .1-1.8l17-7a1 1 0 0 1 1.3 1.3l-7 17a1 1 0 0 1-1.86-.04z`,key:`16rpl6`}],[`path`,{d:`M20.7 3.3 9.34 14.66`,key:`zlf921`}]]};l.node;var u=t(l),d=o(),f=e(s(),1),p=`gvdg-a11y-announcer`,m=140,h={queue:[],busy:!1},g={queue:[],busy:!1};function _(e,t){if(e.busy||!e.queue.length)return;let n=function(e){let t=function(){if(typeof document>`u`)return null;let e=document.getElementById(p);if(e)return e;e=document.createElement(`div`),e.id=p,e.setAttribute(`data-a11y-announcer`,`true`);let t=document.createElement(`div`);t.setAttribute(`aria-live`,`polite`),t.setAttribute(`aria-atomic`,`true`),t.setAttribute(`data-a11y-live`,`polite`);let n=document.createElement(`div`);return n.setAttribute(`aria-live`,`assertive`),n.setAttribute(`aria-atomic`,`true`),n.setAttribute(`data-a11y-live`,`assertive`),e.append(t,n),document.body.append(e),e}();return t?t.querySelector(e?`[data-a11y-live="assertive"]`:`[data-a11y-live="polite"]`):null}(t);if(!n){e.queue.length=0;return}e.busy=!0;let r=e.queue.shift();n.textContent=``,window.setTimeout(()=>{n.textContent=r,window.setTimeout(()=>{e.busy=!1,_(e,t)},m)},m)}function v(e,{assertive:t=!1}={}){let n=String(e||``).trim();if(!n||typeof document>`u`)return;let r=t?g:h;r.queue.push(n),_(r,t)}function y(e){return!!(e&&typeof HTMLDialogElement<`u`&&e instanceof HTMLDialogElement&&typeof e.showModal==`function`)}function b(e){return!!(e?.isConnected&&typeof e.focus==`function`&&e.getClientRects().length&&!e.closest(`[inert]`))}function x(e,t){if(t.target!==e||t.clientX===0&&t.clientY===0)return!1;let n=e.getBoundingClientRect();return!n.width&&!n.height?!1:t.clientX<n.left||t.clientX>n.right||t.clientY<n.top||t.clientY>n.bottom}function S({open:e,onClose:t,labelledBy:n,label:r,returnFocus:i,closeOnBackdrop:a=!0,isolate:o=!0,lockScroll:s=!0}={}){let c=f.useRef(null),l=f.useRef(t),u=f.useRef(i),[d,p]=f.useState(!1);return f.useLayoutEffect(()=>{l.current=t,u.current=i},[t,i]),f.useLayoutEffect(()=>{if(!e){p(!1);return}let t=c.current;if(!t)return;let i=document.activeElement instanceof HTMLElement?document.activeElement:null,d=!!(o&&y(t)),f=!1;d?(t.setAttribute(`data-a11y-dialog`,`true`),s&&t.setAttribute(`data-a11y-lock-scroll`,`true`),t.open||t.showModal(),p(!!t.open)):p(!1);let m=n?document.getElementById(n):null;m&&!m.hasAttribute(`tabindex`)&&m.setAttribute(`tabindex`,`-1`);let h=m||t;t.hasAttribute(`tabindex`)||t.setAttribute(`tabindex`,`-1`);try{h.focus({preventScroll:!0})}catch{}v(r||m&&m.textContent||`Dialog`,{assertive:!0});function g(){typeof l.current==`function`&&l.current()}let _=()=>{},S=!1;function C(e){e.preventDefault(),g()}function w(){f||g()}function T(e){S=x(t,e)}function E(e){let n=S&&x(t,e);S=!1,n&&g()}function D(e){e.key===`Escape`&&(document.querySelector(`dialog[data-a11y-dialog]:modal`)||(e.preventDefault(),e.stopPropagation(),g()))}return d?(t.addEventListener(`cancel`,C),t.addEventListener(`close`,w),a&&(t.addEventListener(`pointerdown`,T),t.addEventListener(`click`,E),_=function(e,t){let n=0,r=0,i=0,a=!1,o=!1,s=!1,c=!1,l=0,u=!1,d=0,f=0;function p(){a=!1,o=!1,e.classList.remove(`is-sheet-dragging`),e.style.transition=``,e.style.transform=``}function m(){u||(u=!0,window.clearTimeout(d),t(),f=window.setTimeout(()=>{e.isConnected&&(u=!1,e.classList.remove(`is-sheet-dragging`),e.style.transition=`transform 180ms ease`,e.style.transform=``)},260))}function h(t){if(!e.isConnected||y(e)&&!e.open||t.touches.length!==1)return;let c=t.target;if(c instanceof Element&&c.closest(`input, textarea, select, [contenteditable='true']`))return;let l=t.touches[0];n=l.clientX,r=l.clientY,i=t.timeStamp,a=!0,o=!1,s=function(t){let n=t instanceof Element?t:null;for(;n;){let t=window.getComputedStyle(n).overflowY;if((t===`auto`||t===`scroll`)&&n.scrollTop>1)return!0;if(n===e)break;n=n.parentElement}return!1}(c)}function g(t){if(!a||t.touches.length!==1)return;let i=t.touches[0],c=i.clientX-n,l=i.clientY-r;if(!o){if(s||l<8||Math.abs(c)>Math.abs(l)){(s||l<-8||Math.abs(c)>10)&&(a=!1);return}o=!0,e.classList.add(`is-sheet-dragging`),e.style.transition=`none`}t.cancelable&&t.preventDefault(),e.style.transform=`translateY(`+Math.max(0,l)+`px)`}function _(t){if(!a)return;let n=t.changedTouches&&t.changedTouches[0],s=n?n.clientY-r:0,u=Math.max(t.timeStamp-i,1),f=s>36&&s/u>.65,p=o;a=!1,o=!1,p&&(c=!0,window.clearTimeout(l),l=window.setTimeout(()=>{c=!1},350),s>96||f?(e.style.transition=`transform 160ms ease`,e.style.transform=`translateY(110%)`,e.addEventListener(`transitionend`,m,{once:!0}),d=window.setTimeout(m,200)):(e.classList.remove(`is-sheet-dragging`),e.style.transition=`transform 180ms ease`,e.style.transform=``))}function v(){o&&p(),a=!1}function b(e){c&&(c=!1,window.clearTimeout(l),e.preventDefault(),e.stopPropagation())}return e.addEventListener(`touchstart`,h,{passive:!0}),e.addEventListener(`touchmove`,g,{passive:!1}),e.addEventListener(`touchend`,_),e.addEventListener(`touchcancel`,v),e.addEventListener(`click`,b,!0),()=>{u=!0,window.clearTimeout(d),window.clearTimeout(l),window.clearTimeout(f),e.removeEventListener(`touchstart`,h),e.removeEventListener(`touchmove`,g),e.removeEventListener(`touchend`,_),e.removeEventListener(`touchcancel`,v),e.removeEventListener(`click`,b,!0),e.removeEventListener(`transitionend`,m),p()}}(t,g))):document.addEventListener(`keydown`,D,!0),()=>{_(),d?(t.removeEventListener(`cancel`,C),t.removeEventListener(`close`,w),a&&(t.removeEventListener(`pointerdown`,T),t.removeEventListener(`click`,E)),f=!0,t.removeAttribute(`data-a11y-dialog`),t.removeAttribute(`data-a11y-lock-scroll`),t.open&&typeof t.close==`function`&&t.close(),p(!1)):document.removeEventListener(`keydown`,D,!0);let e=u.current?.(),n=b(e)?e:i;if(b(n))try{n.focus({preventScroll:!0})}catch{}}},[e,n,r,a,o,s]),{panelRef:c,isolated:d}}var C=new Set([`events.html`,`gvdg-members.html`,`index.html`,`lost-found.html`,`pro-shop.html`,`ryder-cup.html`,`score.html`]),w=`mailto:greenvillediscgolf@gmail.com`;function T(e){let t=String(e??``).trim();if(!t)return``;if(t.toLowerCase()===w)return w;if(/^[a-z]+:/i.test(t)||t.startsWith(`//`)||t.includes(`\\`)||t.includes(`..`))return``;let n=t.indexOf(`#`),r=t.indexOf(`?`),i=[n,r].filter(e=>e>=0).sort((e,t)=>e-t)[0]??t.length,a=t.slice(0,i);if(!C.has(a))return``;let o=r>=0?t.slice(r+1,n>=0?n:void 0):``,s=n>=0?t.slice(n+1):``;if(a===`score.html`){if(!o)return`score.html`;let e=new URLSearchParams(o);if([...e.keys()].some(e=>e!==`event`&&e!==`watch`))return``;let t=function(e){return String(e??``).replace(/[^0-9]/g,``)}(e.get(`event`)),n=String(e.get(`watch`)||``);return e.has(`event`)&&!t||e.has(`watch`)&&n!==`1`?``:t&&n===`1`?`score.html?event=${t}&watch=1`:t?`score.html?event=${t}`:`score.html`}if(a===`events.html`){let e=s.match(/^event\/(\d+)$/);return e?`events.html#event/${e[1]}`:`events.html`}return a===`gvdg-members.html`?s.toLowerCase()===`apply`?`gvdg-members.html#apply`:`gvdg-members.html`:o||s?``:a}function E(e){if(!Array.isArray(e))return[];let t=[],n=new Set;for(let r of e){if(!r||typeof r!=`object`)continue;let e=T(r.href),i=String(r.label??``).trim().slice(0,80),a=String(r.id??``).trim().slice(0,40);if(e&&i&&!n.has(e)&&(n.add(e),t.push({href:e,id:a||e,label:i}),t.length>=4))break}return t}function D(e){return new Promise((t,n)=>{let r=new Image;r.onload=()=>t(r),r.onerror=()=>n(Error(`image`)),r.src=e})}function O(e,t){let n=e.videoWidth||e.naturalWidth||e.width,r=e.videoHeight||e.naturalHeight||e.height;if(!n||!r)return``;let i=Math.min(1,t/Math.max(n,r)),a=document.createElement(`canvas`);a.width=Math.max(1,Math.round(n*i)),a.height=Math.max(1,Math.round(r*i));let o=a.getContext(`2d`);return o?(o.drawImage(e,0,0,a.width,a.height),a.toDataURL(`image/jpeg`,.72)):``}async function k(e){let t=URL.createObjectURL(e);try{return O(await D(t),1280)}finally{URL.revokeObjectURL(t)}}function A(e,t){return Math.abs((e.currentTime||0)-t)<.01&&e.readyState>=2?Promise.resolve():new Promise((n,r)=>{let i=!1,a=(t,n)=>{i||(i=!0,window.clearTimeout(c),e.removeEventListener(`seeked`,o),e.removeEventListener(`error`,s),t(n))},o=()=>a(n),s=()=>a(r,Error(`video`)),c=window.setTimeout(()=>a(n),4e3);e.addEventListener(`seeked`,o,{once:!0}),e.addEventListener(`error`,s,{once:!0}),e.currentTime=t})}async function j(e,t){e.muted=!0,e.playsInline=!0,e.preload=`auto`,e.src=t,await new Promise((t,n)=>{e.onloadeddata=()=>t(),e.onerror=()=>n(Error(`video`))});let n=Number.isFinite(e.duration)?e.duration:0,r=[Math.min(.15,Math.max(0,n-.05))];n>.8&&r.push(n*.5),n>1.6&&r.push(Math.max(0,n-.15));let i=[];for(let t of r.slice(0,3)){await A(e,t);let n=O(e,960);n&&i.push(n)}return i}async function M(e){let t=document.createElement(`video`),n=URL.createObjectURL(e);try{return await j(t,n)}finally{t.removeAttribute(`src`),t.load(),URL.revokeObjectURL(n)}}var N=f.createElement,P=`img/crotts-avatar.jpg`,F=`img/crotts-avatar.webp`,I=`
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
`;function L(){return i({datasetKeys:[`apiBase`,`authBase`]})}function R(e,t=18,n){return N(e,{"aria-hidden":`true`,focusable:`false`,key:n,size:t,strokeWidth:2.3})}function z(e){return e.current+=1,`crotts-${e.current}`}function B({message:e,onClose:t}){let n=E(e.actions);return N(`div`,{className:`crotts-b ${e.kind}`},[e.content,n.length?N(`div`,{className:`crotts-actions`,key:`actions`},n.map(e=>N(`a`,{className:`crotts-action`,href:e.href,key:e.href,onClick:()=>{if(typeof window<`u`&&window.location?.href)try{let n=new URL(e.href,window.location.href),r=e=>e.replace(/\.html$/,``);n.origin===window.location.origin&&r(n.pathname)===r(window.location.pathname)&&t?.()}catch{}}},e.label))):null])}var V={content:`Ask me about club events, courses, scoring, or rules questions. Share a photo or short video of a lie for help with a ruling. I can also open the page you need.`,id:`crotts-welcome`,kind:`them`};function H({open:e,onClose:t,restoreFocusRef:i}){let[o,s]=f.useState(null),[l,p]=f.useState(``),[m,h]=f.useState(``),[g,_]=f.useState(null),[v,y]=f.useState(()=>[V]),b=f.useRef([]),x=f.useRef(null),C=f.useRef(null),w=f.useRef(null),T=f.useRef(null),D=f.useRef(null),O=f.useRef(0),A=f.useMemo(L,[]),j=f.useId(),H=o!=null,U=S({open:e,onClose:t,labelledBy:j,label:`Crotts assistant`,returnFocus:()=>i.current?.()}),W=function(e,t){let[r,i]=f.useState({top:0,bottom:0,guess:!1});return f.useEffect(()=>{if(!e)return;let r=window.visualViewport,o=navigator.virtualKeyboard,s=o?o.overlaysContent:null;if(o)try{o.overlaysContent=!0}catch{}let c=window.matchMedia?.(`(pointer: coarse)`).matches,l=0,u=!1,d=!1,f=0,p=0,m=0,h=0,g=()=>{let e=r?n(window.innerHeight,r.offsetTop,r.height):{top:0,bottom:0},s=a(e,o?.boundingRect?.height),c={...s,guess:d&&s.bottom<=72};i(e=>e.top===c.top&&e.bottom===c.bottom&&e.guess===c.guess?e:c);let l=t.current;(c.bottom>72||c.guess)&&l&&(l.scrollTop=l.scrollHeight)},_=()=>{cancelAnimationFrame(l),l=requestAnimationFrame(g)},v=()=>{_(),window.clearTimeout(f),window.clearTimeout(p),f=window.setTimeout(_,60),p=window.setTimeout(_,280)},y=e=>{e.target?.id===`crotts-input`&&(u=!0,v(),c&&!o&&(window.clearTimeout(m),m=window.setTimeout(()=>{u&&(d=!0,_())},450)))},b=e=>{e.target?.id===`crotts-input`&&(u=!1,d=!1,window.clearTimeout(h),h=window.setTimeout(_,120))};return g(),window.addEventListener(`resize`,_),r?.addEventListener(`resize`,_),r?.addEventListener(`scroll`,_),o?.addEventListener?.(`geometrychange`,_),document.addEventListener(`focusin`,y),document.addEventListener(`focusout`,b),()=>{if(cancelAnimationFrame(l),window.clearTimeout(f),window.clearTimeout(p),window.clearTimeout(m),window.clearTimeout(h),window.removeEventListener(`resize`,_),r?.removeEventListener(`resize`,_),r?.removeEventListener(`scroll`,_),o?.removeEventListener?.(`geometrychange`,_),document.removeEventListener(`focusin`,y),document.removeEventListener(`focusout`,b),o)try{o.overlaysContent=s}catch{}}},[e,t]),r}(e,D);f.useEffect(()=>{let e=D.current;e&&(e.scrollTop=e.scrollHeight)},[v,H,l]);function G(e){x.current=e,s(e)}async function K(e){let t=e.target.files?.[0];if(e.target.value=``,t&&!x.current){C.current?.focus({preventScroll:!0}),G(`attachment`),p(``);try{let e=t.type.startsWith(`video/`),n=e?await M(t):[await k(t)].filter(Boolean);if(!n.length){p(e?`No frames were found in this video. Try a photo of the lie.`:`Couldn’t read that photo. Try another one.`);return}_({images:n,kind:e?`video`:`photo`,label:e?`Video frame`+(n.length>1?`s`:``)+` attached`:`Photo attached`,preview:n[0]})}catch{p(`Couldn’t read that file. Try a photo of the lie.`)}finally{G(null)}}}async function q(){let e=m.trim(),t=g;if(!e&&!t||x.current)return;C.current?.focus({preventScroll:!0}),G(`send`),p(``);let n=[e,t?.label].filter(Boolean).join(`
`);try{let r={message:e,history:b.current.slice(-8)};t&&(r.images=t.images,r.mediaKind=t.kind);let i=await fetch(`${A}/assistant`,{body:JSON.stringify(r),headers:{"Content-Type":`application/json`},method:`POST`});if(!i.ok){i.status===413?p(`That message is too long. Please shorten it and try again.`):i.status===429?p(`Crotts is getting a lot of questions. Try again in a minute.`):p(`Crotts couldn’t answer. Try sending your question again.`);return}let a=await i.json(),o=a?.reply?String(a.reply):`Hmm, I didn't catch that.`,s=E(a?.actions),c={content:n,id:z(O),kind:`me`},l={actions:s,content:o,id:z(O),kind:`them`};y(e=>e.concat(c,l)),h(``),_(null),b.current=b.current.concat({role:`user`,content:n},{role:`assistant`,content:o}).slice(-16)}catch{p(`Couldn’t connect to Crotts. Check your connection and try again.`)}finally{G(null)}}return e?d.createPortal(N(`dialog`,{"aria-labelledby":j,"aria-modal":U.isolated?`true`:void 0,className:`crotts-dialog`+(W.bottom>72?` crotts-keyboard`:W.guess?` crotts-keyboard-guess`:``),"data-a11y-dialog":`true`,id:`crotts-panel`,ref:U.panelRef,style:{"--crotts-vv-top":W.top+`px`,"--crotts-keyboard":W.bottom+`px`},tabIndex:-1},[N(`style`,{key:`style`},I),N(`div`,{id:`crotts-head`,key:`head`},[N(`picture`,{key:`avatar`},[N(`source`,{key:`webp`,srcSet:F,type:`image/webp`}),N(`img`,{alt:``,height:42,key:`img`,src:P,width:42})]),N(`div`,{key:`titles`},[N(`h2`,{"aria-label":`Crotts assistant`,id:j,key:`title`},`Crotts`),N(`p`,{key:`subtitle`},`Club assistant`)]),N(`button`,{"aria-label":`Close Crotts assistant`,id:`crotts-close`,key:`close`,onClick:t,type:`button`},R(r,20))]),N(`div`,{"aria-label":`Conversation`,id:`crotts-thread`,key:`thread`,ref:D,role:`region`,tabIndex:0},[N(`div`,{"aria-label":`Messages`,id:`crotts-msgs`,key:`messages`,role:`log`},v.map(e=>N(B,{key:e.id,message:e,onClose:t}))),H&&N(`div`,{className:`crotts-status`,key:`progress`,role:`status`},o===`attachment`?`Preparing attachment…`:g?`Crotts is looking at your attachment…`:`Waiting for Crotts…`),l&&N(`div`,{className:`crotts-status error`,key:`error`,role:`alert`},l)]),N(`div`,{className:`crotts-composer`,key:`composer`},[g&&N(`div`,{className:`crotts-shot`,key:`shot`},[N(`img`,{alt:``,key:`preview`,src:g.preview}),N(`span`,{key:`label`,role:`status`},g.label),N(`button`,{"aria-label":`Remove attachment`,disabled:H,key:`clear`,onClick:()=>{T.current?.focus({preventScroll:!0}),_(null)},type:`button`},`Remove`)]),N(`form`,{id:`crotts-form`,key:`form`,onSubmit:e=>{e.preventDefault(),q()}},[N(`input`,{accept:`image/*,video/*`,id:`crotts-file`,key:`file`,onChange:e=>{K(e)},ref:w,type:`file`}),N(`button`,{"aria-label":`Attach a photo or video of the lie`,disabled:H,id:`crotts-attach`,key:`attach`,onClick:()=>w.current?.click(),ref:T,type:`button`},R(c)),N(`textarea`,{"aria-label":`Message Crotts`,id:`crotts-input`,key:`input`,maxLength:2e3,onChange:e=>h(e.target.value),onKeyDown:e=>{e.key===`Enter`&&!e.shiftKey&&!e.nativeEvent.isComposing&&(e.preventDefault(),q())},placeholder:g?`Ask about the lie`:`Ask Crotts`,readOnly:H,ref:C,rows:1,value:m}),N(`button`,{disabled:H||!m.trim()&&!g,id:`crotts-send`,key:`send`,type:`submit`},[R(u,15,`icon`),N(`span`,{key:`label`},o===`send`?`Sending`:`Send`)])])])]),document.body):null}export{H as CrottsDialog};