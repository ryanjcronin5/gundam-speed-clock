(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Config
  // ---------------------------------------------------------------------------
  const COLORS = {
    blue: '#2563eb', red: '#dc2626', green: '#16a34a', amber: '#d97706',
    purple: '#7c3aed', teal: '#0d9488', pink: '#db2777', slate: '#475569',
  };
  const MAX_PHASES = 8;
  const MAX_SECONDS = 99 * 60 + 59;
  const STEP_SECONDS = 5;
  const MAX_MATCH_MINUTES = 180;
  const TAP_LOCK_MS = 400;      // ignore taps right after a tap (stops double-taps skipping a phase)
  const TIMEOUT_LOCK_MS = 700;  // ignore taps right after an auto-advance
  const NOTICE_MS = 1800;

  const DEFAULT_SETTINGS = {
    phases: [
      { name: 'Start / Draw / Resource', seconds: 30 },
      { name: 'Main', seconds: 120 },
      { name: 'End', seconds: 15 },
    ],
    players: [
      { name: 'Player 1', color: 'blue' },  // bottom (phone owner)
      { name: 'Player 2', color: 'red' },   // top (opposite)
    ],
    sound: true,
    vibrate: true,
    warnAt: 10,
    bestOf: 1,
    matchLimit: 0, // minutes, 0 = off
  };

  const BUILTIN_PRESETS = [
    { name: 'Standard', builtin: true, phases: [['Start / Draw / Resource', 30], ['Main', 120], ['End', 15]] },
    { name: 'Blitz', builtin: true, phases: [['Start / Draw / Resource', 20], ['Main', 60], ['End', 10]] },
    { name: 'Relaxed', builtin: true, phases: [['Start / Draw / Resource', 45], ['Main', 180], ['End', 20]] },
  ].map(p => ({ ...p, phases: p.phases.map(([name, seconds]) => ({ name, seconds })) }));

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  const $ = sel => document.querySelector(sel);
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const clampSec = n => clamp(Math.round(Number(n) || 0), 0, MAX_SECONDS);
  const pad2 = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* private mode etc. */ }
    },
  };

  function fmtSec(sec) {
    return Math.floor(sec / 60) + ':' + pad2(sec % 60);
  }

  /** Durations for stats / match clock: m:ss or h:mm:ss. */
  function fmtDur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${pad2(m)}:${pad2(s % 60)}` : `${m}:${pad2(s % 60)}`;
  }

  /** Phase clock display: m:ss, or s.t (tenths) under 10 seconds. */
  function fmtClock(ms) {
    ms = Math.max(0, ms);
    const tenths = Math.ceil(ms / 100);
    if (tenths < 100) return (tenths / 10).toFixed(1);
    return fmtSec(Math.ceil(ms / 1000));
  }

  /** Accepts "1:30", "90" (seconds) or "130" (microwave style = 1:30). */
  function parseTime(str) {
    str = String(str).trim();
    if (!str) return null;
    if (str.includes(':')) {
      const [m, s] = str.split(':');
      const mi = parseInt(m || '0', 10), si = parseInt(s || '0', 10);
      if (Number.isNaN(mi) || Number.isNaN(si)) return null;
      return clampSec(mi * 60 + si);
    }
    const d = str.replace(/\D/g, '');
    if (!d) return null;
    if (d.length <= 2) return clampSec(parseInt(d, 10));
    return clampSec(parseInt(d.slice(0, -2), 10) * 60 + parseInt(d.slice(-2), 10));
  }

  function sanitizePhases(list) {
    if (!Array.isArray(list) || !list.length) return null;
    return list.slice(0, MAX_PHASES).map(p => ({
      name: String(p?.name ?? 'Phase').slice(0, 32),
      seconds: clampSec(p?.seconds),
    }));
  }

  function sanitizeSettings(s) {
    const d = structuredClone(DEFAULT_SETTINGS);
    if (!s || typeof s !== 'object') return d;
    d.phases = sanitizePhases(s.phases) || d.phases;
    if (Array.isArray(s.players) && s.players.length === 2) {
      d.players = s.players.map((p, i) => ({
        name: String(p?.name ?? d.players[i].name).slice(0, 20),
        color: COLORS[p?.color] ? p.color : d.players[i].color,
      }));
    }
    if (typeof s.sound === 'boolean') d.sound = s.sound;
    if (typeof s.vibrate === 'boolean') d.vibrate = s.vibrate;
    if (Number.isFinite(s.warnAt)) d.warnAt = clamp(Math.round(s.warnAt), 0, 60);
    if ([1, 3, 5].includes(s.bestOf)) d.bestOf = s.bestOf;
    if (Number.isFinite(s.matchLimit)) d.matchLimit = clamp(Math.round(s.matchLimit), 0, MAX_MATCH_MINUTES);
    return d;
  }

  const phaseLabel = (p, i) => p.name.trim() || `Phase ${i + 1}`;
  const playerLabel = i => settings.players[i].name.trim() || `Player ${i + 1}`;
  const playerColor = i => COLORS[settings.players[i].color];

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let settings = sanitizeSettings(store.get('gsc.settings', null));
  let presets = (store.get('gsc.presets', []) || [])
    .filter(p => p && typeof p.name === 'string' && sanitizePhases(p.phases))
    .map(p => ({ name: p.name.slice(0, 24), phases: sanitizePhases(p.phases) }));

  const saveSettings = () => store.set('gsc.settings', settings);
  const savePresets = () => store.set('gsc.presets', presets);

  const els = {
    setup: $('#setup'),
    clock: $('#clock'),
    summary: $('#summary'),
    phaseList: $('#phase-list'),
    addPhase: $('#add-phase'),
    playerList: $('#player-list'),
    presetList: $('#preset-list'),
    presetForm: $('#preset-form'),
    presetName: $('#preset-name'),
    bestOf: $('#bestof'),
    limitStepper: $('#limit-stepper'),
    limitValue: $('#limit-value'),
    optSound: $('#opt-sound'),
    optVibrate: $('#opt-vibrate'),
    warnStepper: $('#warn-stepper'),
    warnValue: $('#warn-value'),
    go: $('#go'),
    goError: $('#go-error'),
    turnLabel: $('#turn-label'),
    matchInfo: $('#match-info'),
    btnExit: $('#btn-exit'),
    btnUndo: $('#btn-undo'),
    btnPause: $('#btn-pause'),
    btnFinish: $('#btn-finish'),
    confirm: $('#confirm'),
    confirmMsg: $('#confirm-msg'),
    confirmYes: $('#confirm-yes'),
    confirmNo: $('#confirm-no'),
    result: $('#result'),
    resultMsg: $('#result-msg'),
    resultWins: [...document.querySelectorAll('#result .btn.win')],
    sumKicker: $('#sum-kicker'),
    sumTitle: $('#sum-title'),
    sumScore: $('#sum-score'),
    sumClock: $('#sum-clock'),
    sumStatsTitle: $('#sum-stats-title'),
    sumMeta: $('#sum-meta'),
    sumStats: $('#sum-stats'),
    sumGamesCard: $('#sum-games-card'),
    sumGames: $('#sum-games'),
    sumNext: $('#sum-next'),
    sumDone: $('#sum-done'),
  };

  const halves = [0, 1].map(i => {
    const root = els.clock.querySelector(`.half[data-player="${i}"]`);
    return {
      root,
      player: root.querySelector('.h-player'),
      phase: root.querySelector('.h-phase'),
      time: root.querySelector('.h-time'),
      dots: root.querySelector('.h-dots'),
      hint: root.querySelector('.h-hint'),
    };
  });

  const dialogOpen = () => !els.confirm.hidden || !els.result.hidden;

  // ---------------------------------------------------------------------------
  // Hold-to-repeat for +/- buttons
  // ---------------------------------------------------------------------------
  function bindRepeat(container, selector, fn) {
    let holdTimer = 0, repTimer = 0, repeated = false;
    const stop = () => { clearTimeout(holdTimer); clearInterval(repTimer); };
    container.addEventListener('pointerdown', e => {
      const btn = e.target.closest(selector);
      if (!btn) return;
      repeated = false;
      stop();
      holdTimer = setTimeout(() => {
        repeated = true;
        fn(btn);
        repTimer = setInterval(() => fn(btn), 80);
      }, 450);
    });
    ['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, stop));
    container.addEventListener('pointerleave', stop);
    container.addEventListener('contextmenu', e => { if (e.target.closest(selector)) e.preventDefault(); });
    container.addEventListener('click', e => {
      const btn = e.target.closest(selector);
      if (!btn) return;
      if (repeated) { repeated = false; return; }
      fn(btn);
    });
  }

  // ---------------------------------------------------------------------------
  // Setup screen
  // ---------------------------------------------------------------------------
  function renderPhases() {
    const n = settings.phases.length;
    els.phaseList.innerHTML = settings.phases.map((p, i) => `
      <li class="phase${p.seconds === 0 ? ' skipped' : ''}" data-index="${i}">
        <div class="phase-top">
          <span class="phase-num">${i + 1}</span>
          <input type="text" class="phase-name" value="${esc(p.name)}" maxlength="32" placeholder="Phase ${i + 1}" aria-label="Phase ${i + 1} name" autocomplete="off">
          <button type="button" class="icon-btn" data-act="remove" ${n === 1 ? 'disabled' : ''} aria-label="Remove">&#10005;</button>
        </div>
        <div class="stepper">
          <div class="reorder">
            <button type="button" class="icon-btn" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">&#9650;</button>
            <button type="button" class="icon-btn" data-act="down" ${i === n - 1 ? 'disabled' : ''} aria-label="Move down">&#9660;</button>
          </div>
          <button type="button" class="step" data-delta="-${STEP_SECONDS}" aria-label="Less time">&minus;</button>
          <input type="text" class="time-input" inputmode="numeric" value="${fmtSec(p.seconds)}" aria-label="Phase ${i + 1} time" autocomplete="off">
          <button type="button" class="step" data-delta="${STEP_SECONDS}" aria-label="More time">+</button>
        </div>
      </li>`).join('');
    els.addPhase.hidden = n >= MAX_PHASES;
    validate();
  }

  function updatePhaseTime(i) {
    const li = els.phaseList.querySelector(`.phase[data-index="${i}"]`);
    if (!li) return;
    li.querySelector('.time-input').value = fmtSec(settings.phases[i].seconds);
    li.classList.toggle('skipped', settings.phases[i].seconds === 0);
    validate();
  }

  function renderPlayers() {
    els.playerList.innerHTML = settings.players.map((p, i) => `
      <div class="player" data-index="${i}">
        <span class="player-label">${i === 0 ? 'Bottom (you)' : 'Top (opponent)'}</span>
        <input type="text" class="player-name" value="${esc(p.name)}" maxlength="20" placeholder="Player ${i + 1}" autocomplete="off">
        <div class="swatches">
          ${Object.entries(COLORS).map(([key, hex]) => `
            <button type="button" class="swatch" data-color="${key}" style="background:${hex}"
              aria-label="${key}" aria-pressed="${p.color === key}"></button>`).join('')}
        </div>
      </div>`).join('');
  }

  function renderPresets() {
    const all = [...BUILTIN_PRESETS, ...presets.map((p, i) => ({ ...p, userIndex: i }))];
    els.presetList.innerHTML = all.map((p, i) => `
      <div class="preset">
        <div class="preset-info">
          <div class="preset-name">${esc(p.name)}</div>
          <div class="preset-times">${p.phases.map(ph => fmtSec(ph.seconds)).join(' · ')}</div>
        </div>
        <button type="button" class="btn" data-load="${i}">Load</button>
        ${p.builtin ? '' : `<button type="button" class="icon-btn" data-del="${p.userIndex}" aria-label="Delete preset">&#10005;</button>`}
      </div>`).join('');
    els.presetList._all = all;
  }

  function renderOptions() {
    els.optSound.checked = settings.sound;
    els.optVibrate.checked = settings.vibrate;
    els.warnValue.textContent = settings.warnAt ? `${settings.warnAt}s` : 'Off';
    els.limitValue.textContent = settings.matchLimit ? `${settings.matchLimit} min` : 'Off';
    els.bestOf.querySelectorAll('[data-bestof]').forEach(b =>
      b.setAttribute('aria-pressed', String(+b.dataset.bestof === settings.bestOf)));
  }

  function validate() {
    const ok = settings.phases.some(p => p.seconds > 0);
    els.go.disabled = !ok;
    els.goError.hidden = ok;
    return ok;
  }

  function renderSetup() {
    renderPhases();
    renderPlayers();
    renderPresets();
    renderOptions();
  }

  // Phase list events
  els.phaseList.addEventListener('input', e => {
    const li = e.target.closest('.phase');
    if (!li || !e.target.classList.contains('phase-name')) return;
    settings.phases[+li.dataset.index].name = e.target.value.slice(0, 32);
    saveSettings();
  });
  els.phaseList.addEventListener('focusin', e => {
    if (e.target.classList.contains('time-input')) e.target.select();
  });
  els.phaseList.addEventListener('change', e => {
    const li = e.target.closest('.phase');
    if (!li || !e.target.classList.contains('time-input')) return;
    const i = +li.dataset.index;
    const sec = parseTime(e.target.value);
    if (sec !== null) settings.phases[i].seconds = sec;
    updatePhaseTime(i);
    saveSettings();
  });
  els.phaseList.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input')) e.target.blur();
  });
  els.phaseList.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const i = +btn.closest('.phase').dataset.index;
    const list = settings.phases;
    if (btn.dataset.act === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
    else if (btn.dataset.act === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
    else if (btn.dataset.act === 'remove' && list.length > 1) list.splice(i, 1);
    else return;
    saveSettings();
    renderPhases();
  });
  bindRepeat(els.phaseList, '.step', btn => {
    const li = btn.closest('.phase');
    if (!li) return;
    const i = +li.dataset.index;
    const p = settings.phases[i];
    if (!p) return;
    const delta = +btn.dataset.delta;
    // snap to the step grid so odd values (e.g. 0:37) land on round numbers
    const next = delta > 0
      ? Math.floor(p.seconds / STEP_SECONDS) * STEP_SECONDS + STEP_SECONDS
      : Math.ceil(p.seconds / STEP_SECONDS) * STEP_SECONDS - STEP_SECONDS;
    p.seconds = clampSec(next);
    updatePhaseTime(i);
    saveSettings();
  });

  els.addPhase.addEventListener('click', () => {
    if (settings.phases.length >= MAX_PHASES) return;
    settings.phases.push({ name: `Phase ${settings.phases.length + 1}`, seconds: 30 });
    saveSettings();
    renderPhases();
  });

  // Player events
  els.playerList.addEventListener('input', e => {
    const box = e.target.closest('.player');
    if (!box || !e.target.classList.contains('player-name')) return;
    settings.players[+box.dataset.index].name = e.target.value.slice(0, 20);
    saveSettings();
  });
  els.playerList.addEventListener('click', e => {
    const sw = e.target.closest('.swatch');
    if (!sw) return;
    const i = +sw.closest('.player').dataset.index;
    settings.players[i].color = sw.dataset.color;
    saveSettings();
    renderPlayers();
  });

  // Preset events
  els.presetList.addEventListener('click', async e => {
    const all = els.presetList._all || [];
    const load = e.target.closest('[data-load]');
    const del = e.target.closest('[data-del]');
    if (load) {
      const p = all[+load.dataset.load];
      if (!p) return;
      settings.phases = structuredClone(p.phases);
      saveSettings();
      renderPhases();
      flashButton(load, 'Loaded');
    } else if (del) {
      const i = +del.dataset.del;
      if (!presets[i]) return;
      if (await confirmDialog(`Delete preset "${presets[i].name}"?`, 'Delete')) {
        presets.splice(i, 1);
        savePresets();
        renderPresets();
      }
    }
  });
  els.presetForm.addEventListener('submit', e => {
    e.preventDefault();
    const name = els.presetName.value.trim().slice(0, 24) || `Preset ${presets.length + 1}`;
    const existing = presets.findIndex(p => p.name.toLowerCase() === name.toLowerCase());
    const entry = { name, phases: structuredClone(settings.phases) };
    if (existing >= 0) presets[existing] = entry; else presets.push(entry);
    savePresets();
    els.presetName.value = '';
    els.presetName.blur();
    renderPresets();
  });

  function flashButton(btn, text) {
    const old = btn.textContent;
    btn.textContent = text;
    btn.disabled = true;
    setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 900);
  }

  // Match + options
  els.bestOf.addEventListener('click', e => {
    const b = e.target.closest('[data-bestof]');
    if (!b) return;
    settings.bestOf = +b.dataset.bestof;
    saveSettings();
    renderOptions();
  });
  bindRepeat(els.limitStepper, '.step', btn => {
    settings.matchLimit = clamp(settings.matchLimit + +btn.dataset.delta, 0, MAX_MATCH_MINUTES);
    saveSettings();
    renderOptions();
  });
  els.optSound.addEventListener('change', () => { settings.sound = els.optSound.checked; saveSettings(); });
  els.optVibrate.addEventListener('change', () => { settings.vibrate = els.optVibrate.checked; saveSettings(); });
  bindRepeat(els.warnStepper, '.step', btn => {
    settings.warnAt = clamp(settings.warnAt + +btn.dataset.delta, 0, 60);
    saveSettings();
    renderOptions();
  });

  // ---------------------------------------------------------------------------
  // Dialogs
  // ---------------------------------------------------------------------------
  let confirmResolve = null;
  function confirmDialog(msg, okLabel = 'OK') {
    if (confirmResolve) confirmResolve(false);
    els.confirmMsg.textContent = msg;
    els.confirmYes.textContent = okLabel;
    els.confirm.hidden = false;
    return new Promise(res => { confirmResolve = res; });
  }
  function closeConfirm(result) {
    els.confirm.hidden = true;
    const r = confirmResolve;
    confirmResolve = null;
    if (r) r(result);
  }
  els.confirmYes.addEventListener('click', () => closeConfirm(true));
  els.confirmNo.addEventListener('click', () => closeConfirm(false));
  els.confirm.addEventListener('click', e => { if (e.target === els.confirm) closeConfirm(false); });

  /** Asks who won. Resolves to 0, 1, 'draw', 'restart' or 'cancel'. */
  let resultResolve = null;
  function resultDialog() {
    if (resultResolve) resultResolve('cancel');
    els.resultMsg.textContent = isMatch() ? `Who won game ${match.games.length + 1}?` : 'Who won?';
    els.resultWins.forEach((b, i) => {
      b.textContent = playerLabel(i);
      b.style.background = playerColor(i);
    });
    els.result.hidden = false;
    return new Promise(res => { resultResolve = res; });
  }
  function closeResult(value) {
    els.result.hidden = true;
    const r = resultResolve;
    resultResolve = null;
    if (r) r(value);
  }
  els.result.addEventListener('click', e => {
    const b = e.target.closest('[data-win]');
    if (b) {
      const v = b.dataset.win;
      closeResult(v === '0' || v === '1' ? +v : v);
    } else if (e.target === els.result) {
      closeResult('cancel');
    }
  });

  // ---------------------------------------------------------------------------
  // Sound, vibration, wake lock
  // ---------------------------------------------------------------------------
  let audioCtx = null;
  function initAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch { audioCtx = null; }
  }
  function tone(freq, dur, { vol = 0.18, type = 'sine', delay = 0 } = {}) {
    if (!settings.sound || !audioCtx) return;
    try {
      const t = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(vol, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    } catch { /* ignore */ }
  }
  const sfx = {
    tap: () => tone(1100, 0.05, { vol: 0.12 }),
    pass: () => { tone(700, 0.08); tone(1050, 0.12, { delay: 0.08 }); },
    warn: () => { tone(880, 0.12); tone(880, 0.12, { delay: 0.18 }); },
    tick: () => tone(660, 0.06, { vol: 0.14 }),
    timeout: () => { tone(330, 0.35, { type: 'square', vol: 0.12 }); tone(247, 0.45, { type: 'square', vol: 0.12, delay: 0.3 }); },
    matchTime: () => [0, 0.25, 0.5].forEach(d => tone(988, 0.18, { type: 'square', vol: 0.12, delay: d })),
    gameOver: () => { tone(523, 0.12); tone(659, 0.12, { delay: 0.12 }); tone(784, 0.25, { delay: 0.24 }); },
  };
  function vibrate(pattern) {
    if (settings.vibrate && navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch { /* ignore */ }
    }
  }

  let wakeLock = null;
  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { wakeLock = null; }
  }
  function releaseWakeLock() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  const isStandalone = () =>
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: standalone)').matches;

  async function enterFullscreen() {
    if (isStandalone()) return;
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      }
      await screen.orientation?.lock?.('portrait');
    } catch { /* not supported / denied – fine */ }
  }
  function exitFullscreen() {
    try { screen.orientation?.unlock?.(); } catch { /* ignore */ }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Match (a series of games, with an optional overall time limit)
  // ---------------------------------------------------------------------------
  let match = null;

  function newMatch() {
    match = {
      bestOf: settings.bestOf,
      limitMs: settings.matchLimit * 60000,
      wins: [0, 0],
      games: [],
      startedAt: null,     // match clock starts when the first player of game 1 is picked
      pausedTotal: 0,
      pausedSince: null,
      timeUpAlerted: false,
    };
  }

  const isMatch = () => !!match && match.bestOf > 1;
  const winsNeeded = () => Math.ceil(match.bestOf / 2);
  const matchWinner = () => (isMatch() ? match.wins.findIndex(w => w >= winsNeeded()) : -1);

  function matchElapsed(now = performance.now()) {
    if (!match || match.startedAt === null) return 0;
    const pausedNow = match.pausedSince !== null ? now - match.pausedSince : 0;
    return now - match.startedAt - match.pausedTotal - pausedNow;
  }

  /** The match clock stops only while the game is paused; it keeps running between games. */
  function matchPause(on, now = performance.now()) {
    if (!match || match.startedAt === null) return;
    if (on && match.pausedSince === null) match.pausedSince = now;
    else if (!on && match.pausedSince !== null) {
      match.pausedTotal += now - match.pausedSince;
      match.pausedSince = null;
    }
  }

  function checkMatchTime(now) {
    if (!match || !match.limitMs || match.timeUpAlerted || match.startedAt === null) return;
    if (matchElapsed(now) >= match.limitMs) {
      match.timeUpAlerted = true;
      sfx.matchTime();
      vibrate([400, 150, 400]);
    }
  }

  /** "42:10" while time remains, "Time +1:12" in overtime, '' when there is no limit. */
  function matchClockText(now) {
    if (!match || !match.limitMs) return '';
    const left = match.limitMs - matchElapsed(now);
    return left > 0 ? fmtDur(Math.ceil(left / 1000) * 1000) : `Time +${fmtDur(-left)}`;
  }
  const matchOvertime = now => !!match && !!match.limitMs && matchElapsed(now) >= match.limitMs;

  // ---------------------------------------------------------------------------
  // Game
  // ---------------------------------------------------------------------------
  let game = null;
  let rafId = 0;
  let summaryTimer = 0;

  function newGame() {
    const phases = settings.phases
      .map((p, i) => ({ name: phaseLabel(p, i), ms: p.seconds * 1000 }))
      .filter(p => p.ms > 0);
    game = {
      phases,
      active: null,        // null = choosing who goes first
      first: null,         // who went first (rounds tick over when it's their turn again)
      phaseIdx: 0,
      remaining: phases[0].ms,
      turn: 1,
      round: 1,
      paused: false,
      history: [],
      lastTick: performance.now(),
      lockUntil: 0,
      warned: false,
      lastTickSec: null,
      notice: null,        // { player, text, until }
      stats: {
        used: [0, 0],      // ms each player's clock ran
        turns: [[], []],   // completed turn lengths (ms) per player
        timeouts: [0, 0],  // phases that ran out per player
        curTurnMs: 0,
      },
    };
  }

  const snapshot = () => ({
    active: game.active,
    first: game.first,
    phaseIdx: game.phaseIdx,
    remaining: game.remaining,
    turn: game.turn,
    round: game.round,
    stats: structuredClone(game.stats),
  });

  function warnMs() { return settings.warnAt * 1000; }
  function phaseWarns() {
    // Only warn on phases longer than the warning window, otherwise the whole phase would pulse.
    return warnMs() > 0 && game.phases[game.phaseIdx].ms > warnMs();
  }

  function showScreen(name) {
    ['setup', 'clock', 'summary'].forEach(n => { els[n].hidden = n !== name; });
    document.body.style.overflow = name === 'clock' ? 'hidden' : '';
    if (name !== 'summary') clearInterval(summaryTimer);
    window.scrollTo(0, 0);
  }

  function startMatch() {
    if (!validate()) return;
    initAudio();
    newMatch();
    history.pushState({ clock: true }, '');
    enterFullscreen();
    requestWakeLock();
    startGame();
  }

  function startGame() {
    newGame();
    matchPause(false);
    els.clock.classList.remove('paused');
    showScreen('clock');
    applyPlayerColors();
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
    render();
  }

  function leaveToSetup() {
    cancelAnimationFrame(rafId);
    clearInterval(summaryTimer);
    game = null;
    match = null;
    els.clock.classList.remove('paused');
    showScreen('setup');
    releaseWakeLock();
    exitFullscreen();
    if (history.state && history.state.clock) history.back();
  }

  function applyPlayerColors() {
    halves.forEach((h, i) => h.root.style.setProperty('--pc', playerColor(i)));
  }

  /** Move to the next phase, or pass the turn after the last phase. */
  function advance(fromTimeout) {
    const now = performance.now();
    const finished = game.phases[game.phaseIdx];
    const prevPlayer = game.active;
    const st = game.stats;
    let passed = false;

    if (fromTimeout) st.timeouts[prevPlayer]++;

    if (game.phaseIdx < game.phases.length - 1) {
      game.phaseIdx++;
    } else {
      st.turns[prevPlayer].push(st.curTurnMs);
      st.curTurnMs = 0;
      game.active = 1 - game.active;
      game.phaseIdx = 0;
      game.turn++;
      if (game.active === game.first) game.round++;
      passed = true;
    }
    game.remaining = game.phases[game.phaseIdx].ms;
    game.warned = false;
    game.lastTickSec = null;

    if (fromTimeout) {
      sfx.timeout();
      vibrate([180, 80, 180]);
      game.notice = {
        player: game.active,
        text: passed ? `${playerLabel(prevPlayer)} ran out of time` : `${finished.name} timed out`,
        until: now + NOTICE_MS,
      };
    } else {
      game.notice = null;
      if (passed) { sfx.pass(); vibrate([30, 40, 30]); } else { sfx.tap(); vibrate(25); }
    }
    flashHalf(game.active);
  }

  function flashHalf(i) {
    const el = halves[i].root;
    el.classList.remove('flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('flash');
  }

  function onHalfTap(player) {
    if (!game || dialogOpen()) return;
    const now = performance.now();
    initAudio();
    requestWakeLock();

    if (game.paused) {
      setPaused(false);
      game.lockUntil = now + 300;
      return;
    }
    update(now);                 // bank time used so far (may auto-advance + set a lock)
    if (now < game.lockUntil) return;

    if (game.active === null) {
      game.history.push(snapshot());
      game.active = player;
      game.first = player;
      game.round = 1;
      game.lastTick = now;
      game.lockUntil = now + TAP_LOCK_MS;
      if (match.startedAt === null) match.startedAt = now;
      sfx.pass();
      vibrate(40);
      flashHalf(player);
      render();
      return;
    }
    if (player !== game.active) return;

    game.history.push(snapshot());
    if (game.history.length > 300) game.history.shift();
    advance(false);
    game.lockUntil = now + TAP_LOCK_MS;
    render();
  }

  function undo() {
    if (!game || !game.history.length) return;
    const s = game.history.pop();
    Object.assign(game, s);
    game.lastTick = performance.now();
    game.lockUntil = game.lastTick + TAP_LOCK_MS;
    game.notice = null;
    game.warned = phaseWarns() ? game.remaining <= warnMs() : false;
    game.lastTickSec = null;
    sfx.tap();
    vibrate(20);
    render();
  }

  function setPaused(paused) {
    if (!game || game.paused === paused) return;
    const now = performance.now();
    if (paused) update(now);
    else game.lastTick = now;
    game.paused = paused;
    matchPause(paused, now);
    els.clock.classList.toggle('paused', paused);
    els.btnPause.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
    render();
  }

  /** Advance the clock to `now`, auto-advancing through any timed-out phases. */
  function update(now) {
    if (game.active !== null && !game.paused) {
      const dt = now - game.lastTick;
      game.stats.used[game.active] += dt;
      game.stats.curTurnMs += dt;
      game.remaining -= dt;
      let guard = 0;
      while (game.remaining <= 0 && guard++ < 500) {
        const overflow = -game.remaining;
        advance(true);
        game.remaining -= overflow;
        game.lockUntil = now + TIMEOUT_LOCK_MS;
      }

      if (phaseWarns() && !game.warned && game.remaining <= warnMs()) {
        game.warned = true;
        sfx.warn();
        vibrate(90);
      }
      const sec = Math.ceil(game.remaining / 1000);
      if (sec >= 1 && sec <= 3 && sec !== game.lastTickSec && game.phases[game.phaseIdx].ms > 3000) {
        game.lastTickSec = sec;
        sfx.tick();
      }
    }
    game.lastTick = now;
    checkMatchTime(now);
  }

  function loop() {
    if (!game) return;
    update(performance.now());
    render();
    rafId = requestAnimationFrame(loop);
  }

  /** winner: 0, 1 or null for a draw. */
  function finishGame(winner) {
    const now = performance.now();
    const st = game.stats;
    if (game.active !== null && st.curTurnMs > 0) st.turns[game.active].push(st.curTurnMs);
    const record = {
      n: match.games.length + 1,
      winner,
      rounds: game.first === null ? 0 : game.round,
      stats: st,
    };
    match.games.push(record);
    if (winner !== null) match.wins[winner]++;

    cancelAnimationFrame(rafId);
    game = null;
    els.clock.classList.remove('paused');
    matchPause(false, now);
    sfx.gameOver();
    vibrate([60, 60, 60]);
    showSummary(record);
  }

  // ---------------------------------------------------------------------------
  // Rendering (writes only when something changed)
  // ---------------------------------------------------------------------------
  function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
  function setClass(el, cls, on) { if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on); }

  function renderDots(h, idx, show) {
    const n = game.phases.length;
    if (h.dots.childElementCount !== n) {
      h.dots.innerHTML = '<span></span>'.repeat(n);
    }
    [...h.dots.children].forEach((d, i) => {
      setClass(d, 'done', show && i < idx);
      setClass(d, 'now', show && i === idx);
    });
  }

  function render() {
    if (!game) return;
    const now = performance.now();
    const choosing = game.active === null;
    const warnOn = phaseWarns() && game.remaining <= warnMs();

    halves.forEach((h, i) => {
      const isActive = game.active === i;
      setClass(h.root, 'choose', choosing);
      setClass(h.root, 'active', isActive);
      setClass(h.root, 'waiting', !choosing && !isActive);
      setClass(h.root, 'warn', isActive && warnOn && !game.paused);
      setText(h.player, playerLabel(i));

      const notice = game.notice && game.notice.player === i && now < game.notice.until ? game.notice.text : null;
      setClass(h.root, 'timeout', !!notice);

      if (choosing) {
        setText(h.phase, 'Going first?');
        setText(h.time, fmtClock(game.phases[0].ms));
        setText(h.hint, 'Tap your half to start');
        renderDots(h, 0, false);
      } else if (isActive) {
        const last = game.phaseIdx === game.phases.length - 1;
        setText(h.phase, game.phases[game.phaseIdx].name);
        setText(h.time, fmtClock(game.remaining));
        setText(h.hint, notice || (last ? 'Tap to end turn' : `Tap → ${game.phases[game.phaseIdx + 1].name}`));
        renderDots(h, game.phaseIdx, true);
      } else {
        setText(h.phase, 'Waiting');
        setText(h.time, fmtClock(game.phases[0].ms));
        setText(h.hint, '');
        renderDots(h, 0, false);
      }
    });

    setText(els.turnLabel, choosing ? 'Who goes first?' : `Round ${game.round}`);

    const info = [];
    if (isMatch()) info.push(`Game ${match.games.length + 1} · ${match.wins[0]}–${match.wins[1]}`);
    const mc = matchClockText(now);
    if (mc) info.push(mc);
    setText(els.matchInfo, info.join(' · '));
    els.matchInfo.hidden = info.length === 0;
    setClass(els.matchInfo, 'over', matchOvertime(now));

    els.btnUndo.disabled = game.history.length === 0;
  }

  // ---------------------------------------------------------------------------
  // Summary screen
  // ---------------------------------------------------------------------------
  const sum = a => a.reduce((x, y) => x + y, 0);

  function showSummary(record) {
    showScreen('summary');
    renderSummary(record);
    const tick = () => {
      const now = performance.now();
      checkMatchTime(now);
      renderSummaryClock(now);
    };
    tick();
    clearInterval(summaryTimer);
    summaryTimer = setInterval(tick, 250);
  }

  function renderSummaryClock(now) {
    if (!match || !match.limitMs) { setText(els.sumClock, ''); return; }
    const over = matchOvertime(now);
    setText(els.sumClock, over ? `Match time over · ${matchClockText(now)}` : `Match time left ${matchClockText(now)}`);
    setClass(els.sumClock, 'over', over);
  }

  function renderSummary(record) {
    const mw = matchWinner();
    const st = record.stats;

    if (isMatch()) {
      els.sumKicker.textContent = mw >= 0 ? `Match over · best of ${match.bestOf}` : `Game ${record.n} · best of ${match.bestOf}`;
      els.sumTitle.textContent = mw >= 0
        ? `${playerLabel(mw)} wins the match`
        : record.winner === null ? `Game ${record.n} drawn` : `${playerLabel(record.winner)} wins game ${record.n}`;
      els.sumScore.textContent = `${playerLabel(0)}  ${match.wins[0]} – ${match.wins[1]}  ${playerLabel(1)}`;
    } else {
      els.sumKicker.textContent = 'Game over';
      els.sumTitle.textContent = record.winner === null ? 'Draw' : `${playerLabel(record.winner)} wins`;
      els.sumScore.textContent = '';
    }

    els.sumStatsTitle.textContent = isMatch() ? `Game ${record.n}` : 'This game';
    els.sumMeta.textContent = `${record.rounds} round${record.rounds === 1 ? '' : 's'} · ${fmtDur(sum(st.used))} played`;

    const avg = i => (st.turns[i].length ? fmtDur(sum(st.turns[i]) / st.turns[i].length) : '–');
    const longest = i => (st.turns[i].length ? fmtDur(Math.max(...st.turns[i])) : '–');
    const rows = [
      ['Time used', i => fmtDur(st.used[i])],
      ['Turns', i => String(st.turns[i].length)],
      ['Avg turn', avg],
      ['Longest turn', longest],
      ['Timeouts', i => String(st.timeouts[i])],
    ];
    els.sumStats.innerHTML = `
      <colgroup><col class="label"><col><col></colgroup>
      <thead><tr><th></th>${[0, 1].map(i =>
        `<th><span class="dot" style="background:${playerColor(i)}"></span>${esc(playerLabel(i))}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([label, f]) => `<tr><th>${label}</th><td>${f(0)}</td><td>${f(1)}</td></tr>`).join('')}</tbody>`;

    els.sumGamesCard.hidden = !isMatch();
    if (isMatch()) {
      els.sumGames.innerHTML = match.games.map(g => `
        <li>
          <span class="g-num">Game ${g.n}</span>
          <span class="g-res">${g.winner === null ? 'Draw' : `${g.winner !== null ? `<span class="dot" style="background:${playerColor(g.winner)}"></span>` : ''}${esc(playerLabel(g.winner))}`}</span>
          <span class="g-meta">${g.rounds} rds · ${fmtDur(sum(g.stats.used))}</span>
        </li>`).join('');
    }

    if (!isMatch()) {
      els.sumNext.textContent = 'Play again';
      els.sumDone.textContent = 'Back to setup';
    } else if (mw >= 0) {
      els.sumNext.textContent = 'New match';
      els.sumDone.textContent = 'Back to setup';
    } else {
      els.sumNext.textContent = `Start game ${match.games.length + 1}`;
      els.sumDone.textContent = 'End match';
    }
  }

  els.sumNext.addEventListener('click', () => {
    if (!match) return;
    initAudio();
    requestWakeLock();
    if (!isMatch() || matchWinner() >= 0) newMatch();
    startGame();
  });
  els.sumDone.addEventListener('click', async () => {
    if (isMatch() && matchWinner() < 0) {
      if (!(await confirmDialog('End this match and go back to setup?', 'End match'))) return;
    }
    leaveToSetup();
  });

  // ---------------------------------------------------------------------------
  // Clock events
  // ---------------------------------------------------------------------------
  halves.forEach((h, i) => {
    h.root.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      onHalfTap(i);
    });
    h.root.addEventListener('contextmenu', e => e.preventDefault());
  });

  els.btnPause.addEventListener('click', () => game && setPaused(!game.paused));
  els.btnUndo.addEventListener('click', undo);

  async function askThenRun(msg, okLabel, fn) {
    if (!game) return;
    const wasRunning = !game.paused;
    setPaused(true);
    if (await confirmDialog(msg, okLabel)) fn();
    else if (wasRunning && game) setPaused(false);
  }

  const exitMessage = () => (isMatch() ? 'End this match and go back to setup?' : 'End this game and go back to setup?');

  els.btnExit.addEventListener('click', () => askThenRun(exitMessage(), 'End', leaveToSetup));

  els.btnFinish.addEventListener('click', async () => {
    if (!game || dialogOpen()) return;
    const wasRunning = !game.paused;
    setPaused(true);
    const r = await resultDialog();
    if (!game) return;
    if (r === 0 || r === 1) finishGame(r);
    else if (r === 'draw') finishGame(null);
    else if (r === 'restart') {
      if (await confirmDialog('Restart this game from the beginning? It won’t count as a result.', 'Restart')) startGame();
      else if (wasRunning && game) setPaused(false);
    } else if (wasRunning) setPaused(false);
  });

  // Android back button / gesture: ask instead of leaving the match.
  window.addEventListener('popstate', () => {
    if (!match) return;
    history.pushState({ clock: true }, '');
    if (dialogOpen()) return;
    if (game) askThenRun(exitMessage(), 'End', leaveToSetup);
    else els.sumDone.click();
  });

  document.addEventListener('visibilitychange', () => {
    if (!match) return;
    if (document.visibilityState === 'hidden') {
      if (game && game.active !== null) setPaused(true);
    } else {
      requestWakeLock();
    }
  });

  // Space / Enter on a keyboard taps the active half (handy when testing on a computer).
  document.addEventListener('keydown', e => {
    if (!game || dialogOpen()) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onHalfTap(game.active === null ? 0 : game.active);
    } else if (e.key === 'p') {
      setPaused(!game.paused);
    }
  });

  els.go.addEventListener('click', startMatch);

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  renderSetup();

  setupUpdates();

  // ---------------------------------------------------------------------------
  // Offline + updates
  // ---------------------------------------------------------------------------
  function setupUpdates() {
    const sw = navigator.serviceWorker;
    const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!sw || !secure) return;

    const banner = $('#update-banner');
    const button = $('#update-btn');
    let reg = null;
    let waiting = null;
    let userAskedToUpdate = false;

    // The banner lives on the setup screen, so it can never interrupt a game.
    const offer = worker => {
      if (!worker || !sw.controller) return; // first install: nothing to update from
      waiting = worker;
      banner.hidden = false;
    };

    const watch = r => {
      reg = r;
      if (r.waiting) offer(r.waiting);
      r.addEventListener('updatefound', () => {
        const w = r.installing;
        if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
      });
    };

    button.addEventListener('click', () => {
      if (!waiting) { location.reload(); return; }
      userAskedToUpdate = true;
      button.disabled = true;
      button.textContent = 'Updating…';
      waiting.postMessage({ type: 'SKIP_WAITING' });
      setTimeout(() => location.reload(), 4000); // fallback if the switch-over event never arrives
    });

    let reloading = false;
    sw.addEventListener('controllerchange', () => {
      if (!userAskedToUpdate || reloading) return;
      reloading = true;
      location.reload();
    });

    // Android usually resumes the app instead of relaunching it, so check for updates on resume too.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && reg && !match) reg.update().catch(() => {});
    });

    window.addEventListener('load', () => sw.register('sw.js').then(watch).catch(() => {}));
  }
})();
