/* GATE-GUARD-2026-11-24: standalone game pages are signed-in-only (beta).
   The hub gate (games-hub) already blocks signed-out visitors, but a
   direct game URL (beta.holosarcade.ca/<game>/) used to open and play
   with no sign-in at all (audit A1-1). Every standalone game page loads
   this script first thing in <head>; it checks for the same signed-in
   session marker the hub itself uses, and sends anyone without one to
   the hub gate page. Signed-in hub sessions pass straight through —
   the hub only sets an iframe src after its own session check passes,
   and the iframe shares localStorage with the hub (same origin).

   GATE-NAV-2026-11-24: a signed-in visitor opening a game directly
   used to get NO nav at all — no Back, no Report. So once the guard
   passes on a TOP-LEVEL page (not inside the hub iframe — the hub has
   its own nav), this script also injects two small floating pills:
   "‹ Back to Arcade" (top-left, back to the hub) and "Report"
   (top-right, opens the hub's report/feedback form for this game via
   ?report=<slug>). Corner pills only, ~34px tall, fixed at the top
   edge: they never shrink the play area (no layout shift, no
   padding added) and they stay out of the centre where game titles
   and controls live. They are real links with inline styles only, so
   no game stylesheet can restyle or break them. Phones included —
   the pills shrink slightly under 380px wide.

   What counts as signed in (mirrors the hub's own getTester() test,
   plus the Firebase credential the hub stores on the Firebase path):
   - localStorage or sessionStorage 'holos-arcade-tester-login' parses
     to an object with a truthy name AND code, OR
   - localStorage 'holos-firebase-auth' parses to an object with a
     truthy uid or email.
   Sign-out clears both markers (hub signOutTester), so a signed-out
   visitor cannot pass on a stale record. Local-only accounts pass
   this check today — exactly as they pass the hub's own gate — until
   the hub removes local-only sign-in; when that lands, the Firebase
   marker is what admits a player.

   Free-to-play override (for launch, e.g. Game of the Day free without
   an account): a game page can set window.HOLO_GATE_FREE = true in an
   inline script BEFORE this file loads, and the guard stands down for
   that page only. Nothing else can set it — it is page code, not a
   URL parameter, so a visitor cannot turn it on from the address bar.

   Honest limits: this is a client-side check. It stops casual
   browsing to a direct URL and every honest tester path. It cannot
   stop a determined person who edits localStorage in their own
   browser or calls the Firebase APIs directly — that needs
   server-side enforcement (Cloud Functions), which is a separate
   build Holo has not approved yet. It also fails open if this file
   itself cannot load (e.g. a deploy hiccup): no redirect happens.
   If this file 404s, fix the deploy — do not work around it. */
