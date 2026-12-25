/* ============================================================
   HOLO SHARED CONTROLS — Layer A+C (pilot 2026-12-25)
   Canonical ready-push home: shared/controls.js (+ controls.css)

   ONE control scheme in every game:
     Move (up/down/left/right) · Action · Action2 ·
     Pause · Back · Fullscreen
   across touch, mouse, keyboard (Arrows + WASD, Space, X,
   P, Esc, F) and gamepad (left stick / D-pad, A, X/RB,
   Start, B). Remap, sensitivity, deadzone, left-handed,
   big buttons, hold-vs-tap — saved per player in
   localStorage. 56px+ floating buttons, auto-hide,
   fit/no-scroll with an off switch, fullscreen opt-in.
   Settings live in the START menu (openSettings() /
   mountSettings(el)) — never as an in-game settings button.

   HOW A GAME WIRES IN (2 lines + config, like gamepad.js):
     <link rel="stylesheet" href="../shared/controls.css">
     <script src="../shared/controls.js"></script>
     <script>
       HoloControls.init({
         game: 'dungeon-crawler',
         labels: { action:'Wait', action2:'Rules' },
         keys: { up:'ArrowUp', down:'ArrowDown', left:'ArrowLeft',
                 right:'ArrowRight', action:'Space' },
         onAction: function (e) { ... }   // optional adapter
       });
     </script>
   `keys` = the synthetic KeyboardEvents the game already
   listens for, so most games need NO logic changes. Games
   that need more (aim nudge, tube cursor) use onAction /
   the 'holo-controls' CustomEvent: {action, pressed, repeat,
   source, axis:{x,y}, settings}. Realtime games MUST pass
   onPause/onResume to actually stop their loop — the pause
   overlay alone only blocks this layer's input.

   This layer REPLACES shared/gamepad.js in a game: remove
   the HoloGamepad.bind() lines when adopting, or controller
   presses will fire twice. No controller / no Gamepad API /
   no localStorage = safe no-op for that input path.
   ============================================================ */
