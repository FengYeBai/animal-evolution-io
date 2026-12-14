(function () {
  'use strict';
  const { World, Host, TIERS, FOOD_TYPES, BUSH_SAFE_TIER, viewRadius } = window.IOGame;

  const $ = (id) => document.getElementById(id);
  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  const mini = $('minimap');
  const mctx = mini.getContext('2d');
  const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';

  let W = 0, H = 0, DPR = 1;
  let conn = null;
  let mode = null; // 'online' | 'solo'
  let worldInfo = null;
  let me = null;
  let myId = null;
  let alive = false;
  let ents = new Map();
  let foods = [];
  let lb = null;
  const cam = { x: 2000, y: 2000, scale: 1 };
  const input = { a: 0, m: 0, b: false, lastSent: 0, dirty: true };
  const joy = { id: null, ox: 0, oy: 0, x: 0, y: 0 };

  // ---------- 連線 ----------
  class LocalConn {
    constructor(bots) {
      this.onmessage = null;
      this.onclose = null;
      this.host = new Host(new World({ bots, minBots: bots }));
      this.client = this.host.connect((m) => queueMicrotask(() => this.onmessage && this.onmessage(m)));
      this.host.start();
    }
    send(m) { this.host.message(this.client, m); }
    close() { this.host.stop(); }
  }

  class WSConn {
    constructor(url) {
      this.onmessage = null;
      this.onclose = null;
      this.queue = [];
      this.ws = new WebSocket(url);
      this.ws.onopen = () => { for (const m of this.queue) this.ws.send(m); this.queue = []; };
      this.ws.onmessage = (e) => { try { this.onmessage && this.onmessage(JSON.parse(e.data)); } catch (err) { console.error(err); } };
      this.ws.onclose = () => this.onclose && this.onclose();
    }
    send(m) {
      const s = JSON.stringify(m);
      if (this.ws.readyState === 1) this.ws.send(s);
      else if (this.ws.readyState === 0) this.queue.push(s);
    }
    close() { this.ws.onclose = null; this.ws.close(); }
  }

  function start(m) {
    stop();
    mode = m;
    const name = $('name').value.trim();
    localStorage.setItem('animal-io-name', name);
    if (m === 'solo') {
      conn = new LocalConn(Number($('bot-count').value));
    } else {
      if (location.protocol === 'file:') {
        $('menu-msg').textContent = '多人連線需要先啟動伺服器（node server.js），再開 http://localhost:3000';
        return;
      }
      conn = new WSConn(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
      conn.onclose = () => {
        showMenu('與伺服器的連線中斷了');
      };
    }
    conn.onmessage = onMessage;
    conn.send({ t: 'join', name });
    $('menu-msg').textContent = '';
    $('menu').classList.add('hidden');
    $('death').classList.add('hidden');
    $('hud').classList.remove('hidden');
  }

  function stop() {
    if (conn) conn.close();
    conn = null;
    ents = new Map();
    foods = [];
    me = null;
    myId = null;
    alive = false;
    lb = null;
    $('feed').innerHTML = '';
  }

  function showMenu(msg) {
    stop();
    $('menu-msg').textContent = msg || '';
    $('menu').classList.remove('hidden');
    $('death').classList.add('hidden');
    $('hud').classList.add('hidden');
  }

  // ---------- 訊息處理 ----------
  function onMessage(m) {
    switch (m.t) {
      case 'welcome':
        worldInfo = m.world;
        break;
      case 'joined':
        myId = m.id;
        alive = true;
        $('death').classList.add('hidden');
        break;
      case 's':
        onSnapshot(m);
        break;
      case 'lb':
        lb = m;
        renderLeaderboard();
        break;
      case 'k':
        addFeed(`${TIERS[m.at].emoji} ${m.a} 吃掉了 ${TIERS[m.bt].emoji} ${m.b}`);
        break;
      case 'lv':
        notice(m.down
          ? `太久沒進食，退化成 ${TIERS[m.tier].emoji} ${TIERS[m.tier].name}…`
          : `進化成 ${TIERS[m.tier].emoji} ${TIERS[m.tier].name}！`);
        break;
      case 'dead':
        alive = false;
        $('death-title').textContent = `你被 ${TIERS[m.byTier].emoji} ${m.by} 吃掉了！`;
        $('death-stats').innerHTML = '';
        for (const line of [`經驗值：${m.xp}`, `擊殺：${m.kills}`, `存活時間：${fmtTime(m.time)}`]) {
          const d = document.createElement('div');
          d.textContent = line;
          $('death-stats').appendChild(d);
        }
        setTimeout(() => { if (!alive && conn) $('death').classList.remove('hidden'); }, 900);
        break;
    }
  }

  function onSnapshot(s) {
    me = s.me;
    const seen = new Set();
    for (const [id, x, y, tier, name, flags] of s.p) {
      let e = ents.get(id);
      if (!e) {
        e = { id, x, y };
        ents.set(id, e);
      }
      e.tx = x; e.ty = y; e.tier = tier; e.name = name; e.flags = flags;
      seen.add(id);
    }
    for (const id of ents.keys()) if (!seen.has(id)) ents.delete(id);
    foods = s.f;
    updateHud();
  }

  function fmtTime(s) {
    const m = Math.floor(s / 60);
    return m ? `${m} 分 ${s % 60} 秒` : `${s} 秒`;
  }

  function addFeed(text) {
    const d = document.createElement('div');
    d.textContent = text;
    const feed = $('feed');
    feed.prepend(d);
    while (feed.children.length > 5) feed.lastChild.remove();
    setTimeout(() => d.remove(), 5000);
  }

  let noticeTimer = 0;
  function notice(text) {
    const n = $('notice');
    n.textContent = text;
    n.classList.add('show');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => n.classList.remove('show'), 1800);
  }

  function renderLeaderboard() {
    const list = $('lb-list');
    list.innerHTML = '';
    for (const [id, name, xp, tier] of lb.l) {
      const li = document.createElement('li');
      li.textContent = `${TIERS[tier].emoji} ${name}  ${xp}`;
      if (id === myId) li.className = 'me';
      list.appendChild(li);
    }
    $('lb-count').textContent = mode === 'solo'
      ? `單人模式 · ${lb.n - lb.h} 隻機器人`
      : `線上玩家 ${lb.h} 人 · 機器人 ${lb.n - lb.h} 隻`;
  }

  function updateHud() {
    if (!me) return;
    const t = TIERS[me.tier];
    const next = TIERS[me.tier + 1];
    $('tier-label').textContent = `${t.emoji} ${t.name}` + (next ? `  →  ${next.emoji} ${next.name}` : '（最高等級）');
    const pct = next ? (me.xp - t.xp) / (next.xp - t.xp) : 1;
    $('xp-fill').style.width = `${Math.max(0, Math.min(1, pct)) * 100}%`;
    $('xp-text').textContent = next ? `${me.xp} / ${next.xp} XP` : `${me.xp} XP`;
    $('dash-fill').style.width = `${(1 - me.dash) * 100}%`;
  }

  // ---------- 輸入 ----------
  function setDir(dx, dy, range) {
    const d = Math.hypot(dx, dy);
    input.a = Math.atan2(dy, dx);
    input.m = d < 8 ? 0 : Math.min(1, d / range);
    input.dirty = true;
  }

  function boost() {
    input.b = true;
    sendInput(true);
  }

  function sendInput(force) {
    if (!conn || !alive) return;
    const now = performance.now();
    if (!force && (!input.dirty || now - input.lastSent < 50)) return;
    conn.send({ t: 'i', a: +input.a.toFixed(3), m: +input.m.toFixed(2), b: input.b ? 1 : 0 });
    input.b = false;
    input.dirty = false;
    input.lastSent = now;
  }

  canvas.addEventListener('mousemove', (e) => setDir(e.clientX - W / 2, e.clientY - H / 2, Math.min(W, H) * 0.25));
  canvas.addEventListener('mousedown', (e) => { if (e.button === 0) boost(); });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.activeElement !== $('name')) {
      e.preventDefault();
      boost();
    }
    if (e.code === 'Enter' && !$('menu').classList.contains('hidden')) start('online');
  });

  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (joy.id === null) {
        joy.id = t.identifier;
        joy.ox = joy.x = t.clientX;
        joy.oy = joy.y = t.clientY;
      } else {
        boost();
      }
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier !== joy.id) continue;
      joy.x = t.clientX;
      joy.y = t.clientY;
      setDir(joy.x - joy.ox, joy.y - joy.oy, 60);
    }
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joy.id) {
        joy.id = null;
        input.m = 0;
        input.dirty = true;
      }
    }
  };
  canvas.addEventListener('touchend', endTouch);
  canvas.addEventListener('touchcancel', endTouch);
  $('dash-btn').addEventListener('touchstart', (e) => { e.preventDefault(); boost(); }, { passive: false });
  $('dash-btn').addEventListener('click', boost);

  // ---------- 繪圖 ----------
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
  }
  window.addEventListener('resize', resize);
  resize();

  function circle(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }

  function drawBush(b) {
    ctx.fillStyle = '#2f7d32';
    circle(b.x, b.y, b.r);
    ctx.fill();
    ctx.fillStyle = '#3b9440';
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + b.x;
      circle(b.x + Math.cos(a) * b.r * 0.55, b.y + Math.sin(a) * b.r * 0.55, b.r * 0.42);
      ctx.fill();
    }
    ctx.fillStyle = '#4caf50';
    circle(b.x - b.r * 0.15, b.y - b.r * 0.15, b.r * 0.45);
    ctx.fill();
  }

  function drawAnimal(e, now) {
    const t = TIERS[e.tier];
    const r = t.r;
    const protectedBlink = e.flags & 4 && Math.floor(now / 150) % 2 === 0;
    ctx.globalAlpha = protectedBlink ? 0.5 : 1;

    let ring = 'rgba(255,255,255,0.85)';
    if (me && me.alive && e.id !== myId) {
      if (e.tier > me.tier) ring = '#e53935';
      else if (e.tier < me.tier) ring = '#43d35b';
    } else if (e.id === myId) {
      ring = '#ffffff';
    }

    if (e.flags & 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      circle(e.x, e.y, r * 1.35);
      ctx.fill();
    }
    ctx.fillStyle = t.color;
    circle(e.x, e.y, r);
    ctx.fill();
    ctx.lineWidth = Math.max(3, r * 0.14);
    ctx.strokeStyle = ring;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(r * 1.25)}px ${EMOJI_FONT}`;
    ctx.fillText(t.emoji, e.x, e.y + r * 0.06);

    ctx.font = `bold ${Math.max(13, Math.round(r * 0.5))}px "Microsoft JhengHei",sans-serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.fillStyle = e.id === myId ? '#ffd54a' : '#fff';
    ctx.strokeText(e.name, e.x, e.y + r + 14);
    ctx.fillText(e.name, e.x, e.y + r + 14);
    ctx.globalAlpha = 1;
  }

  function render(now, dt) {
    for (const e of ents.values()) {
      const k = Math.min(1, dt * 18);
      e.x += (e.tx - e.x) * k;
      e.y += (e.ty - e.y) * k;
    }
    const mine = ents.get(myId);
    if (mine) {
      const k = Math.min(1, dt * 10);
      cam.x += (mine.x - cam.x) * k;
      cam.y += (mine.y - cam.y) * k;
    }
    const tier = me ? me.tier : 0;
    const targetScale = Math.max(W, H) / (2 * viewRadius(tier));
    cam.scale += (targetScale - cam.scale) * Math.min(1, dt * 3);
    const s = cam.scale;

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#2b6e34';
    ctx.fillRect(0, 0, W, H);
    ctx.setTransform(DPR * s, 0, 0, DPR * s, DPR * (W / 2 - cam.x * s), DPR * (H / 2 - cam.y * s));

    const size = worldInfo ? worldInfo.size : 4000;
    const x0 = cam.x - W / 2 / s, x1 = cam.x + W / 2 / s;
    const y0 = cam.y - H / 2 / s, y1 = cam.y + H / 2 / s;

    ctx.fillStyle = '#4caf50';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(0,0,0,0.07)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const g = 60;
    for (let x = Math.max(0, Math.floor(x0 / g) * g); x <= Math.min(size, x1); x += g) {
      ctx.moveTo(x, Math.max(0, y0)); ctx.lineTo(x, Math.min(size, y1));
    }
    for (let y = Math.max(0, Math.floor(y0 / g) * g); y <= Math.min(size, y1); y += g) {
      ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(Math.min(size, x1), y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#1b4d22';
    ctx.lineWidth = 12;
    ctx.strokeRect(0, 0, size, size);

    for (const [, x, y, type, r] of foods) {
      if (x < x0 - 20 || x > x1 + 20 || y < y0 - 20 || y > y1 + 20) continue;
      ctx.fillStyle = FOOD_TYPES[type].color;
      circle(x, y, r);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      circle(x - r * 0.3, y - r * 0.3, r * 0.35);
      ctx.fill();
    }

    const sorted = [...ents.values()].sort((a, b) => a.tier - b.tier || (a.id === myId) - (b.id === myId));
    for (const e of sorted) drawAnimal(e, now);

    if (worldInfo) {
      ctx.globalAlpha = 0.93;
      for (const b of worldInfo.bushes) {
        if (b.x + b.r < x0 || b.x - b.r > x1 || b.y + b.r < y0 || b.y - b.r > y1) continue;
        drawBush(b);
      }
      ctx.globalAlpha = 1;
    }
    // 自己躲在草叢裡時仍看得到自己
    if (mine && mine.flags & 2) {
      ctx.globalAlpha = 0.55;
      drawAnimal(mine, now);
      ctx.globalAlpha = 1;
      if (me.tier <= BUSH_SAFE_TIER) {
        ctx.font = `bold 16px "Microsoft JhengHei",sans-serif`;
        ctx.fillStyle = '#fff';
        ctx.fillText('🛡️ 安全', mine.x, mine.y - TIERS[mine.tier].r - 14);
      }
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (joy.id !== null) {
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 3;
      circle(joy.ox, joy.oy, 60);
      ctx.stroke();
      const d = Math.min(60, Math.hypot(joy.x - joy.ox, joy.y - joy.oy));
      const a = Math.atan2(joy.y - joy.oy, joy.x - joy.ox);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      circle(joy.ox + Math.cos(a) * d, joy.oy + Math.sin(a) * d, 24);
      ctx.fill();
    }

    drawMinimap(size);
  }

  function drawMinimap(size) {
    const S = mini.width;
    const k = S / size;
    mctx.clearRect(0, 0, S, S);
    if (worldInfo) {
      mctx.fillStyle = 'rgba(76,175,80,0.8)';
      for (const b of worldInfo.bushes) {
        mctx.beginPath();
        mctx.arc(b.x * k, b.y * k, Math.max(2, b.r * k), 0, Math.PI * 2);
        mctx.fill();
      }
    }
    if (lb && lb.pos && me) {
      for (const [id, x, y, tier] of lb.pos) {
        if (id === myId) continue;
        if (tier <= me.tier) continue;
        mctx.fillStyle = 'rgba(229,57,53,0.75)';
        mctx.fillRect(x * k - 1.5, y * k - 1.5, 3, 3);
      }
    }
    if (me && me.alive) {
      mctx.fillStyle = '#ffd54a';
      mctx.beginPath();
      mctx.arc(me.x * k, me.y * k, 4, 0, Math.PI * 2);
      mctx.fill();
    }
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    sendInput(false);
    render(now, dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ---------- 選單 ----------
  $('name').value = localStorage.getItem('animal-io-name') || '';
  $('tier-list').textContent = TIERS.map((t) => t.emoji).join(' → ');
  $('btn-online').addEventListener('click', () => start('online'));
  $('btn-solo').addEventListener('click', () => start('solo'));
  $('btn-again').addEventListener('click', () => {
    if (!conn) return;
    conn.send({ t: 'join', name: $('name').value.trim() });
  });
  $('btn-menu').addEventListener('click', () => showMenu());
  if (location.protocol === 'file:') {
    $('btn-online').disabled = true;
    $('menu-msg').textContent = '目前是直接開啟檔案，只能玩單人模式。';
  }
})();