(function () {
  'use strict';
  if (window.__holoGateGuard) return;
  window.__holoGateGuard = true;

  /* Free-to-play override for a page that opts in (see header). */
  try { if (window.HOLO_GATE_FREE) return; } catch (e) {}

  function testerSession() {
    var stores = [];
    try { stores.push(localStorage); } catch (e) {}
    try { stores.push(sessionStorage); } catch (e) {}
    for (var s = 0; s < stores.length; s++) {
      try {
        var raw = stores[s].getItem('holos-arcade-tester-login');
        if (!raw) continue;
        var v = JSON.parse(raw);
        /* Same bar as the hub's getTester(): a name AND a code. */
        if (v && typeof v === 'object' && v.name && v.code) return v;
      } catch (e) { /* bad JSON or blocked storage: not a session */ }
    }
    return null;
  }

  function firebaseSession() {
    try {
      var raw = localStorage.getItem('holos-firebase-auth');
      if (!raw) return null;
      var v = JSON.parse(raw);
      if (v && typeof v === 'object' && (v.uid || v.email)) return v;
    } catch (e) { /* bad JSON or blocked storage: not a session */ }
    return null;
  }


  /* LEARNING-RESTRICT-2026-12-25 (Holo 2026-12-25): one tester invite
     does not get the Learning/educational games, direct links included.
     Keyed to the invite code on the session/account record. Silent:
     a blocked direct link just lands back on the hub, no message.
     Client-side like the rest of this guard (see header limits). */
  var LEARNING_SLUGS = { 'abc-fun':1,'counting-stars':1,'colours-and-shapes':1,'math-mountain-2':1,'world-explorer-2':1,'science-facts-quiz':1,'geometry-lab-2':1,'math-quiz':1,'fraction-frenzy':1,'flags-quiz':1,'algebra-quest-2':1,'physics-playground-2':1,'chemistry-lab':1,'biology-explorer-2':1,'history-quest':1,'vocab-exam-prep-2':1,'typing-adventure':1 };
  function learningRestricted(session) {
    try {
      var code = String((session && session.inviteCode) || '').trim().toUpperCase();
      if (!code && session && session.email) {
        var all = JSON.parse(localStorage.getItem('holos-arcade-accounts') || '{}');
        var em = String(session.email).trim().toLowerCase();
        for (var k in all) {
          if (all[k] && String(all[k].email || '').trim().toLowerCase() === em) {
            code = String(all[k].inviteCode || '').trim().toUpperCase(); break;
          }
        }
      }
      return !!code && code === atob('V0lOTklF');
    } catch (e) { return false; }
  }
  /* RECIPIENT-VIEW-2026-12-25: staged/unreleased games (the hub's
     HIDDEN_GAMES list) are not for testers yet — a direct link must
     match the hub view, same as the Learning block above. Owner /
     system sessions keep access for testing. Keep this list in sync
     with window.HIDDEN_GAMES in games-hub: releasing a game means
     deleting its slug in BOTH places. */
  var HIDDEN_SLUGS = { 'sailboat-slalom':1,'wrestling-bout':1,'canoe-rapids':1,'sumo-slam':1,'top-down-racer':1,'carnival-fps':1,'table-tennis':1,'road-crossing':1,'foosball':1,'vending-machine':1,'escape-kitchen':1,'archery':1,'fruit-slice':1,'slingshot':1,'cops-and-robbers':1,'firefighter-rescue':1 };
  function ownerSession(session) {
    try {
      if (session && String(session.role || '').toLowerCase() === 'owner') return true;
      var em = String((session && session.email) || '').trim().toLowerCase();
      if (em.indexOf('gizmo-') === 0) return true;
      var fb = firebaseSession();
      if (fb && String(fb.email || '').trim().toLowerCase().indexOf('gizmo-') === 0) return true;
    } catch (e) {}
    return false;
  }
  try {
    var __parts = String(window.location.pathname || '').replace(/^\/+|\/+$/g, '').split('/');
    var __slug = __parts[__parts.length - 1] || '';
    if (__slug === 'index.html') __slug = __parts[__parts.length - 2] || '';
    var __sess = testerSession();
    if (!__sess && firebaseSession()) __sess = { email: firebaseSession().email || '' };
    if ((LEARNING_SLUGS[__slug] && learningRestricted(__sess)) ||
        (HIDDEN_SLUGS[__slug] && !ownerSession(__sess))) {
      var __HUB = 'https://beta.holosarcade.ca/games-hub/';
      try {
        if (window.top && window.top !== window) { window.top.location.replace(__HUB); return; }
      } catch (e) {}
      window.location.replace(__HUB);
      return;
    }
  } catch (e) {}

  if (testerSession() || firebaseSession()) {
    injectNav();
    return;
  }

  var GATE = 'https://beta.holosarcade.ca/games-hub/';
  try {
    /* Hub-framed play: send the whole hub to the gate, not just the frame. */
    if (window.top && window.top !== window) { window.top.location.replace(GATE); return; }
  } catch (e) { /* cross-origin frame: fall through to a self-redirect */ }
  try { window.location.replace(GATE); } catch (e) {}

  /* GATE-NAV-2026-11-24: minimal Back + Report pills on a standalone
     game page. Only when this page is the top window (never inside the
     hub iframe — the hub already has its own nav and player bar). */
  function injectNav() {
    if (window.__holoGateNav) return;
    try {
      if (window.top && window.top !== window) return; /* framed: hub nav owns it */
    } catch (e) { return; /* cross-origin frame: do not inject */ }
    window.__holoGateNav = true;
    function slugOf() {
      try {
        var p = String(window.location.pathname || '').replace(/^\/+|\/+$/g, '');
        var parts = p.split('/');
        var last = parts[parts.length - 1] || '';
        if (last === 'index.html') last = parts[parts.length - 2] || '';
        return last || 'games-hub';
      } catch (e) { return 'games-hub'; }
    }
    function build() {
      if (!document.body || document.getElementById('holo-gate-nav')) return;
      var slug = slugOf();
      var css = document.createElement('style');
      css.id = 'holo-gate-nav-css';
      css.textContent = '.holo-gate-nav{position:fixed;top:8px;left:8px;right:8px;z-index:9999;'
        + 'display:flex;justify-content:space-between;align-items:flex-start;pointer-events:none;'
        + 'font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}'
        + '.holo-gate-nav a{pointer-events:auto;display:inline-flex;align-items:center;gap:6px;'
        + 'height:34px;padding:0 12px;border-radius:999px;background:rgba(26,16,51,.88) !important;'
        + 'color:#fff !important;border:2px solid #7c5cff !important;text-decoration:none !important;'
        + 'font-weight:700 !important;font-size:13px !important;line-height:1 !important;'
        + 'box-shadow:0 2px 10px rgba(0,0,0,.35);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}'
        + '.holo-gate-nav a:hover{background:rgba(60,30,110,.95) !important}'
        + '@media (max-width:380px){.holo-gate-nav a{font-size:12px !important;padding:0 9px !important;height:32px !important}}';
      (document.head || document.documentElement).appendChild(css);
      var nav = document.createElement('div');
      nav.id = 'holo-gate-nav';
      nav.className = 'holo-gate-nav';
      var back = document.createElement('a');
      back.href = 'https://beta.holosarcade.ca/games-hub/';
      back.textContent = '\u2039 Back to Arcade';
      back.setAttribute('aria-label', 'Back to Holo\'s Arcade');
      var report = document.createElement('a');
      report.href = 'https://beta.holosarcade.ca/games-hub/?report=' + encodeURIComponent(slug);
      report.textContent = 'Report';
      report.setAttribute('aria-label', 'Report a problem with this game');
      nav.appendChild(back);
      nav.appendChild(report);
      document.body.appendChild(nav);
    }
    if (document.body) build();
    else if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', build);
    } else {
      /* Body not parsed yet but document already interactive: retry shortly. */
      setTimeout(build, 50);
    }
  }
})();
/* FIT-LAYER-2026-12-25 (Holo: "apps fit to size/resolution/device",
   push yes Dec 25): shared responsive fit for every game page that
   loads gate-guard.js. Append to shared/gate-guard.js as a second
   IIFE so auth/nav above is untouched. Conservative by design:
   - never clips tall games (no forced overflow:hidden on body;
     tall/learning games keep vertical scroll until classified)
   - no global box-sizing reset, no body width constraint
   - fit off switch: localStorage 'holos-arcade-fit' = 'off'
     (START-menu setting writes it; layer only reads) */