(function () {
  'use strict';
  if (window.HoloControls) return;

  var ACTIONS = ['up', 'down', 'left', 'right', 'action', 'action2',
                 'pause', 'back', 'fullscreen'];
  var MOVE = { up: 1, down: 1, left: 1, right: 1 };
  var LABELS = { up: 'Move up', down: 'Move down', left: 'Move left',
    right: 'Move right', action: 'Action', action2: 'Action 2',
    pause: 'Pause', back: 'Back', fullscreen: 'Fullscreen' };
  var DISPLAY = { fullscreen: 'Full' };  // short button caption; aria keeps full name
  var ICONS = { up: '▲', down: '▼', left: '◀', right: '▶',
    action: '●', action2: '◆', pause: '⏸', back: '↩', fullscreen: '⛶' };
  // Default keyboard map (KeyboardEvent.code). Remap replaces a list.
  var DEFAULT_KEYS = {
    up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'],
    left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'],
    action: ['Space'], action2: ['KeyX'],
    pause: ['KeyP'], back: ['Escape'], fullscreen: ['KeyF']
  };
  // Standard gamepad indices: A action, B back, X/RB action2,
  // Start pause, Back/Select fullscreen, D-pad 12-15, stick 0/1.
  var PAD_BUTTONS = { action: [0], back: [1], action2: [2, 5],
                      pause: [9], fullscreen: [8] };
  var PAD_DPAD = { up: 12, down: 13, left: 14, right: 15 };
  var STORE_PREFIX = 'holos-arcade-controls:v1:';

  function defaults() {
    return {
      keys: JSON.parse(JSON.stringify(DEFAULT_KEYS)),
      sensitivity: 1,        // 0.5–2: repeat rate + stick/aim speed
      deadzone: 0.25,        // 0–0.5: gamepad stick
      leftHanded: false,
      bigButtons: false,
      holdMode: 'hold',      // 'hold' = repeat while held, 'tap' = one step per press
      autoHide: true,
      showTouch: 'auto',     // 'auto' | 'always' | 'never'
      fitToScreen: true
    };
  }

  var cfg = null;            // init() config
  var settings = defaults();
  var playerId = 'guest';
  var state = {};            // action -> {pressed, source, since, nextRepeat}
  var axis = { x: 0, y: 0 }; // analog move vector -1..1 (stick / drag)
  var rootEl = null, pauseEl = null, settingsEl = null;
  var btnEls = {};
  var paused = false, settingsOpen = false, capturing = null;
  var idleTimer = null, rafId = null, padPrev = {}, stickDir = {};
  var inputHandlers = [];
  ACTIONS.forEach(function (a) { state[a] = { pressed: false }; });

  /* ---------- storage (per player) ---------- */
  function storeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function resolvePlayer() {
    if (cfg && cfg.player) return String(cfg.player);
    var keys = ['holos-arcade-code-name', 'holos-arcade-player',
                'holos-arcade-controls-player'];
    for (var i = 0; i < keys.length; i++) {
      var v = storeGet(keys[i]);
      if (v) return v;
    }
    return 'guest';
  }
  function loadSettings() {
    settings = defaults();
    try {
      var raw = storeGet(STORE_PREFIX + playerId);
      if (raw) {
        var saved = JSON.parse(raw), d = defaults();
        for (var k in d) if (saved[k] !== undefined) settings[k] = saved[k];
        if (!settings.keys) settings.keys = d.keys;
        ACTIONS.forEach(function (a) {
          if (!Array.isArray(settings.keys[a]) || !settings.keys[a].length)
            settings.keys[a] = d.keys[a];
        });
      }
    } catch (e) { settings = defaults(); }
    clampSettings();
  }
  function clampSettings() {
    settings.sensitivity = Math.min(2, Math.max(0.5, +settings.sensitivity || 1));
    settings.deadzone = Math.min(0.5, Math.max(0, +settings.deadzone || 0));
    if (settings.holdMode !== 'tap') settings.holdMode = 'hold';
    if (['auto', 'always', 'never'].indexOf(settings.showTouch) < 0)
      settings.showTouch = 'auto';
  }
  function saveSettings() {
    clampSettings();
    storeSet(STORE_PREFIX + playerId, JSON.stringify(settings));
    storeSet('holos-arcade-controls-player', playerId);
  }

  /* ---------- event dispatch ---------- */
  function deriveKey(code) {
    if (code === 'Space') return ' ';
    if (code === 'Escape') return 'Escape';
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    return code;
  }
  function dispatchSynthetic(action, pressed) {
    if (!cfg || !cfg.keys || !cfg.keys[action]) return;
    var code = cfg.keys[action];
    try {
      var ev = new KeyboardEvent(pressed ? 'keydown' : 'keyup', {
        key: deriveKey(code), code: code,
        bubbles: true, cancelable: true, composed: true
      });
      ev.__holoControls = true;   // our own keyboard handler ignores these
      document.dispatchEvent(ev);
    } catch (e) {}
  }
  function emit(action, pressed, repeat, source) {
    var detail = { action: action, pressed: pressed, repeat: !!repeat,
      source: source || '', axis: { x: axis.x, y: axis.y },
      game: cfg ? cfg.game : '', player: playerId };
    inputHandlers.forEach(function (fn) { try { fn(detail); } catch (e) {} });
    if (cfg && typeof cfg.onAction === 'function') {
      try { cfg.onAction(detail); } catch (e) {}
    }
    try {
      document.dispatchEvent(new CustomEvent('holo-controls',
        { detail: detail, bubbles: true }));
    } catch (e) {}
  }

  /* ---------- core press/release ---------- */
  function press(action, source) {
    wake();
    if (settingsOpen) return;
    if (paused && action !== 'pause' && action !== 'back') return;
    var st = state[action];
    if (st.pressed) return;
    st.pressed = true; st.source = source;
    st.since = performance.now();
    st.nextRepeat = st.since + 380;      // hold-repeat delay
    paintButton(action, true);
    if (action === 'pause') { togglePause(); emit(action, true, false, source); return; }
    if (action === 'fullscreen') { toggleFullscreen(); emit(action, true, false, source); return; }
    if (action === 'back') { doBack(source); emit(action, true, false, source); return; }
    dispatchSynthetic(action, true);
    emit(action, true, false, source);
  }
  function release(action, source) {
    var st = state[action];
    if (!st.pressed) return;
    st.pressed = false;
    paintButton(action, false);
    if (MOVE[action] || action === 'action' || action === 'action2') {
      dispatchSynthetic(action, false);
      emit(action, false, false, source);
    }
  }
  function releaseAll(source) {
    ACTIONS.forEach(function (a) { release(a, source); });
    axis.x = 0; axis.y = 0;
  }
  // Hold-vs-tap repeat engine, driven by the rAF loop.
  function tickRepeats(now) {
    if (paused || settingsOpen || settings.holdMode !== 'hold') return;
    var interval = 150 / settings.sensitivity;
    ACTIONS.forEach(function (a) {
      var st = state[a];
      var repeatable = MOVE[a] || (cfg && cfg.repeatAction &&
                                   (a === 'action' || a === 'action2'));
      if (st.pressed && repeatable && now >= st.nextRepeat) {
        st.nextRepeat = now + interval;
        dispatchSynthetic(a, true);
        emit(a, true, true, st.source);
      }
    });
  }

  /* ---------- pause / back / fullscreen ---------- */
  function togglePause(force) {
    var next = (typeof force === 'boolean') ? force : !paused;
    if (next === paused) return;
    paused = next;
    if (pauseEl) pauseEl.classList.toggle('hc-open', paused);
    if (paused) {
      ACTIONS.forEach(function (a) {
        if (a !== 'pause' && state[a].pressed) release(a, 'pause');
      });
      if (cfg && cfg.onPause) try { cfg.onPause(); } catch (e) {}
      var b = pauseEl && pauseEl.querySelector('.hc-main-btn');
      if (b) b.focus({ preventScroll: true });
    } else if (cfg && cfg.onResume) try { cfg.onResume(); } catch (e) {}
    wake();
  }
  function doBack(source) {
    if (settingsOpen) { closeSettings(); return; }
    if (paused) { togglePause(false); return; }
    if (cfg && typeof cfg.onBack === 'function') {
      if (cfg.onBack() === false) return;  // adapter handled it / stay
      return;
    }
    dispatchSynthetic('back', true);
    dispatchSynthetic('back', false);
    var url = (cfg && cfg.backUrl) || '../games-hub/';
    if (url) window.location.href = url;
  }
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (document.documentElement.requestFullscreen)
        document.documentElement.requestFullscreen();
    } catch (e) {}
  }

  /* ---------- floating buttons ---------- */
  function labelFor(action) {
    return (cfg && cfg.labels && cfg.labels[action]) || LABELS[action];
  }
  function makeButton(action, cls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'hc-btn ' + (cls || '');
    b.setAttribute('aria-label', labelFor(action));
    b.dataset.hcAction = action;
    b.innerHTML = '<span aria-hidden="true">' + ICONS[action] + '</span>' +
      (MOVE[action] ? '' : '<small>' + (DISPLAY[action] || labelFor(action)) + '</small>');
    b.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      try { b.setPointerCapture(e.pointerId); } catch (err) {}
      press(action, e.pointerType || 'pointer');
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) {
      b.addEventListener(t, function () { release(action, 'pointer'); });
    });
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btnEls[action] = b;
    return b;
  }
  function paintButton(action, on) {
    if (btnEls[action]) btnEls[action].classList.toggle('hc-pressed', !!on);
  }
  function buildRoot() {
    rootEl = document.createElement('div');
    rootEl.className = 'hc-root';
    rootEl.setAttribute('aria-label', 'Game controls');

    var move = document.createElement('div');
    move.className = 'hc-cluster hc-move';
    ['up', 'left', 'right', 'down'].forEach(function (a) {
      move.appendChild(makeButton(a, 'hc-' + a));
    });
    var centre = document.createElement('div');
    centre.className = 'hc-centre'; centre.textContent = 'MOVE';
    centre.setAttribute('aria-hidden', 'true');
    move.appendChild(centre);
    // Dragging across the pad gives an analog vector (aim games).
    move.addEventListener('pointermove', function (e) {
      if (!e.buttons) return;
      var r = move.getBoundingClientRect();
      axis.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
      axis.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
    });

    var actions = document.createElement('div');
    actions.className = 'hc-cluster hc-actions';
    actions.appendChild(makeButton('action2', 'hc-action2'));
    actions.appendChild(makeButton('action', 'hc-action'));

    var top = document.createElement('div');
    top.className = 'hc-cluster hc-top';
    ['pause', 'back', 'fullscreen'].forEach(function (a) {
      top.appendChild(makeButton(a, 'hc-top-btn'));
    });

    rootEl.appendChild(move); rootEl.appendChild(actions); rootEl.appendChild(top);
    document.body.appendChild(rootEl);
  }
  function touchWanted() {
    if (settings.showTouch === 'always') return true;
    if (settings.showTouch === 'never') return false;
    return !!(window.matchMedia &&
      window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window;
  }
  function applySettings() {
    var h = document.documentElement;
    h.classList.toggle('hc-big', !!settings.bigButtons);
    h.classList.toggle('hc-lefty', !!settings.leftHanded);
    h.classList.toggle('hc-fit', !!settings.fitToScreen && !(cfg && cfg.fit === false));
    if (rootEl) rootEl.classList.toggle('hc-hidden', !touchWanted());
    wake();
  }
  function wake() {
    if (!rootEl) return;
    rootEl.classList.remove('hc-idle');
    if (idleTimer) clearTimeout(idleTimer);
    if (settings.autoHide && !paused && !settingsOpen) {
      idleTimer = setTimeout(function () {
        if (rootEl) rootEl.classList.add('hc-idle');
      }, 3500);
    }
  }

  /* ---------- keyboard ---------- */
  function actionForCode(code) {
    for (var i = 0; i < ACTIONS.length; i++) {
      if (settings.keys[ACTIONS[i]].indexOf(code) >= 0) return ACTIONS[i];
    }
    return null;
  }
  function isFormField(e) {
    var t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' ||
                 t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  function onKeyDown(e) {
    if (e.__holoControls) return;
    if (capturing) { captureKey(e); return; }
    if (isFormField(e)) return;
    if (settingsOpen) {
      if (e.code === 'Escape') { e.preventDefault(); closeSettings(); }
      return;
    }
    var action = actionForCode(e.code);
    if (!action) return;
    // Esc closes pause first (doBack handles it); arrows/space never scroll.
    e.preventDefault();
    if (e.repeat) return;   // our hold engine owns repeat rate
    press(action, 'keyboard');
  }
  function onKeyUp(e) {
    if (e.__holoControls || isFormField(e)) return;
    var action = actionForCode(e.code);
    if (action) release(action, 'keyboard');
  }

  /* ---------- gamepad ---------- */
  function padPressed(pad, idx) {
    var b = pad && pad.buttons && pad.buttons[idx];
    return !!b && (!!b.pressed || (b.value || 0) > 0.5);
  }
  function pollPad() {
    var pad = null;
    try {
      var pads = navigator.getGamepads ? navigator.getGamepads() : [];
      var want = (cfg && typeof cfg.gamepadIndex === 'number') ? cfg.gamepadIndex : 0;
      pad = pads && pads[want] && pads[want].connected ? pads[want] : null;
      if (!pad && pads) for (var i = 0; i < pads.length; i++)
        if (pads[i] && pads[i].connected) { pad = pads[i]; break; }
    } catch (e) {}
    if (!pad) {
      Object.keys(padPrev).forEach(function (a) {
        if (padPrev[a]) { padPrev[a] = false; release(a, 'gamepad'); }
      });
      stickDir = {};
      return;
    }
    // Stick: radial deadzone, then sensitivity-scaled axis.
    var ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
    var mag = Math.hypot(ax, ay), dz = settings.deadzone;
    if (mag > dz) {
      var scaled = Math.min(1, (mag - dz) / (1 - dz)) * settings.sensitivity;
      axis.x = Math.max(-1, Math.min(1, ax / mag * scaled));
      axis.y = Math.max(-1, Math.min(1, ay / mag * scaled));
    } else if (!Object.keys(state).some(function (a) {
      return MOVE[a] && state[a].pressed && state[a].source === 'pointer';
    })) { axis.x = 0; axis.y = 0; }
    var want = {
      up: padPressed(pad, PAD_DPAD.up) || axis.y < -0.45,
      down: padPressed(pad, PAD_DPAD.down) || axis.y > 0.45,
      left: padPressed(pad, PAD_DPAD.left) || axis.x < -0.45,
      right: padPressed(pad, PAD_DPAD.right) || axis.x > 0.45
    };
    ['action', 'action2', 'pause', 'back', 'fullscreen'].forEach(function (a) {
      want[a] = PAD_BUTTONS[a].some(function (i) { return padPressed(pad, i); });
    });
    ACTIONS.forEach(function (a) {
      if (want[a] && !padPrev[a]) press(a, 'gamepad');
      if (!want[a] && padPrev[a]) release(a, 'gamepad');
      padPrev[a] = !!want[a];
    });
  }
  function loop(now) {
    pollPad();
    tickRepeats(now || performance.now());
    rafId = requestAnimationFrame(loop);
  }
  // Watchdog: rAF stalls in hidden iframes / headless / background
  // tabs. Polling is edge-detected and repeat is time-guarded, so a
  // 50ms interval alongside rAF is harmless and keeps input alive.
  var watchdogId = null;
  function startWatchdog() {
    if (watchdogId) return;
    watchdogId = setInterval(function () {
      pollPad();
      tickRepeats(performance.now());
    }, 50);
  }

  /* ---------- pause overlay ---------- */
  function buildPause() {
    pauseEl = document.createElement('div');
    pauseEl.className = 'hc-overlay';
    pauseEl.setAttribute('role', 'dialog');
    pauseEl.setAttribute('aria-label', 'Paused');
    pauseEl.innerHTML =
      '<div class="hc-panel"><h2>⏸ Paused</h2>' +
      '<p class="hc-sub">Take a breath. Your game is waiting.</p>' +
      '<div class="hc-actions-row">' +
      '<button type="button" class="hc-main-btn" data-hc="resume">▶ Resume</button>' +
      '<button type="button" class="hc-plain-btn" data-hc="back">↩ Back to the Arcade</button>' +
      '</div><p class="hc-note">Controls settings live in the game\'s START menu. ' +
      'Press P or Start to resume.</p></div>';
    pauseEl.querySelector('[data-hc="resume"]').addEventListener('click',
      function () { togglePause(false); });
    pauseEl.querySelector('[data-hc="back"]').addEventListener('click',
      function () { togglePause(false); doBack('pause'); });
    document.body.appendChild(pauseEl);
  }

  /* ---------- settings panel (START menu) ---------- */
  function keyName(code) {
    return code.replace(/^Key/, '').replace(/^Digit/, '')
      .replace('ArrowUp', '↑').replace('ArrowDown', '↓')
      .replace('ArrowLeft', '←').replace('ArrowRight', '→')
      .replace('Space', 'Space').replace('Escape', 'Esc');
  }
  function settingsHTML() {
    var rows = ACTIONS.map(function (a) {
      return '<div class="hc-row"><span>' + ICONS[a] + ' ' + labelFor(a) +
        '</span><button type="button" class="hc-key-btn" data-hc-remap="' + a +
        '">' + settings.keys[a].map(keyName).join(' / ') + '</button></div>';
    }).join('');
    return '<div class="hc-panel" role="dialog" aria-label="Controls settings">' +
      '<h2>🎮 Controls</h2>' +
      '<p class="hc-sub">Same controls in every game. Tap a key button, ' +
      'then press the new key. Saved for this player on this device.</p>' +
      '<div class="hc-row"><span>Player<small>Settings are saved per player.</small></span>' +
      '<input type="text" data-hc="player" maxlength="24" value="' +
      playerId.replace(/"/g, '&quot;') + '" aria-label="Player name"></div>' +
      rows +
      '<div class="hc-row"><span>Sensitivity<small>Move repeat + stick speed.</small></span>' +
      '<input type="range" data-hc="sensitivity" min="0.5" max="2" step="0.1" value="' +
      settings.sensitivity + '"><span class="hc-val" data-hc-val="sensitivity">' +
      (+settings.sensitivity).toFixed(1) + '×</span></div>' +
      '<div class="hc-row"><span>Stick deadzone<small>How far the stick moves before it counts.</small></span>' +
      '<input type="range" data-hc="deadzone" min="0" max="0.5" step="0.05" value="' +
      settings.deadzone + '"><span class="hc-val" data-hc-val="deadzone">' +
      (+settings.deadzone).toFixed(2) + '</span></div>' +
      '<div class="hc-row"><span>Hold or tap<small>Hold repeats Move; tap is one step per press.</small></span>' +
      '<select data-hc="holdMode"><option value="hold"' +
      (settings.holdMode === 'hold' ? ' selected' : '') + '>Hold to repeat</option>' +
      '<option value="tap"' + (settings.holdMode === 'tap' ? ' selected' : '') +
      '>Tap per step</option></select></div>' +
      '<div class="hc-row"><span>On-screen buttons</span>' +
      '<select data-hc="showTouch">' +
      ['auto', 'always', 'never'].map(function (v) {
        return '<option value="' + v + '"' +
          (settings.showTouch === v ? ' selected' : '') + '>' +
          { auto: 'Auto (touch screens)', always: 'Always show', never: 'Never show' }[v] +
          '</option>';
      }).join('') + '</select></div>' +
      '<label class="hc-row"><span>Left-handed<small>Move pad on the right.</small></span>' +
      '<input type="checkbox" data-hc="leftHanded"' +
      (settings.leftHanded ? ' checked' : '') + '></label>' +
      '<label class="hc-row"><span>Big buttons<small>72px instead of 56px.</small></span>' +
      '<input type="checkbox" data-hc="bigButtons"' +
      (settings.bigButtons ? ' checked' : '') + '></label>' +
      '<label class="hc-row"><span>Auto-hide buttons<small>Fade after a few seconds; tap to wake.</small></span>' +
      '<input type="checkbox" data-hc="autoHide"' +
      (settings.autoHide ? ' checked' : '') + '></label>' +
      '<label class="hc-row"><span>Fit to screen<small>No scrolling while playing. Turn off if a game needs scroll.</small></span>' +
      '<input type="checkbox" data-hc="fitToScreen"' +
      (settings.fitToScreen ? ' checked' : '') + '></label>' +
      '<div class="hc-actions-row">' +
      '<button type="button" class="hc-main-btn" data-hc="done">✓ Done</button>' +
      '<button type="button" class="hc-plain-btn" data-hc="reset">Reset defaults</button>' +
      '</div>' +
      '<p class="hc-note">Controller: stick / D-pad moves, A = Action, ' +
      'X = Action 2, Start = Pause, B = Back. Fullscreen is opt-in — ' +
      'tap ⛶ or press F.</p></div>';
  }
  function wireSettings(scope, onDone) {
    scope.querySelectorAll('[data-hc-remap]').forEach(function (b) {
      b.addEventListener('click', function () {
        capturing = { action: b.dataset.hcRemap, btn: b };
        b.classList.add('hc-capturing');
        b.textContent = 'Press a key… (Esc cancels)';
        b.focus();
      });
    });
    scope.querySelectorAll('[data-hc]').forEach(function (el) {
      var name = el.dataset.hc;
      el.addEventListener('change', function () {
        if (name === 'done' || name === 'reset') return;
        if (name === 'player') {
          var v = el.value.trim() || 'guest';
          if (v !== playerId) {
            playerId = v; loadSettings(); saveSettings();
            refreshSettings(scope, onDone); applySettings();
          }
          return;
        }
        settings[name] = (el.type === 'checkbox') ? el.checked :
          (el.type === 'range' ? parseFloat(el.value) : el.value);
        saveSettings(); applySettings();
        var val = scope.querySelector('[data-hc-val="' + name + '"]');
        if (val) val.textContent = name === 'sensitivity'
          ? (+settings.sensitivity).toFixed(1) + '×'
          : (+settings.deadzone).toFixed(2);
      });
      if (el.type === 'range') el.addEventListener('input', function () {
        settings[name] = parseFloat(el.value); saveSettings();
        var val = scope.querySelector('[data-hc-val="' + name + '"]');
        if (val) val.textContent = name === 'sensitivity'
          ? (+settings.sensitivity).toFixed(1) + '×'
          : (+settings.deadzone).toFixed(2);
      });
    });
    var done = scope.querySelector('[data-hc="done"]');
    if (done) done.addEventListener('click', onDone);
    var reset = scope.querySelector('[data-hc="reset"]');
    if (reset) reset.addEventListener('click', function () {
      settings = defaults(); saveSettings(); applySettings();
      refreshSettings(scope, onDone);
    });
  }
  function refreshSettings(scope, onDone) {
    var host = scope.classList.contains('hc-overlay') ? scope : scope.parentNode;
    if (host === scope) { scope.innerHTML = settingsHTML(); wireSettings(scope, onDone); }
    else { scope.innerHTML = settingsHTML(); wireSettings(scope, onDone); }
  }
  function captureKey(e) {
    e.preventDefault();
    var cap = capturing; capturing = null;
    if (e.code !== 'Escape') {
      // A code belongs to one action: steal it from any other.
      ACTIONS.forEach(function (a) {
        settings.keys[a] = settings.keys[a].filter(function (c) { return c !== e.code; });
        if (!settings.keys[a].length) settings.keys[a] = DEFAULT_KEYS[a].slice();
      });
      settings.keys[cap.action] = [e.code];
      saveSettings();
    }
    var scope = cap.btn.closest('.hc-panel');
    if (scope && scope.parentNode) refreshSettings(scope.parentNode,
      settingsOpen ? closeSettings : function () {});
  }
  function openSettings() {
    if (!settingsEl) {
      settingsEl = document.createElement('div');
      settingsEl.className = 'hc-overlay';
      document.body.appendChild(settingsEl);
      settingsEl.addEventListener('pointerdown', function (e) {
        if (e.target === settingsEl) closeSettings();
      });
    }
    settingsEl.innerHTML = settingsHTML();
    wireSettings(settingsEl, closeSettings);
    settingsEl.classList.add('hc-open');
    settingsOpen = true;
    releaseAll('settings');
    settingsEl.scrollTop = 0;
    var panel = settingsEl.querySelector('.hc-panel');
    if (panel) panel.scrollTop = 0;
    var b = settingsEl.querySelector('[data-hc="done"]');
    if (b) b.focus({ preventScroll: true });
  }
  function closeSettings() {
    settingsOpen = false; capturing = null;
    if (settingsEl) settingsEl.classList.remove('hc-open');
    wake();
  }
  // Inline panel for a game's START menu (settings live there).
  function mountSettings(el) {
    if (!el) return false;
    el.classList.add('hc-settings-inline');
    el.innerHTML = settingsHTML();
    wireSettings(el, function () { el.innerHTML = ''; });
    return true;
  }

  /* ---------- public API ---------- */
  window.HoloControls = {
    VERSION: '1.0.0-pilot (HOLO-CONTROLS-2026-12-25)',
    init: function (config) {
      cfg = config || {};
      playerId = resolvePlayer();
      loadSettings();
      if (!rootEl) { buildRoot(); buildPause(); }
      // Refresh labels for this game.
      ACTIONS.forEach(function (a) {
        if (btnEls[a]) {
          btnEls[a].setAttribute('aria-label', labelFor(a));
          var s = btnEls[a].querySelector('small');
          if (s) s.textContent = DISPLAY[a] || labelFor(a);
        }
      });
      if (!(cfg && cfg.keepBackPill)) {
        document.querySelectorAll('a').forEach(function (a) {
          if (/Back to the Arcade/.test(a.textContent || ''))
            a.style.display = 'none';
        });
      }
      applySettings();
      if (!rafId) rafId = requestAnimationFrame(loop);
      startWatchdog();
      return true;
    },
    openSettings: openSettings,
    closeSettings: closeSettings,
    mountSettings: mountSettings,
    pause: function () { togglePause(true); },
    resume: function () { togglePause(false); },
    isPaused: function () { return paused; },
    toggleFullscreen: toggleFullscreen,
    setFit: function (on) { if (cfg) cfg.fit = !!on; applySettings(); },
    press: press, release: release,
    onInput: function (fn) { if (typeof fn === 'function') inputHandlers.push(fn); },
    settings: function () { return JSON.parse(JSON.stringify(settings)); },
    player: function () { return playerId; },
    setPlayer: function (id) {
      playerId = String(id || 'guest'); loadSettings(); saveSettings(); applySettings();
    },
    axis: function () { return { x: axis.x, y: axis.y }; },
    snapshot: function () {
      var s = { player: playerId, paused: paused, axis: { x: axis.x, y: axis.y },
                pressed: {} };
      ACTIONS.forEach(function (a) { s.pressed[a] = !!state[a].pressed; });
      return s;
    }
  };

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', function () { releaseAll('blur'); });
  document.addEventListener('pointerdown', wake, true);
})();
