// 共用遊戲邏輯：伺服器 (Node.js) 與瀏覽器單人模式都使用這份檔案
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IOGame = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WORLD_SIZE = 4000;
  const TICK_RATE = 30;
  const MAX_FOOD = 650;
  const BUSH_COUNT = 16;
  const BUSH_SAFE_TIER = 2; // 狐狸（含）以下躲進草叢就不會被吃
  const SPAWN_PROTECT = 3; // 秒
  const DASH_TIME = 0.3;
  const DASH_COOLDOWN = 2.5;
  const DASH_MULT = 2.2;

  const TIERS = [
    { name: '老鼠', emoji: '🐭', xp: 0, r: 20, speed: 300, color: '#b8b8c8' },
    { name: '兔子', emoji: '🐰', xp: 40, r: 24, speed: 290, color: '#f2d0d9' },
    { name: '狐狸', emoji: '🦊', xp: 120, r: 29, speed: 280, color: '#f08a3c' },
    { name: '野狼', emoji: '🐺', xp: 280, r: 34, speed: 268, color: '#8d99ae' },
    { name: '老虎', emoji: '🐯', xp: 550, r: 40, speed: 255, color: '#f4a52b' },
    { name: '熊', emoji: '🐻', xp: 1000, r: 47, speed: 242, color: '#8b5a3c' },
    { name: '獅子', emoji: '🦁', xp: 1700, r: 54, speed: 230, color: '#e0b050' },
    { name: '大象', emoji: '🐘', xp: 2800, r: 63, speed: 215, color: '#9aa5b1' },
    { name: '暴龍', emoji: '🦖', xp: 4500, r: 74, speed: 200, color: '#5fae5a' },
  ];

  // 0 = 莓果, 1 = 水果, 2 = 肉（死亡掉落）
  const FOOD_TYPES = [
    { xp: 3, r: 7, color: '#e63946' },
    { xp: 8, r: 10, color: '#ffb703' },
    { xp: 0, r: 9, color: '#a0522d' },
  ];

  const BOT_NAMES = [
    '小黑', '阿福', '咪咪', '大壯', '旺財', '皮皮', '豆豆', '球球', '阿呆', '胖虎',
    'Shadow', 'Ninja', 'Hunter', 'Rex', 'Bolt', 'Luna', 'Max', 'Kiwi', 'Mochi', 'Tofu',
  ];

  function tierForXp(xp) {
    let t = 0;
    for (let i = 0; i < TIERS.length; i++) if (xp >= TIERS[i].xp) t = i;
    return t;
  }

  function viewRadius(tier) {
    return 560 + tier * 60;
  }

  function cleanName(name) {
    const s = String(name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16);
    return s || '無名動物';
  }

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  class World {
    constructor(opts = {}) {
      this.size = WORLD_SIZE;
      this.botTarget = opts.bots != null ? opts.bots : 12;
      this.minBots = opts.minBots != null ? opts.minBots : 4;
      this.players = new Map();
      this.food = new Map();
      this.bushes = [];
      this.events = [];
      this.nextId = 1;
      this.time = 0;
      this.botNameIdx = Math.floor(Math.random() * BOT_NAMES.length);

      for (let i = 0; i < BUSH_COUNT; i++) {
        const r = 80 + Math.random() * 60;
        this.bushes.push({
          x: Math.round(r + 100 + Math.random() * (this.size - 2 * r - 200)),
          y: Math.round(r + 100 + Math.random() * (this.size - 2 * r - 200)),
          r: Math.round(r),
        });
      }
      for (let i = 0; i < MAX_FOOD; i++) this.spawnFood();
    }

    info() {
      return { size: this.size, bushes: this.bushes, bushSafeTier: BUSH_SAFE_TIER };
    }

    spawnFood(type, x, y, xp) {
      if (type == null) type = Math.random() < 0.85 ? 0 : 1;
      const f = {
        id: this.nextId++,
        type,
        x: x != null ? x : 30 + Math.random() * (this.size - 60),
        y: y != null ? y : 30 + Math.random() * (this.size - 60),
        xp: xp != null ? xp : FOOD_TYPES[type].xp,
      };
      f.r = type === 2 ? clamp(6 + Math.sqrt(f.xp) * 1.5, 7, 18) : FOOD_TYPES[type].r;
      this.food.set(f.id, f);
      return f;
    }

    randomSpawnPoint() {
      let best = null;
      for (let tries = 0; tries < 15; tries++) {
        const x = 150 + Math.random() * (this.size - 300);
        const y = 150 + Math.random() * (this.size - 300);
        let near = Infinity;
        for (const o of this.players.values()) {
          if (!o.alive || o.tier === 0) continue;
          near = Math.min(near, Math.hypot(o.x - x, o.y - y));
        }
        if (!best || near > best.near) best = { x, y, near };
        if (near > 500) break;
      }
      return best;
    }

    addPlayer(name, isBot = false) {
      const p = {
        id: this.nextId++,
        name: cleanName(name),
        isBot,
        x: 0, y: 0, vx: 0, vy: 0,
        angle: 0, throttle: 0, boost: false,
        xp: 0, tier: 0, alive: false,
        dashCd: 0, dashT: 0, inBush: false,
        kills: 0, spawnTime: 0, protectUntil: 0, respawnAt: 0,
        ai: isBot ? { skill: 0.3 + Math.random() * 0.65, next: 0, wander: null, angle: 0 } : null,
      };
      this.players.set(p.id, p);
      this.respawn(p.id);
      return p;
    }

    respawn(id, name) {
      const p = this.players.get(id);
      if (!p) return;
      if (name != null) p.name = cleanName(name);
      const pt = this.randomSpawnPoint();
      p.x = pt.x; p.y = pt.y; p.vx = 0; p.vy = 0;
      p.xp = 0; p.tier = 0; p.alive = true; p.kills = 0;
      p.dashCd = 0; p.dashT = 0; p.boost = false; p.throttle = 0;
      p.spawnTime = this.time;
      p.protectUntil = this.time + SPAWN_PROTECT;
    }

    removePlayer(id) {
      this.players.delete(id);
    }

    setInput(id, angle, throttle, boost) {
      const p = this.players.get(id);
      if (!p || p.isBot) return;
      if (Number.isFinite(angle)) p.angle = angle;
      if (Number.isFinite(throttle)) p.throttle = clamp(throttle, 0, 1);
      if (boost) p.boost = true;
    }

    isSafe(victim) {
      return (victim.inBush && victim.tier <= BUSH_SAFE_TIER) || this.time < victim.protectUntil;
    }

    canEat(a, b) {
      return a.alive && b.alive && a.tier > b.tier && !this.isSafe(b);
    }

    kill(hunter, victim) {
      victim.alive = false;
      hunter.kills++;
      hunter.xp += Math.round(15 + victim.xp * 0.5);
      const drop = victim.xp * 0.25;
      const n = Math.min(6, Math.floor(drop / 4));
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = victim.r * 0.5 + Math.random() * victim.r * 1.5;
        this.spawnFood(
          2,
          clamp(victim.x + Math.cos(a) * d, 20, this.size - 20),
          clamp(victim.y + Math.sin(a) * d, 20, this.size - 20),
          Math.round(drop / n)
        );
      }
      if (victim.isBot) victim.respawnAt = this.time + 2 + Math.random() * 3;
      this.events.push({
        type: 'kill',
        killer: hunter.id, killerName: hunter.name, killerTier: hunter.tier,
        victim: victim.id, victimName: victim.name, victimTier: victim.tier,
        victimXp: victim.xp, victimKills: victim.kills,
        victimTime: this.time - victim.spawnTime,
      });
    }

    manageBots() {
      let humans = 0;
      const bots = [];
      for (const p of this.players.values()) {
        if (p.isBot) bots.push(p);
        else humans++;
      }
      const want = Math.max(this.minBots, this.botTarget - humans);
      if (bots.length < want) {
        const name = BOT_NAMES[this.botNameIdx++ % BOT_NAMES.length];
        this.addPlayer(name, true);
      } else if (bots.length > want) {
        const victim = bots.find((b) => !b.alive) || bots[bots.length - 1];
        this.removePlayer(victim.id);
      }
    }

    think(p) {
      const ai = p.ai;
      if (this.time < ai.next) return;
      ai.next = this.time + 0.1 + (1 - ai.skill) * 0.25;

      let threat = null, td = Infinity, prey = null, pd = Infinity;
      for (const o of this.players.values()) {
        if (o === p || !o.alive) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (o.tier > p.tier) {
          if (d < 360 + o.r && d < td) { threat = o; td = d; }
        } else if (o.tier < p.tier) {
          if (d < 520 && d < pd && !this.isSafe(o)) { prey = o; pd = d; }
        }
      }

      let ang = ai.angle;
      let m = 1;
      let boost = false;

      if (threat) {
        let bush = null, bd = Infinity;
        if (p.tier <= BUSH_SAFE_TIER) {
          for (const b of this.bushes) {
            const d = Math.hypot(b.x - p.x, b.y - p.y);
            if (d < bd) { bd = d; bush = b; }
          }
        }
        if (bush && bd < bush.r * 0.6) {
          ang = Math.atan2(bush.y - p.y, bush.x - p.x);
          m = 0.15;
        } else if (bush && bd < 500 && bd < Math.hypot(bush.x - threat.x, bush.y - threat.y) + 100) {
          ang = Math.atan2(bush.y - p.y, bush.x - p.x);
        } else {
          let fx = (p.x - threat.x) / (td || 1);
          let fy = (p.y - threat.y) / (td || 1);
          const margin = 350;
          if (p.x < margin) fx += (margin - p.x) / margin * 1.5;
          if (p.x > this.size - margin) fx -= (p.x - (this.size - margin)) / margin * 1.5;
          if (p.y < margin) fy += (margin - p.y) / margin * 1.5;
          if (p.y > this.size - margin) fy -= (p.y - (this.size - margin)) / margin * 1.5;
          ang = Math.atan2(fy, fx);
        }
        boost = td < 200 && Math.random() < ai.skill;
      } else if (prey) {
        const lead = 0.3 * ai.skill;
        ang = Math.atan2(prey.y + prey.vy * lead - p.y, prey.x + prey.vx * lead - p.x);
        boost = pd < 190 && Math.random() < ai.skill;
      } else {
        let best = null, bs = 0;
        for (const f of this.food.values()) {
          const d = Math.hypot(f.x - p.x, f.y - p.y);
          if (d > 700) continue;
          const s = f.xp / (d + 60);
          if (s > bs) { bs = s; best = f; }
        }
        if (best) {
          ang = Math.atan2(best.y - p.y, best.x - p.x);
          ai.wander = null;
        } else {
          if (!ai.wander || Math.hypot(ai.wander.x - p.x, ai.wander.y - p.y) < 100) {
            ai.wander = { x: 300 + Math.random() * (this.size - 600), y: 300 + Math.random() * (this.size - 600) };
          }
          ang = Math.atan2(ai.wander.y - p.y, ai.wander.x - p.x);
        }
      }

      ang += (Math.random() - 0.5) * (1 - ai.skill) * 0.6;
      ai.angle = ang;
      p.angle = ang;
      p.throttle = m;
      if (boost) p.boost = true;
    }

    step(dt) {
      this.time += dt;
      this.manageBots();

      const list = [];
      for (const p of this.players.values()) {
        if (!p.alive) {
          if (p.isBot && this.time >= p.respawnAt) this.respawn(p.id);
          continue;
        }
        list.push(p);
      }

      for (const p of list) {
        if (p.isBot) this.think(p);
        const t = TIERS[p.tier];
        p.r = t.r;
        p.dashCd = Math.max(0, p.dashCd - dt);
        p.dashT = Math.max(0, p.dashT - dt);
        if (p.boost) {
          if (p.dashCd <= 0) { p.dashT = DASH_TIME; p.dashCd = DASH_COOLDOWN; }
          p.boost = false;
        }
        p.inBush = false;
        for (const b of this.bushes) {
          if (Math.hypot(b.x - p.x, b.y - p.y) < b.r) { p.inBush = true; break; }
        }
        let speed = t.speed * p.throttle;
        if (p.dashT > 0) speed *= DASH_MULT;
        if (p.inBush && p.tier > BUSH_SAFE_TIER) speed *= 0.6;
        const tvx = Math.cos(p.angle) * speed;
        const tvy = Math.sin(p.angle) * speed;
        const k = Math.min(1, dt * (p.dashT > 0 ? 12 : 7));
        p.vx += (tvx - p.vx) * k;
        p.vy += (tvy - p.vy) * k;
        p.x = clamp(p.x + p.vx * dt, p.r, this.size - p.r);
        p.y = clamp(p.y + p.vy * dt, p.r, this.size - p.r);
      }

      // 吃食物
      for (const f of this.food.values()) {
        for (const p of list) {
          const dx = f.x - p.x, dy = f.y - p.y;
          const rr = p.r + f.r * 0.5;
          if (dx * dx + dy * dy < rr * rr) {
            p.xp += f.xp;
            this.food.delete(f.id);
            break;
          }
        }
      }

      // 玩家互相碰撞 / 捕食
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (!a.alive || !b.alive) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d >= a.r + b.r) continue;
          if (a.tier === b.tier) {
            const push = (a.r + b.r - d) / 2;
            const nx = d ? dx / d : 1, ny = d ? dy / d : 0;
            a.x -= nx * push; a.y -= ny * push;
            b.x += nx * push; b.y += ny * push;
            continue;
          }
          const hunter = a.tier > b.tier ? a : b;
          const victim = hunter === a ? b : a;
          if (this.canEat(hunter, victim) && d < hunter.r + victim.r * 0.4) this.kill(hunter, victim);
        }
      }

      // 進化；大型動物會慢慢消耗經驗值（太久沒進食會退化），避免頂端玩家永遠霸榜
      for (const p of list) {
        if (!p.alive) continue;
        if (p.tier >= 5) p.xp -= p.xp * 0.0005 * (p.tier - 4) * dt;
        const nt = tierForXp(p.xp);
        if (nt > p.tier || (nt < p.tier && p.xp < TIERS[p.tier].xp * 0.9)) {
          this.events.push({ type: 'evolve', id: p.id, tier: nt, down: nt < p.tier });
          p.tier = nt;
          p.r = TIERS[nt].r;
        }
      }

      let n = 0;
      while (this.food.size < MAX_FOOD && n++ < 15) this.spawnFood();
    }

    snapshotFor(id) {
      const me = this.players.get(id);
      if (!me) return null;
      const vr = viewRadius(me.tier) + 150;
      const p = [];
      for (const o of this.players.values()) {
        if (!o.alive) continue;
        if (Math.abs(o.x - me.x) > vr || Math.abs(o.y - me.y) > vr) continue;
        const flags = (o.dashT > 0 ? 1 : 0) | (o.inBush ? 2 : 0) |
          (this.time < o.protectUntil ? 4 : 0) | (o.isBot ? 8 : 0);
        p.push([o.id, Math.round(o.x), Math.round(o.y), o.tier, o.name, flags]);
      }
      const f = [];
      for (const o of this.food.values()) {
        if (Math.abs(o.x - me.x) > vr || Math.abs(o.y - me.y) > vr) continue;
        f.push([o.id, Math.round(o.x), Math.round(o.y), o.type, Math.round(o.r)]);
      }
      return {
        t: 's',
        me: {
          id: me.id, alive: me.alive, x: Math.round(me.x), y: Math.round(me.y),
          xp: Math.round(me.xp), tier: me.tier, kills: me.kills,
          dash: +(me.dashCd / DASH_COOLDOWN).toFixed(2),
        },
        p, f,
      };
    }

    leaderboard() {
      const all = [...this.players.values()].filter((p) => p.alive);
      all.sort((a, b) => b.xp - a.xp);
      return {
        l: all.slice(0, 10).map((p) => [p.id, p.name, Math.round(p.xp), p.tier]),
        n: this.players.size,
        h: [...this.players.values()].filter((p) => !p.isBot).length,
        pos: all.map((p) => [p.id, Math.round(p.x), Math.round(p.y), p.tier]),
      };
    }
  }

  // Host：管理連線的客戶端，伺服器與單人模式共用
  class Host {
    constructor(world) {
      this.world = world;
      this.clients = new Set();
      this.timer = null;
      this.lbTimer = 0;
    }

    connect(send) {
      const c = { send, playerId: null };
      this.clients.add(c);
      c.send({ t: 'welcome', world: this.world.info() });
      return c;
    }

    disconnect(c) {
      if (c.playerId != null) this.world.removePlayer(c.playerId);
      this.clients.delete(c);
    }

    message(c, m) {
      if (!m || typeof m !== 'object') return;
      const w = this.world;
      if (m.t === 'join') {
        if (c.playerId != null && w.players.has(c.playerId)) {
          w.respawn(c.playerId, m.name);
        } else {
          c.playerId = w.addPlayer(m.name, false).id;
        }
        c.send({ t: 'joined', id: c.playerId });
      } else if (m.t === 'i' && c.playerId != null) {
        w.setInput(c.playerId, Number(m.a), Number(m.m), !!m.b);
      }
    }

    tick(dt) {
      const w = this.world;
      w.step(dt);
      const events = w.events.splice(0);
      const byPlayer = new Map();
      for (const c of this.clients) if (c.playerId != null) byPlayer.set(c.playerId, c);

      for (const ev of events) {
        if (ev.type === 'kill') {
          const feed = { t: 'k', a: ev.killerName, at: ev.killerTier, b: ev.victimName, bt: ev.victimTier };
          for (const c of this.clients) c.send(feed);
          const vc = byPlayer.get(ev.victim);
          if (vc) vc.send({
            t: 'dead', by: ev.killerName, byTier: ev.killerTier,
            xp: Math.round(ev.victimXp), kills: ev.victimKills, time: Math.round(ev.victimTime),
          });
        } else if (ev.type === 'evolve') {
          const c = byPlayer.get(ev.id);
          if (c) c.send({ t: 'lv', tier: ev.tier, down: ev.down });
        }
      }

      for (const c of this.clients) {
        if (c.playerId == null) continue;
        const s = w.snapshotFor(c.playerId);
        if (s) c.send(s);
      }

      this.lbTimer += dt;
      if (this.lbTimer >= 0.5) {
        this.lbTimer = 0;
        const lb = Object.assign({ t: 'lb' }, w.leaderboard());
        for (const c of this.clients) c.send(lb);
      }
    }

    start() {
      let last = Date.now();
      this.timer = setInterval(() => {
        const now = Date.now();
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        this.tick(dt);
      }, 1000 / TICK_RATE);
    }

    stop() {
      clearInterval(this.timer);
    }
  }

  return { World, Host, TIERS, FOOD_TYPES, BUSH_SAFE_TIER, DASH_COOLDOWN, viewRadius, tierForXp };
});