(function () {
  'use strict';
  if (window.__holoFitLayer) return;
  window.__holoFitLayer = true;
  try {
    if (localStorage.getItem('holos-arcade-fit') === 'off') return;
  } catch (e) {}

  /* Viewport: ensure viewport-fit=cover so safe-area insets work
     (14 old-template games lack it). */
  try {
    var meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      (document.head || document.documentElement).appendChild(meta);
    } else if (!/viewport-fit/.test(meta.content || '')) {
      meta.content = (meta.content || 'width=device-width, initial-scale=1') + ', viewport-fit=cover';
    }
  } catch (e) {}

  function inject() {
    if (document.getElementById('holo-fit-css')) return;
    var css = document.createElement('style');
    css.id = 'holo-fit-css';
    css.textContent =
      /* No sideways scroll, ever (fit standard rule 1) */
      'html,body{overflow-x:clip !important;max-width:100%}'
      + 'img,video,canvas,svg{max-width:100%}'
      + 'body{overscroll-behavior-y:none}'
      /* Canvas play: dragging must not scroll the page */
      + 'canvas{touch-action:none}'
      /* Safe areas: gate nav pills below notch, clear of edges */
      + '.holo-gate-nav{top:calc(8px + env(safe-area-inset-top,0px)) !important;'
      + 'left:calc(8px + env(safe-area-inset-left,0px)) !important;'
      + 'right:calc(8px + env(safe-area-inset-right,0px)) !important}'
      /* Popups fit smallest phone, scroll inside, x stays visible */
      + '[role="dialog"],.modal,.popup{max-height:92dvh;max-width:96vw}'
      /* Landscape phone: compact titles so play area keeps height */
      + '@media (max-height:500px) and (orientation:landscape){'
      + 'h1{font-size:clamp(18px,4.5vh,28px) !important;margin:.2em 0 !important}'
      + 'h2{font-size:clamp(15px,3.5vh,22px) !important;margin:.2em 0 !important}}'
      /* Desktop blue side panels (standing rule): painted on html,
         behind game content, never intercept taps */
      + '@media (min-width:1200px){'
      + 'html::before,html::after{content:"";position:fixed;top:0;bottom:0;'
      + 'width:calc((100vw - 1100px)/2);z-index:0;pointer-events:none;'
      + 'background:linear-gradient(180deg,#0b2a6b,#123a8f 55%,#0b2a6b)}'
      + 'html::before{left:0}html::after{right:0}}';
    (document.head || document.documentElement).appendChild(css);
    document.documentElement.classList.add('holo-fit');
  }
  if (document.head) inject();
  else document.addEventListener('DOMContentLoaded', inject);
})();
/* DUCK-EGG-2026-12-25 (Holo: "duck button as hidden easter egg, tap reveals
   Duck Watch" + "same spot every wizard/template, looks like design choice"):
   shared layer in gate-guard.js so every game template gets it identically.
   Spot: top-right corner of the game-start wizard/menu (mascot mark, part of
   the design); pages with no wizard get the same duck fixed bottom-left.
   Tap reveals a Duck Watch card with a large Watch button to the hub Daily
   slot. December clips only (Regina dates, same release days as the hub);
   outside Dec 9-31 nothing is injected. Signed-in pages only reach here
   in practice (guard above redirects signed-out), and the card links to
   the signed-in hub, so no clip is exposed signed-out. */
(function () {
  'use strict';
  if (window.__holoDuckEgg) return;
  window.__holoDuckEgg = true;
  var CLIPS = [
    {n:1,day:9,title:'The Front Door',poster:'clip1-front-door-day9-poster.jpg'},
    {n:2,day:12,title:'The Present Disguise',poster:'clip2-present-disguise-day12-poster.jpg'},
    {n:3,day:15,title:'The Ice Slide',poster:'clip3-ice-slide-day15-poster.jpg'},
    {n:4,day:18,title:'Flight School',poster:'clip4-flight-school-day18-poster.jpg'},
    {n:5,day:21,title:'The Lights',poster:'clip5-the-lights-day21-poster.jpg'},
    {n:6,day:24,title:'The Chimney (first try)',poster:'clip6-chimney-first-try-day24-poster.jpg'},
    {n:7,day:25,title:'He\u2019s In!',finale:true,poster:'finale-hes-in-day25-poster.jpg'}
  ];
  function reginaToday(){
    try{
      var p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Regina',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date());
      var g=function(k){return +p.find(function(x){return x.type===k;}).value;};
      return {y:g('year'),m:g('month'),d:g('day')};
    }catch(e){var n=new Date();return{y:n.getFullYear(),m:n.getMonth()+1,d:n.getDate()};}
  }
  var t=reginaToday();
  if(t.m!==12||t.d<9)return;
  var latest=null;
  CLIPS.forEach(function(c){if(t.d>=c.day)latest=c;});
  if(!latest)return;
  var DUCK='<svg viewBox="0 0 16 13" aria-hidden="true" style="width:30px;height:24px;shape-rendering:crispEdges;display:block">'
    +'<rect x="0" y="7" width="2" height="1" fill="#ffd43b"/><rect x="1" y="8" width="2" height="1" fill="#ffd43b"/>'
    +'<rect x="10" y="2" width="3" height="1" fill="#ffd43b"/><rect x="9" y="3" width="5" height="3" fill="#ffd43b"/>'
    +'<rect x="10" y="6" width="3" height="2" fill="#ffd43b"/><rect x="11" y="4" width="1" height="1" fill="#140b33"/>'
    +'<rect x="14" y="4" width="2" height="1" fill="#ff922b"/><rect x="13" y="5" width="2" height="1" fill="#f76707"/>'
    +'<rect x="2" y="8" width="11" height="3" fill="#ffd43b"/><rect x="3" y="11" width="9" height="1" fill="#ffe066"/>'
    +'<rect x="4" y="9" width="4" height="1" fill="#fab005"/><rect x="3" y="12" width="10" height="1" fill="#8b5cff"/></svg>';
  function build(){
    if(!document.body||document.getElementById('holo-duck-egg'))return;
    var css=document.createElement('style');css.id='holo-duck-egg-css';
    css.textContent=
      '#holo-duck-egg{width:48px;height:48px;min-width:48px;border-radius:12px;border:2px solid rgba(139,92,255,.75);'
      +'background:rgba(16,8,40,.82);display:grid;place-items:center;cursor:pointer;padding:0;z-index:60;'
      +'box-shadow:0 2px 10px rgba(0,0,0,.35);opacity:.92}'
      +'#holo-duck-egg:hover,#holo-duck-egg:focus-visible{opacity:1;border-color:#ffd43b;outline:3px solid #ffd43b;outline-offset:2px}'
      +'.holo-duck-egg-fixed{position:fixed;left:calc(10px + env(safe-area-inset-left,0px));'
      +'bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:9998}'
      +'.holo-duck-egg-inmenu{position:absolute;top:10px;right:10px}'
      +'#holo-duck-watch-card{position:fixed;left:calc(10px + env(safe-area-inset-left,0px));'
      +'bottom:calc(66px + env(safe-area-inset-bottom,0px));z-index:9999;width:min(340px,calc(100vw - 20px));'
      +'background:linear-gradient(160deg,#0e2f1d,#2a0d2e);border:3px solid #39d353;border-radius:14px;color:#fff;'
      +'padding:12px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.55)}'
      +'#holo-duck-watch-card[hidden]{display:none!important}'
      +'#holo-duck-watch-card img{width:100%;aspect-ratio:16/9;object-fit:cover;border:2px solid #fff;border-radius:9px;display:block;background:#030805}'
      +'#holo-duck-watch-card .dw-kicker{font-size:12px;font-weight:800;letter-spacing:1.5px;color:#8fe3a0;margin-top:10px}'
      +'#holo-duck-watch-card .dw-title{font-size:24px;font-weight:900;line-height:1.15;margin:2px 0 4px}'
      +'#holo-duck-watch-card .dw-sub{font-size:15px;color:#d9ffe2;margin:0 0 10px}'
      +'#holo-duck-watch-card .dw-watch{display:flex;align-items:center;justify-content:center;min-height:60px;'
      +'background:linear-gradient(180deg,#d92b2b,#8f1717);border:3px solid #fff;border-radius:10px;color:#fff;'
      +'font-size:20px;font-weight:900;text-decoration:none}'
      +'#holo-duck-watch-card .dw-close{position:absolute;top:6px;right:6px;width:44px;height:44px;border-radius:10px;'
      +'border:2px solid #fff;background:rgba(10,6,32,.85);color:#fff;font-size:20px;font-weight:900;cursor:pointer}';
    (document.head||document.documentElement).appendChild(css);
    var btn=document.createElement('button');
    btn.type='button';btn.id='holo-duck-egg';btn.innerHTML=DUCK;
    btn.setAttribute('aria-label','Tap the duck');
    btn.setAttribute('aria-expanded','false');
    btn.title='Quack!';
    var card=document.createElement('div');
    card.id='holo-duck-watch-card';card.hidden=true;
    card.setAttribute('role','dialog');card.setAttribute('aria-label','Duck Watch');
    var label=latest.finale?'Finale':'Clip '+latest.n;
    card.innerHTML='<button type="button" class="dw-close" aria-label="Close Duck Watch">\u00d7</button>'
      +'<img src="https://beta.holosarcade.ca/games-hub/assets/duck-clips/'+latest.poster+'" alt="">'
      +'<div class="dw-kicker">DUCK WATCH \u00b7 DEC '+latest.day+'</div>'
      +'<div class="dw-title">The duck tries to get in</div>'
      +'<p class="dw-sub">'+label+' \u2014 '+latest.title+'</p>'
      +'<a class="dw-watch" href="https://beta.holosarcade.ca/games-hub/#daily">\u25b6 Watch Duck Watch</a>';
    document.body.appendChild(card);
    function toggle(open){
      card.hidden=!open;
      btn.setAttribute('aria-expanded',open?'true':'false');
      window.__holoDuckWatchRevealed=!!open;
      if(open){var w=card.querySelector('.dw-watch');if(w)w.focus();}
    }
    btn.addEventListener('click',function(){toggle(card.hidden);});
    card.querySelector('.dw-close').addEventListener('click',function(){toggle(false);btn.focus();});
    document.addEventListener('keydown',function(e){
      if(e.key==='Escape'&&!card.hidden)toggle(false);
    });
    /* Same spot every wizard/template: top-right corner of the start
       menu/wizard when one exists (mascot mark in the design), else
       fixed bottom-left corner of the page. */
    function place(){
      var menus=document.querySelectorAll('[role="dialog"],.modal,.popup,.start-menu,.game-menu,#startMenu,.menu-panel');
      for(var i=0;i<menus.length;i++){
        var m=menus[i];
        if(m.id==='holo-duck-watch-card')continue;
        var r=m.getBoundingClientRect();
        if(r.width>=220&&r.height>=160){
          try{if(getComputedStyle(m).position==='static')m.style.position='relative';}catch(e){}
          btn.className='holo-duck-egg-inmenu';
          m.appendChild(btn);
          return true;
        }
      }
      return false;
    }
    if(!place()){
      btn.className='holo-duck-egg-fixed';
      document.body.appendChild(btn);
      /* Wizard may be built after load: move the egg into its corner
         when it appears, so the spot stays the same everywhere. */
      try{
        var mo=new MutationObserver(function(){if(place())mo.disconnect();});
        mo.observe(document.body,{childList:true,subtree:true});
        setTimeout(function(){mo.disconnect();},15000);
      }catch(e){}
    }
  }
  if(document.body)build();
  else document.addEventListener('DOMContentLoaded',build);
})();
