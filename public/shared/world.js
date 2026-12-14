// 遊戲世界邏輯（伺服器與瀏覽器單人模式共用）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./data.js'));
  else root.IOWorld = factory(root.IOData);
})(typeof self !== 'undefined' ? self : this, function (D) {
  'use strict';

  const { GEO, biomeAt, TIER_XP, tierRadius, tierSpeed, viewRadius, ANIMALS, FOODS, FOOD_ID, SPAWN, NPCS, BOT_NAMES } = D;
  const W = GEO.size;
  const VOL = GEO.volcano;

  const TICK_RATE = 30;
  const DASH_CD = 0.5;
  const SPRAY_CD = 0.35;
  const SPRAY_COST = 10;
  const BITE_CD = 0.55;
  const EVOLVE_INVULN = 1;
  const SPAWN_PROTECT = 3;
  const MAX_TIER = TIER_XP.length - 1;

  const PROJ_KINDS = ['fireball', 'venom', 'spit', 'banana', 'food', 'sound', 'wave', 'snowball', 'ice', 'tornado', 'webShot', 'water', 'fire', 'splash', 'lavaBomb'];
  const ZONE_KINDS = ['stink', 'ink', 'web', 'whirl', 'sink', 'dust', 'hole', 'mud', 'lavaSplash'];
  const NPC_KINDS = ['seaSlug', 'bee', 'ostrichBaby'];
  const STATE_FLAGS = { fly: 2, dig: 4, shell: 8, inflate: 16, roll: 32, slide: 64, disguise: 128 };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
  const angDiff = (a, b) => {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16) || '無名動物';
  const BIOME_KEYS = ['land', 'ocean', 'arctic', 'desert'];

  class World {
    constructor(opts = {}) {
      this.botTarget = opts.bots != null ? opts.bots : 20;
      this.minBots = opts.minBots != null ? opts.minBots : 6;
      this.time = 0;
      this.nextId = 1;
      this.players = new Map();
      this.food = new Map();
      this.npcs = new Map();
      this.projs = new Map();
      this.zones = new Map();
      this.events = [];
      this.fx = [];
      this.ruleCount = new Map();
      this.botNameIdx = Math.floor(Math.random() * BOT_NAMES.length);
      this.volcano = { next: rand(25, 40), warnAt: 0, until: 0, bombT: 0 };
      this.genTerrain();
      for (let i = 0; i < 4; i++) this.refillFood(9999);
    }

    // ---------------- 地形 ----------------
    randIn(zone) {
      const m = 50;
      for (let tries = 0; tries < 60; tries++) {
        let x, y;
        if (zone === 'ocean') {
          x = Math.random() < 0.5 ? rand(30, GEO.oceanW - 30) : rand(W - GEO.oceanW + 30, W - 30);
          y = rand(30, W - 30);
        } else if (zone === 'arctic') {
          x = rand(GEO.oceanW + m, W - GEO.oceanW - m); y = rand(40, GEO.snowH - 40);
        } else if (zone === 'desert') {
          x = rand(GEO.oceanW + m, W - GEO.oceanW - m); y = rand(GEO.desertY + 40, W - 40);
        } else if (zone === 'volcano') {
          const a = rand(0, Math.PI * 2), r = rand(VOL.crater + 60, VOL.r - 40);
          x = VOL.x + Math.cos(a) * r; y = VOL.y + Math.sin(a) * r;
        } else if (zone === 'mud' || zone === 'lavaPit') {
          const list = zone === 'mud' ? this.terrain.mud : this.terrain.lavaPits;
          const p = list[Math.floor(Math.random() * list.length)];
          const a = rand(0, Math.PI * 2), r = Math.sqrt(Math.random()) * p.r * 0.85;
          return { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
        } else {
          x = rand(GEO.oceanW + m, W - GEO.oceanW - m); y = rand(GEO.snowH + m, GEO.desertY - m);
        }
        if (zone !== 'volcano' && biomeAt(x, y) !== zone) continue;
        if (zone !== 'volcano' && this.terrain && this.inHazard(x, y, 30)) continue;
        return { x, y };
      }
      return { x: W / 2 + 900, y: W / 2 };
    }

    inHazard(x, y, pad) {
      const t = this.terrain;
      for (const l of t.lavaPits) if (dist2(x, y, l.x, l.y) < (l.r + pad) ** 2) return true;
      for (const v of t.snowVolcanoes) if (dist2(x, y, v.x, v.y) < (v.r + pad) ** 2) return true;
      if (dist2(x, y, VOL.x, VOL.y) < (VOL.r + pad) ** 2) return true;
      return false;
    }

    genTerrain() {
      this.terrain = { mud: [], lavaPits: [], snowVolcanoes: [], puddles: [], holes: [] };
      const t = this.terrain;
      const place = (list, zone, n, rMin, rMax, extra) => {
        for (let i = 0; i < n; i++) {
          for (let k = 0; k < 40; k++) {
            const r = Math.round(rand(rMin, rMax));
            const p = this.randIn(zone);
            const all = [...t.mud, ...t.lavaPits, ...t.snowVolcanoes, ...t.puddles, ...t.holes];
            if (all.some((o) => dist2(p.x, p.y, o.x, o.y) < (o.r + r + 60) ** 2)) continue;
            if (p.x - r < GEO.oceanW + 20 || p.x + r > W - GEO.oceanW - 20) continue;
            list.push(Object.assign({ x: Math.round(p.x), y: Math.round(p.y), r }, extra));
            break;
          }
        }
      };
      place(t.snowVolcanoes, 'arctic', 4, 95, 115, { core: 40, next: rand(15, 35), until: 0 });
      place(t.lavaPits, 'desert', 7, 75, 115);
      place(t.mud, 'land', 11, 85, 150);
      place(t.puddles, 'land', 14, 42, 70);
      place(t.puddles, 'arctic', 9, 40, 62);
      place(t.puddles, 'desert', 11, 40, 62);
      place(t.holes, 'land', 9, 30, 32);
      place(t.holes, 'arctic', 5, 30, 32);
      place(t.holes, 'desert', 5, 30, 32);
    }

    info() {
      return { geo: GEO, terrain: this.terrain };
    }

    // ---------------- 食物 ----------------
    spawnFood(id, x, y, o) {
      const def = FOOD_ID[id];
      const f = Object.assign({ id: this.nextId++, f: def.i, x, y, bites: def.bites || 0, xp: def.xp, seed: Math.floor(Math.random() * 1000) }, o);
      this.food.set(f.id, f);
      if (f.rule) this.ruleCount.set(f.rule, (this.ruleCount.get(f.rule) || 0) + 1);
      return f;
    }

    removeFood(f) {
      if (!this.food.delete(f.id)) return;
      if (f.rule) this.ruleCount.set(f.rule, this.ruleCount.get(f.rule) - 1);
    }

    refillFood(budget) {
      for (const [zone, id, count] of SPAWN) {
        const key = zone + ':' + id;
        let have = this.ruleCount.get(key) || 0;
        let n = 0;
        while (have < count && n < budget) {
          const p = this.randIn(zone);
          this.spawnFood(id, p.x, p.y, { rule: key });
          have++; n++;
        }
      }
      let slugs = 0;
      for (const n of this.npcs.values()) if (n.kind === 'seaSlug') slugs++;
      if (slugs < NPCS.seaSlug.count) {
        const p = this.randIn('ocean');
        this.addNpc('seaSlug', p.x, p.y);
      }
    }

    splitFood(f) {
      const def = FOODS[f.f];
      if (!def.split) return false;
      this.removeFood(f);
      for (const [id, n] of def.split) {
        for (let i = 0; i < n; i++) {
          const a = rand(0, Math.PI * 2), d = rand(def.r * 0.6, def.r * 2.2);
          this.spawnFood(id, clamp(f.x + Math.cos(a) * d, 10, W - 10), clamp(f.y + Math.sin(a) * d, 10, W - 10), { ttl: this.time + 40 });
        }
      }
      this.fx.push(['splash', f.x | 0, f.y | 0, def.r * 2 | 0, 0]);
      return true;
    }

    // ---------------- NPC ----------------
    addNpc(kind, x, y, o) {
      const def = NPCS[kind];
      const n = Object.assign({ id: this.nextId++, kind, x, y, vx: 0, vy: 0, ang: rand(0, 6.28), born: this.time, life: def.life || 0, hitCd: 0, wander: rand(0, 6.28) }, o);
      this.npcs.set(n.id, n);
      return n;
    }

    // ---------------- 玩家 ----------------
    addPlayer(name, isBot = false, biome = 'land') {
      const p = {
        id: this.nextId++, name: cleanName(name), isBot, biome: BIOME_KEYS.includes(biome) ? biome : 'land',
        x: 0, y: 0, vx: 0, vy: 0, ang: 0, inAng: 0, throttle: 0,
        alive: false, kills: 0,
        ai: isBot ? { skill: rand(0.35, 0.95), aggro: rand(0.15, 0.5), next: 0, mode: 'roam', wp: null, target: null, until: 0, huntCd: 0 } : null,
      };
      this.players.set(p.id, p);
      this.respawn(p.id);
      return p;
    }

    respawn(id, name, biome) {
      const p = this.players.get(id);
      if (!p) return;
      if (name != null) p.name = cleanName(name);
      if (biome && BIOME_KEYS.includes(biome)) p.biome = biome;
      if (p.isBot) p.biome = BIOME_KEYS[Math.floor(Math.random() * 4)];
      const ai = D.spawnAnimal(p.biome);
      Object.assign(p, {
        alive: true, xp: 0, hp: 100, bar: 100, kills: 0,
        vx: 0, vy: 0, throttle: 0, spawnTime: this.time,
        protUntil: this.time + SPAWN_PROTECT, invulnUntil: 0,
        dashCd: 0, dashT: 0, abCd: 0, sprayCd: 0, biteCd: 0, eatCd: 0,
        st: null, sprintT: 0, sprintMult: 1, charge: null, leap: null, grab: null, grabbedBy: 0,
        stunT: 0, freezeT: 0, burnT: 0, poisonT: 0, bleedT: 0, slowT: 0, slowF: 1, shiverT: 0, sweatT: 0, immobT: 0, slimeT: 0,
        speedT: 0, regenT: 0, hurtT: 0, tossT: 0, coldT: 0, inkCd: 0, holeBan: 0,
        lastHitBy: 0, lastHitAt: -99, lastDmgType: '',
        hidden: false, inHole: false, volHide: false,
        opts: null, optsAt: 0, delayed: [], contactCd: {},
        wHeld: false, wPrev: false, dashReq: false, sprayReq: false,
      });
      this.setAnimal(p, ai);
      const pt = this.safePoint(p.biome);
      p.x = pt.x; p.y = pt.y;
    }

    safePoint(zone) {
      let best = null;
      for (let i = 0; i < 12; i++) {
        const pt = this.randIn(zone);
        let near = Infinity;
        for (const o of this.players.values()) if (o.alive && o.tier > 0) near = Math.min(near, dist2(pt.x, pt.y, o.x, o.y));
        if (!best || near > best.near) best = { x: pt.x, y: pt.y, near };
        if (near > 450 * 450) break;
      }
      return best;
    }

    setAnimal(p, ai) {
      const def = ANIMALS[ai];
      p.a = ai;
      p.def = def;
      p.tier = def.t;
      p.r = tierRadius(def.t);
      p.buff = def.p.buff || 1;
      p.lava = !!def.p.lava;
      p.st = null;
      p.charge = null;
    }

    removePlayer(id) {
      const p = this.players.get(id);
      if (p) this.releaseGrab(p);
      this.players.delete(id);
    }

    setInput(id, m) {
      const p = this.players.get(id);
      if (!p || p.isBot) return;
      if (Number.isFinite(m.a)) p.inAng = m.a;
      if (Number.isFinite(m.m)) p.throttle = clamp(m.m, 0, 1);
      if (m.b) p.dashReq = true;
      if (m.s) p.sprayReq = true;
      p.wHeld = !!m.w;
    }

    pick(id, ai) {
      const p = this.players.get(id);
      if (!p || !p.alive || !p.opts || !p.opts.includes(ai)) return;
      this.evolveTo(p, ai);
    }

    evolveTo(p, ai) {
      const def = ANIMALS[ai];
      const hpFrac = p.hp / 100;
      this.releaseGrab(p);
      this.setAnimal(p, ai);
      p.opts = null;
      p.hp = Math.max(60, hpFrac * 100);
      p.bar = 100;
      p.invulnUntil = this.time + EVOLVE_INVULN;
      p.abCd = 0;
      const here = biomeAt(p.x, p.y);
      const home = def.b;
      const ok = home === here || (home === 'volcano' && (here === 'land' || here === 'volcano')) || (home === 'land' && here === 'volcano');
      if (!ok) {
        const pt = home === 'volcano' ? this.randIn('volcano') : this.safePoint(home);
        p.x = pt.x; p.y = pt.y; p.vx = 0; p.vy = 0;
        this.fx.push(['roar', p.x | 0, p.y | 0, p.r * 2 | 0, 0]);
      }
      this.events.push({ type: 'evolve', id: p.id, a: ai });
    }

    // ---------------- 狀態判斷 ----------------
    isFlying(p) {
      return (p.st && p.st.s === 'fly') || (p.leap && p.leap.fly) || !!p.carriedBy || p.tossT > 0;
    }
    isInvuln(p) {
      return this.time < p.protUntil || this.time < p.invulnUntil || !!p.leap || p.hidden;
    }
    canAct(p) {
      return p.alive && p.stunT <= 0 && !p.grabbedBy && p.immobT <= 0;
    }
    srcOf(p) {
      return { id: p.id, tier: p.tier, buff: p.buff, x: p.x, y: p.y, ang: p.ang, r: p.r };
    }

    // ---------------- 傷害 ----------------
    damage(o, amount, srcId, type) {
      if (!o.alive || amount <= 0) return;
      if (this.time < o.protUntil || this.time < o.invulnUntil) return;
      if (o.volHide) return;
      if (o.st) {
        if (o.st.s === 'shell') amount *= 0.25;
        else if (o.st.s === 'roll') amount *= 0.5;
      }
      o.hp -= amount;
      o.hurtT = 0.25;
      o.lastDmgType = type;
      if (srcId) { o.lastHitBy = srcId; o.lastHitAt = this.time; }
      if (o.def.ab.p === 'hurtSprint' && type === 'bite') { o.sprintT = 1.2; o.sprintMult = 1.9; }
      if (o.def.ab.autoHurt && o.inkCd <= 0 && type === 'bite') {
        o.inkCd = 6;
        this.addZone('ink', o.x, o.y, 110, 3, { slow: 0.5 }, o.id, o.tier);
      }
      if (o.hp <= 0) this.kill(o, type);
    }

    kill(o, cause) {
      if (!o.alive) return;
      o.alive = false;
      this.releaseGrab(o);
      if (o.grabbedBy) {
        const g = this.players.get(o.grabbedBy);
        if (g) g.grab = null;
        o.grabbedBy = 0;
      }
      const fire = cause === 'fire';
      if (fire) {
        this.spawnFood('meatBig', o.x + 10, o.y, { xp: Math.round(25 + o.xp * 0.15), ttl: this.time + 60 });
        this.spawnFood('meatSmall', o.x - 18, o.y + 14, { xp: Math.round(8 + o.xp * 0.05), ttl: this.time + 60 });
        this.spawnFood('bone', o.x - 6, o.y - 20, { xp: Math.round(30 + o.xp * 0.12), ttl: this.time + 60 });
      } else {
        const n = clamp(1 + Math.floor(o.tier / 3), 1, 5);
        const each = Math.round((10 + o.xp * 0.2) / n);
        for (let i = 0; i < n; i++) {
          const a = rand(0, 6.28), d = rand(o.r * 0.3, o.r * 1.4);
          this.spawnFood(i === 0 && o.tier >= 6 ? 'meatBig' : 'meatSmall', o.x + Math.cos(a) * d, o.y + Math.sin(a) * d, { xp: each, ttl: this.time + 60 });
        }
      }
      let killer = null;
      if (o.lastHitBy && this.time - o.lastHitAt < 8) killer = this.players.get(o.lastHitBy);
      if (killer && killer.alive && killer !== o) {
        killer.kills++;
        killer.xp += Math.round(o.xp * 0.3 + 20 * (o.tier + 1));
      }
      if (o.isBot) o.respawnAt = this.time + rand(2, 5);
      this.events.push({
        type: 'kill', victim: o.id, victimName: o.name, victimA: o.a,
        killer: killer ? killer.id : 0, killerName: killer ? killer.name : '', killerA: killer ? killer.a : -1,
        cause, xp: Math.round(o.xp), kills: o.kills, time: Math.round(this.time - o.spawnTime),
      });
    }

    // 套用技能效果到目標
    applyHit(src, o, spec, ox, oy, kx, ky) {
      if (!o.alive || o.id === src.id) return false;
      if (o.hidden && !spec.eject) return false;
      if (o.leap || o.volHide) return false;
      if (this.isFlying(o) && !spec.dmgAll && !spec.air) return false;
      if (this.time < o.protUntil || this.time < o.invulnUntil) return false;
      const rel = o.tier - src.tier;
      const maxRel = spec.maxRel != null ? spec.maxRel : 3;
      if (rel > maxRel && !spec.dmgAll) return false;
      if (spec.eject && (o.st && o.st.s === 'dig' || o.inHole)) {
        if (o.st && o.st.s === 'dig') o.st = null;
        o.holeBan = this.time + 3;
        o.hidden = false;
      }
      const b = src.buff || 1;
      if (spec.stun) o.stunT = Math.max(o.stunT, spec.stun * (rel > 0 ? 0.6 : 1));
      if (spec.freeze && !o.def.p.cold) o.freezeT = Math.max(o.freezeT, spec.freeze);
      if (spec.freeze && o.def.p.cold) o.freezeT = Math.max(o.freezeT, spec.freeze * 0.4);
      if (spec.burn && !o.def.p.fireImmune) { o.burnT = Math.max(o.burnT, spec.burn); o.lastHitBy = src.id; o.lastHitAt = this.time; }
      if (spec.poison && !o.def.p.poisonImmune) o.poisonT = Math.max(o.poisonT, spec.poison);
      if (spec.shiver) o.shiverT = Math.max(o.shiverT, spec.shiver);
      if (spec.slow) { o.slimeT = Math.max(o.slimeT, spec.slow); }
      if (spec.bleed) o.bleedT = Math.max(o.bleedT, spec.bleed);
      if (spec.knock) {
        let nx = kx, ny = ky;
        if (nx == null) { nx = o.x - ox; ny = o.y - oy; }
        const l = Math.hypot(nx, ny) || 1;
        const k = spec.knock * (rel > 0 ? 0.35 : 1);
        o.vx += nx / l * k; o.vy += ny / l * k;
      }
      if (spec.pull && rel < 0) {
        const l = Math.hypot(src.x - o.x, src.y - o.y) || 1;
        o.vx += (src.x - o.x) / l * 220; o.vy += (src.y - o.y) / l * 220;
      }
      if (spec.toss && rel < 0) o.tossT = 0.7;
      if (spec.ink) this.addZone('ink', o.x, o.y, 100, 3, { slow: 0.5 }, src.id, src.tier);
      if (spec.dmg && (rel < 0 || spec.dmgAll)) {
        const dmg = spec.dmg * b * (rel >= 0 ? 0.5 : 1);
        this.damage(o, dmg, src.id, spec.burn ? 'fire' : 'ability');
      } else {
        o.lastHitBy = src.id; o.lastHitAt = this.time;
      }
      return true;
    }

    hitNpcs(src, x, y, r, spec) {
      if (!spec.dmg && !spec.stun) return;
      for (const n of this.npcs.values()) {
        if (n.owner === src.id) continue;
        const def = NPCS[n.kind];
        if (dist2(n.x, n.y, x, y) > (r + def.r) ** 2) continue;
        if (n.kind === 'ostrichBaby' || spec.dmg) {
          this.npcs.delete(n.id);
          const p = this.players.get(src.id);
          if (p && p.alive && def.xp && p.tier >= def.t) p.xp += def.xp;
        }
      }
    }

    // ---------------- 能力 ----------------
    useAbility(p) {
      const spec = p.def.ab;
      if (!spec || spec.k === 'passive') return;
      if (p.abCd > 0 || !this.canAct(p) || p.shiverT > 0 || p.hidden && !(p.st && p.st.s === 'dig')) return;
      this.run(p, spec);
      p.abCd = (spec.cd || 5) / (p.buff > 1 ? 1.15 : 1);
    }

    run(p, s) {
      if (s.delay) {
        p.delayed.push({ at: this.time + s.delay, spec: Object.assign({}, s, { delay: 0 }) });
        return;
      }
      const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
      const sc = Math.max(0.85, p.r / 50);
      switch (s.k) {
        case 'multi':
          for (const sub of s.list) this.run(p, sub);
          break;
        case 'sprint':
          p.sprintT = s.dur; p.sprintMult = s.mult;
          if (p.def.id === 'trout') p.bar = Math.max(0, p.bar - 4);
          break;
        case 'charge':
          p.charge = { until: this.time + s.dur, spec: s, ang: p.ang };
          p.sprintT = s.dur; p.sprintMult = s.mult;
          break;
        case 'aoe': {
          const reps = s.repeat || 1;
          for (let i = 0; i < reps; i++) {
            if (i === 0) this.doAoe(p, s);
            else p.delayed.push({ at: this.time + i * (s.every || 0.4), spec: Object.assign({}, s, { repeat: 1 }) });
          }
          if (s.selfSlow) { p.slowT = Math.max(p.slowT, reps * (s.every || 0.4) + 1.5); p.slowF = s.selfSlow; }
          break;
        }
        case 'proj': {
          const n = s.n || 1;
          const back = s.sp < 0;
          for (let i = 0; i < n; i++) {
            const a = p.ang + (back ? Math.PI : 0) + (i - (n - 1) / 2) * (s.spread || 0);
            const sp = Math.abs(s.sp);
            const r = s.r * Math.max(1, p.r / 60);
            const ox = sp === 0 ? 0 : Math.cos(a) * (p.r + r * 0.5);
            const oy = sp === 0 ? 0 : Math.sin(a) * (p.r + r * 0.5);
            this.addProj(s.kind, p.x + ox, p.y + oy, Math.cos(a) * sp, Math.sin(a) * sp, r, s.life, s, this.srcOf(p));
          }
          if (s.selfBack) { p.vx -= dx * 160; p.vy -= dy * 160; }
          break;
        }
        case 'zone': {
          const r = s.zone === 'hole' ? s.r : s.r * sc;
          let x = p.x, y = p.y;
          if (s.at === 'front') { x += dx * (p.r + r * 0.7); y += dy * (p.r + r * 0.7); }
          if (s.at === 'behind') { x -= dx * (p.r + r * 0.5); y -= dy * (p.r + r * 0.5); }
          this.addZone(s.zone, x, y, r, s.life, s, p.id, p.tier);
          break;
        }
        case 'state':
          p.st = { s: s.s, until: this.time + s.dur, spec: s, hold: !!s.hold };
          break;
        case 'grab': this.doGrab(p, s); break;
        case 'leap': {
          const d = s.dist * Math.max(1, sc * 0.9);
          p.leap = {
            sx: p.x, sy: p.y, ex: clamp(p.x + dx * d, p.r, W - p.r), ey: clamp(p.y + dy * d, p.r, W - p.r),
            t0: this.time, dur: s.dur, spec: s, fly: !!s.fly,
          };
          break;
        }
        case 'digFood': {
          const b = biomeAt(p.x, p.y);
          const inMud = this.terrain.mud.some((m) => dist2(p.x, p.y, m.x, m.y) < m.r * m.r);
          const pool = inMud ? ['carrot', 'mushBush', 'mushSmall'] :
            b === 'ocean' ? ['kelpSmall', 'kelpSmall', 'kelpBig'] :
              b === 'arctic' ? ['chestnut', 'blueberry', 'snowberry', 'pear'] :
                b === 'desert' ? ['orange', 'dragonfruit', 'aloe'] : ['berry', 'mushSmall', 'raspberry', 'mushRed'];
          for (let i = 0; i < (s.n || 3); i++) {
            const a = p.ang + rand(-1, 1), d = p.r + rand(10, 40);
            this.spawnFood(pool[Math.floor(Math.random() * pool.length)], p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, { ttl: this.time + 20 });
          }
          this.fx.push(['stomp', p.x | 0, p.y | 0, p.r * 1.5 | 0, 0]);
          break;
        }
        case 'summon':
          for (let i = 0; i < (s.n || 1); i++) {
            this.addNpc(s.kind, p.x - dx * p.r + rand(-20, 20), p.y - dy * p.r + rand(-20, 20), { owner: p.id, life: s.life, ownerTier: p.tier });
          }
          break;
      }
    }

    doAoe(p, s) {
      const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
      const r = s.r * Math.max(0.85, p.r / 50);
      const centers = [];
      if (s.side) {
        centers.push([p.x - dy * p.r * 1.1, p.y + dx * p.r * 1.1]);
        centers.push([p.x + dy * p.r * 1.1, p.y - dx * p.r * 1.1]);
      } else {
        const off = (s.off || 0) * p.r;
        centers.push([p.x + dx * off, p.y + dy * off]);
      }
      const src = this.srcOf(p);
      for (const [cx, cy] of centers) {
        this.fx.push([s.fx || 'roar', cx | 0, cy | 0, r | 0, Math.round(p.ang * 100)]);
        for (const o of this.players.values()) {
          if (o === p || !o.alive) continue;
          if (dist2(o.x, o.y, cx, cy) > (r + o.r * 0.8) ** 2) continue;
          this.applyHit(src, o, s, cx, cy);
        }
        this.hitNpcs(src, cx, cy, r, s);
      }
    }

    doGrab(p, s) {
      const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
      const reach = s.range * Math.max(1, p.r / 50);
      const fx = p.x + dx * (p.r + reach * 0.5), fy = p.y + dy * (p.r + reach * 0.5);
      let best = null, bd = Infinity;
      for (const o of this.players.values()) {
        if (o === p || !o.alive || o.hidden || o.grabbedBy || o.leap || this.isInvuln(o)) continue;
        if (this.isFlying(o) && !s.carry) continue;
        if (!s.any && o.tier >= p.tier) continue;
        const d = dist2(o.x, o.y, fx, fy);
        if (d < (reach + o.r) ** 2 && d < bd) { bd = d; best = o; }
      }
      if (s.carry) p.st = { s: 'fly', until: this.time + (best ? s.dur : 1.5), spec: s, hold: false };
      if (!best) return;
      p.grab = { id: best.id, until: this.time + s.dur, spec: s, meatT: 0 };
      best.grabbedBy = p.id;
      if (s.carry) best.carriedBy = p.id;
      best.stunT = Math.max(best.stunT, 0.5);
      this.fx.push(['slash', best.x | 0, best.y | 0, best.r * 1.4 | 0, 0]);
    }

    releaseGrab(p) {
      if (!p.grab) return;
      const o = this.players.get(p.grab.id);
      const s = p.grab.spec;
      p.grab = null;
      if (!o) return;
      o.grabbedBy = 0;
      if (o.carriedBy) {
        o.carriedBy = 0;
        if (o.alive) {
          o.stunT = Math.max(o.stunT, s.dropStun || 1.5);
          this.fx.push(['stomp', o.x | 0, o.y | 0, o.r * 2 | 0, 0]);
          this.damage(o, s.dropDmg || 10, p.id, 'ability');
        }
      }
      if (o.alive) {
        if (s.bleed) o.bleedT = Math.max(o.bleedT, s.bleed);
        if (s.sweat) o.sweatT = Math.max(o.sweatT, s.sweat);
        o.vx += Math.cos(p.ang) * 200; o.vy += Math.sin(p.ang) * 200;
        o.stunT = Math.max(o.stunT, 0.6);
      }
    }

    addProj(kind, x, y, vx, vy, r, life, spec, src) {
      const pr = { id: this.nextId++, kind, x, y, vx, vy, r, r0: r, life, life0: life, spec, src, hits: new Set() };
      this.projs.set(pr.id, pr);
      return pr;
    }

    addZone(kind, x, y, r, life, spec, owner, ownerTier) {
      const z = { id: this.nextId++, kind, x, y, r, life, life0: life, spec: spec || {}, owner: owner || 0, ownerTier: ownerTier != null ? ownerTier : 99 };
      this.zones.set(z.id, z);
      return z;
    }

    spray(p) {
      if (p.sprayCd > 0 || p.bar < SPRAY_COST || !this.canAct(p) || p.hidden) return;
      p.sprayCd = SPRAY_CD;
      p.bar -= SPRAY_COST;
      const fire = !!p.def.p.fire;
      const src = this.srcOf(p);
      for (let i = 0; i < 5; i++) {
        const a = p.ang + (i - 2) * 0.16 + rand(-0.05, 0.05);
        const sp = rand(480, 560);
        this.addProj(fire ? 'fire' : 'water', p.x + Math.cos(a) * p.r, p.y + Math.sin(a) * p.r, Math.cos(a) * sp + p.vx * 0.5, Math.sin(a) * sp + p.vy * 0.5,
          10 + p.r * 0.12, 0.55, fire ? { burn: 2.5, dmg: 2, dmgAll: 1, air: 1, spray: 1 } : { knock: 90, water: 1, spray: 1, air: 1 }, src);
      }
    }

    // ---------------- 每幀更新 ----------------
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

      for (const p of list) if (p.isBot) this.think(p);
      for (const p of list) this.updatePlayer(p, dt);
      for (const p of list) if (p.alive) this.updateGrab(p, dt);
      this.collide(list);
      for (const p of list) if (p.alive) this.bite(p, list);
      for (const p of list) if (p.alive) this.eat(p);
      this.updateProjs(dt);
      this.updateZones(dt);
      this.updateNpcs(dt, list);
      this.updateVolcanoes(dt);
      for (const p of list) if (p.alive) this.progress(p, dt);

      for (const f of this.food.values()) if (f.ttl && this.time > f.ttl) this.removeFood(f);
      this.refillFood(2);
    }

    updatePlayer(p, dt) {
      const t = this.time;
      // 計時器
      p.dashCd = Math.max(0, p.dashCd - dt);
      p.dashT = Math.max(0, p.dashT - dt);
      p.abCd = Math.max(0, p.abCd - dt);
      p.sprayCd = Math.max(0, p.sprayCd - dt);
      p.biteCd = Math.max(0, p.biteCd - dt);
      p.eatCd = Math.max(0, p.eatCd - dt);
      p.inkCd = Math.max(0, p.inkCd - dt);
      for (const k of ['stunT', 'freezeT', 'poisonT', 'bleedT', 'slowT', 'shiverT', 'sweatT', 'immobT', 'slimeT', 'speedT', 'regenT', 'hurtT', 'sprintT', 'tossT']) {
        if (p[k] > 0) p[k] = Math.max(0, p[k] - dt);
      }

      // 延遲動作
      if (p.delayed.length) {
        const due = p.delayed.filter((d) => d.at <= t);
        p.delayed = p.delayed.filter((d) => d.at > t);
        for (const d of due) if (p.alive) this.run(p, d.spec);
      }

      // 技能（W）
      if (p.wHeld && !p.wPrev) this.useAbility(p);
      if (p.st) {
        const end = t >= p.st.until || (p.st.hold && !p.wHeld && t - (p.st.until - p.st.spec.dur) > 0.15);
        if (end || !p.alive) this.endState(p);
      }
      p.wPrev = p.wHeld;
      if (p.sprayReq) { this.spray(p); p.sprayReq = false; }

      // 跳躍
      if (p.leap) {
        const L = p.leap;
        const k = (t - L.t0) / L.dur;
        if (k >= 1) {
          p.x = L.ex; p.y = L.ey; p.leap = null;
          const s = L.spec;
          const src = this.srcOf(p);
          this.fx.push(['stomp', p.x | 0, p.y | 0, (s.r + p.r) | 0, 0]);
          for (const o of this.players.values()) {
            if (o !== p && o.alive && dist2(o.x, o.y, p.x, p.y) < (s.r + p.r + o.r) ** 2) this.applyHit(src, o, s, p.x, p.y);
          }
          this.hitNpcs(src, p.x, p.y, s.r + p.r, s);
        } else {
          p.x = L.sx + (L.ex - L.sx) * k;
          p.y = L.sy + (L.ey - L.sy) * k;
          return;
        }
      }

      if (p.grabbedBy) return; // 被抓住時位置由抓的人決定

      // 衝刺（左鍵 / 空白鍵）
      const base = tierSpeed(p.tier) * (p.def.p.fast || 1) * (p.buff > 1 ? 1.05 : 1);
      if (p.dashReq) {
        p.dashReq = false;
        if (p.dashCd <= 0 && this.canAct(p) && p.shiverT <= 0 && !(p.st && p.st.s === 'shell')) {
          p.dashCd = DASH_CD;
          p.dashT = 0.18;
          p.vx += Math.cos(p.ang) * base * 1.5;
          p.vy += Math.sin(p.ang) * base * 1.5;
          p.bar = Math.max(0, p.bar - 0.4);
        }
      }

      // 轉向
      if (p.charge) {
        if (t >= p.charge.until) p.charge = null;
        else if (!p.charge.spec.lock) p.ang += clamp(angDiff(p.ang, p.inAng), -4 * dt, 4 * dt);
      } else if (this.canAct(p)) {
        p.ang += clamp(angDiff(p.ang, p.inAng), -10 * dt, 10 * dt);
      }

      // 地形
      const b = biomeAt(p.x, p.y);
      const flyer = p.def.p.flyer || this.isFlying(p);
      let terr = 1;
      const def = p.def;
      if (!flyer) {
        if (b === 'ocean') terr = def.p.sea ? 1.15 : def.p.swim ? 1 : p.lava ? 0.5 : 0.65;
        else if (def.p.sea) terr = def.p.land ? 0.85 : 0.5;
        const inMud = this.terrain.mud.some((m) => dist2(p.x, p.y, m.x, m.y) < m.r * m.r) ||
          [...this.zones.values()].some((z) => z.kind === 'mud' && dist2(p.x, p.y, z.x, z.y) < z.r * z.r);
        if (inMud) terr *= def.p.mud ? 1.1 : 0.6;
      } else if (p.lava && b === 'ocean') terr = 0.6;

      let mult = terr;
      if (p.freezeT > 0) mult *= 0.5;
      if (p.slowT > 0) mult *= p.slowF || 0.5;
      if (p.speedT > 0) mult *= 1.25;
      if (p.sprintT > 0) mult *= p.sprintMult;
      if (p.st) {
        const s = p.st.s;
        if (s === 'shell') mult *= 0.4;
        else if (s === 'dig') mult *= 0.75;
        else if (s === 'inflate') mult *= 0.5;
        else if (s === 'roll') mult *= 1.7;
        else if (s === 'slide') mult *= b === 'arctic' ? 1.7 : 1.2;
        else if (s === 'fly') mult *= 1.1;
      }

      const control = this.canAct(p) ? 1 : 0;
      const throttle = p.charge ? 1 : p.throttle;
      const speed = base * mult * throttle * control;
      const tvx = Math.cos(p.ang) * speed, tvy = Math.sin(p.ang) * speed;
      const acc = p.slimeT > 0 || (p.st && p.st.s === 'slide') ? 2.2 : p.dashT > 0 ? 1.5 : 7;
      const k = Math.min(1, dt * acc);
      p.vx += (tvx - p.vx) * k;
      p.vy += (tvy - p.vy) * k;
      p.x = clamp(p.x + p.vx * dt, p.r, W - p.r);
      p.y = clamp(p.y + p.vy * dt, p.r, W - p.r);

      this.updateEnvironment(p, dt, b, flyer);
    }

    endState(p) {
      const st = p.st;
      p.st = null;
      if (st && st.spec.endAoe) this.doAoe(p, st.spec.endAoe);
      if (st && st.s === 'dig' && st.spec.mud) this.addZone('mud', p.x, p.y, 60, 8, {}, p.id, p.tier);
    }

    updateEnvironment(p, dt, b, flyer) {
      const t = this.terrain;
      const def = p.def;
      // 躲藏洞
      p.inHole = false;
      if (!flyer && this.time >= p.holeBan) {
        for (const h of t.holes) {
          if (p.r <= h.r * 1.1 && dist2(p.x, p.y, h.x, h.y) < h.r * h.r) { p.inHole = true; break; }
        }
        if (!p.inHole) {
          for (const z of this.zones.values()) {
            if (z.kind === 'hole' && p.r <= z.r * 1.15 && dist2(p.x, p.y, z.x, z.y) < z.r * z.r) { p.inHole = true; break; }
          }
        }
      }
      // 黑龍躲進火山口
      const dv2 = dist2(p.x, p.y, VOL.x, VOL.y);
      p.volHide = !!def.p.volcanoHide && dv2 < VOL.crater * VOL.crater;
      p.hidden = p.inHole || p.volHide || (p.st && p.st.s === 'dig');

      // 水分 / 岩漿條
      let drain = 1.0 * (def.p.thirst || 1);
      let refill = 0;
      const inPuddle = t.puddles.some((w) => dist2(p.x, p.y, w.x, w.y) < w.r * w.r);
      let inLava = false;
      for (const l of t.lavaPits) if (dist2(p.x, p.y, l.x, l.y) < l.r * l.r) { inLava = true; break; }
      let inSnowCore = false;
      for (const v of t.snowVolcanoes) if (dist2(p.x, p.y, v.x, v.y) < v.core * v.core) { inSnowCore = true; break; }
      const inCrater = dv2 < VOL.crater * VOL.crater;

      if (p.lava) {
        if (b === 'volcano' || inLava || inSnowCore) refill = 22;
        else if (dv2 < (VOL.r + 500) ** 2) refill = 3;
        if (b === 'ocean' || inPuddle) drain *= 3;
        if (b === 'arctic') drain *= 1.6;
      } else {
        if (b === 'ocean' || inPuddle) refill = 30;
        if (def.p.sea && b !== 'ocean') drain *= def.p.land ? 1.3 : 3;
        if (b === 'desert' && !def.p.heat) drain *= 1.9;
        if (b === 'volcano' && !def.p.fireImmune) drain *= 2.2;
        if (b === 'arctic' && !def.p.cold) drain *= 1.3;
      }
      if (p.sweatT > 0) drain *= 3;
      p.bar = clamp(p.bar - drain * dt + refill * dt, 0, 100);
      if (p.bar <= 0) this.damage(p, 5 * dt, 0, 'thirst');

      // 寒冷：非雪地動物在雪地會週期性結凍
      if (b === 'arctic' && !def.p.cold && !def.p.fire && !flyer) {
        p.coldT += dt;
        if (p.coldT > 7) { p.coldT = 0; p.freezeT = Math.max(p.freezeT, 1.2); this.damage(p, 3, 0, 'cold'); }
      } else p.coldT = 0;

      // 岩漿、火山口
      if (!def.p.fireImmune && !p.hidden) {
        if (!flyer && (inLava || inSnowCore)) p.burnT = Math.max(p.burnT, 1.5);
        if (inCrater && !flyer) { p.burnT = Math.max(p.burnT, 2); this.damage(p, 12 * dt, 0, 'fire'); }
      }

      // 持續傷害
      if (p.burnT > 0) {
        if (def.p.fireImmune) p.burnT = 0;
        else if (b === 'ocean' || inPuddle) p.burnT = 0;
        else this.damage(p, 6 * dt, 0, 'fire');
      }
      if (p.poisonT > 0) this.damage(p, 4 * dt, 0, 'poison');
      if (p.bleedT > 0) this.damage(p, 3 * dt, 0, 'bleed');
      if (p.freezeT > 0 && !def.p.cold) this.damage(p, 1.5 * dt, 0, 'cold');

      // 回血
      if (p.alive && p.bar > 25 && p.burnT <= 0 && p.poisonT <= 0 && p.bleedT <= 0 && this.time - p.lastHitAt > 3) {
        p.hp = Math.min(100, p.hp + 3 * dt);
      }
      if (p.alive && p.regenT > 0) p.hp = Math.min(100, p.hp + 5 * dt);
      if (p.lava && p.alive && (b === 'volcano' || inLava)) p.hp = Math.min(100, p.hp + 4 * dt);
    }

    updateGrab(p, dt) {
      // 衝鋒撞擊
      if (p.charge) {
        const s = p.charge.spec;
        const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
        for (const o of this.players.values()) {
          if (o === p || !o.alive || o.hidden) continue;
          const ddx = o.x - p.x, ddy = o.y - p.y;
          if (ddx * ddx + ddy * ddy > (p.r + o.r + 6) ** 2) continue;
          if (ddx * dx + ddy * dy < 0) continue;
          if (this.applyHit(this.srcOf(p), o, s, p.x, p.y, dx, dy)) {
            this.fx.push(['kick', o.x | 0, o.y | 0, o.r * 1.5 | 0, 0]);
            p.charge = null;
            p.sprintT = 0;
            break;
          }
        }
      }
      // 膨脹 / 偽裝的接觸效果
      if (p.st && p.st.spec.contact) {
        for (const o of this.players.values()) {
          if (o === p || !o.alive || o.hidden) continue;
          const rr = p.r * (p.st.s === 'inflate' ? 1.5 : 1) + o.r;
          if (dist2(o.x, o.y, p.x, p.y) > rr * rr) continue;
          if ((p.contactCd[o.id] || 0) > this.time) continue;
          p.contactCd[o.id] = this.time + 1.2;
          this.applyHit(this.srcOf(p), o, Object.assign({ maxRel: 4 }, p.st.spec.contact), p.x, p.y);
          if (p.st.s === 'disguise') { this.endState(p); break; }
        }
      }
      if (!p.grab) return;
      const g = p.grab;
      const o = this.players.get(g.id);
      if (!o || !o.alive || this.time >= g.until || p.stunT > 0) {
        if (o) this.releaseGrab(p);
        else p.grab = null;
        return;
      }
      const s = g.spec;
      const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
      const shake = s.shake ? Math.sin(this.time * 18) * o.r * 0.6 : 0;
      o.x = clamp(p.x + dx * (p.r + o.r * 0.55) - dy * shake, o.r, W - o.r);
      o.y = clamp(p.y + dy * (p.r + o.r * 0.55) + dx * shake, o.r, W - o.r);
      o.vx = p.vx; o.vy = p.vy;
      o.stunT = Math.max(o.stunT, 0.3);
      this.damage(o, (s.dps || 0) * dt * (p.buff || 1), p.id, 'ability');
      if (s.meat) {
        g.meatT += dt;
        if (g.meatT > 0.6 && o.alive) {
          g.meatT = 0;
          const a = rand(0, 6.28);
          this.spawnFood('meatSmall', o.x + Math.cos(a) * o.r, o.y + Math.sin(a) * o.r, { xp: Math.round(5 + o.xp * 0.01), ttl: this.time + 30 });
        }
      }
    }

    collide(list) {
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (!a.alive || a.hidden || a.grabbedBy || a.leap) continue;
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (!b.alive || b.hidden || b.grabbedBy || b.leap) continue;
          if (this.isFlying(a) !== this.isFlying(b)) continue;
          const ra = a.r * (a.st && a.st.s === 'inflate' ? 1.5 : 1);
          const rb = b.r * (b.st && b.st.s === 'inflate' ? 1.5 : 1);
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d >= ra + rb || d === 0) continue;
          const over = ra + rb - d;
          const wa = rb * rb / (ra * ra + rb * rb);
          const nx = dx / d, ny = dy / d;
          a.x -= nx * over * wa; a.y -= ny * over * wa;
          b.x += nx * over * (1 - wa); b.y += ny * over * (1 - wa);
          // 水母觸手螫人
          for (const [j1, j2] of [[a, b], [b, a]]) {
            if (!j1.def.p.sting) continue;
            const bx = j2.x - j1.x, by = j2.y - j1.y;
            if (bx * Math.cos(j1.ang) + by * Math.sin(j1.ang) > 0) continue;
            if ((j1.contactCd[j2.id] || 0) > this.time) continue;
            j1.contactCd[j2.id] = this.time + 1;
            this.applyHit(this.srcOf(j1), j2, { dmg: 6, poison: 2, maxRel: 6, dmgAll: 1 }, j1.x, j1.y);
            j2.xp = Math.max(0, j2.xp - 3);
          }
        }
      }
    }

    // 咬：比你低階 → 扣血；比你高階（紅色）→ 只能咬尾巴，獲得經驗值
    bite(p, list) {
      if (p.biteCd > 0 || !this.canAct(p) || p.hidden || p.grab || (p.st && (p.st.s === 'shell' || p.st.s === 'disguise'))) return;
      const pf = this.isFlying(p);
      const dx = Math.cos(p.ang), dy = Math.sin(p.ang);
      const mx = p.x + dx * p.r * 0.9, my = p.y + dy * p.r * 0.9;
      for (const o of list) {
        if (o === p || !o.alive || o.hidden || o.leap || o.grabbedBy === p.id) continue;
        if (this.isFlying(o) !== pf) continue;
        if (dist2(mx, my, o.x, o.y) > (o.r + 6) ** 2) continue;
        const rel = o.tier - p.tier;
        if (rel < 0) {
          if (this.isInvuln(o)) continue;
          const dmg = (14 + 5 * Math.min(4, -rel - 1)) * p.buff;
          if (p.def.p.poisonBite && !o.def.p.poisonImmune) o.poisonT = Math.max(o.poisonT, 3);
          if (p.def.p.freezeBite && !o.def.p.cold) o.freezeT = Math.max(o.freezeT, 2);
          if (p.def.p.fire && !o.def.p.fireImmune) o.burnT = Math.max(o.burnT, 2);
          o.vx += dx * 120; o.vy += dy * 120;
          p.biteCd = BITE_CD;
          this.fx.push(['bite', mx | 0, my | 0, o.r | 0, Math.round(p.ang * 100)]);
          this.damage(o, dmg, p.id, 'bite');
          return;
        }
        // 咬尾巴
        const tailOk = !o.def.p.notail && (rel > 0 || (rel === 0 && p.tier >= 14));
        if (!tailOk || this.isInvuln(o)) continue;
        const tx = o.x - Math.cos(o.ang) * o.r * 0.95, ty = o.y - Math.sin(o.ang) * o.r * 0.95;
        if (dist2(mx, my, tx, ty) > (o.r * 0.55 + 4) ** 2) continue;
        const gain = Math.round(clamp(o.xp * 0.02, 6, 400));
        p.xp += gain;
        o.xp = Math.max(0, o.xp - gain * 0.6);
        this.damage(o, 4 + p.tier * 0.4, p.id, 'tail');
        const nx = o.x - p.x, ny = o.y - p.y, l = Math.hypot(nx, ny) || 1;
        o.vx += nx / l * 160; o.vy += ny / l * 160;
        p.vx -= nx / l * 220; p.vy -= ny / l * 220;
        p.biteCd = 0.9;
        this.fx.push(['tail', tx | 0, ty | 0, o.r | 0, 0]);
        this.events.push({ type: 'tail', a: p.id, b: o.id, gain, aName: p.name, bName: o.name });
        return;
      }
    }

    eat(p) {
      if (p.hidden && !(p.st && p.st.s === 'dig' && false)) { if (p.hidden) return; }
      if (this.isFlying(p) || p.grabbedBy) return;
      const reach = p.r + 2;
      for (const f of this.food.values()) {
        const def = FOODS[f.f];
        const rr = reach + def.r * 0.5;
        if (dist2(p.x, p.y, f.x, f.y) > rr * rr) continue;
        if (def.t > p.tier) continue;
        if (def.bone && !p.def.p.bones) continue;
        if (def.repeat || def.bees) {
          if (p.eatCd > 0) continue;
          p.eatCd = 0.45;
          f.bites--;
          if (def.repeat) {
            p.xp += def.xp;
            p.hp = Math.min(100, p.hp + def.heal);
            this.fx.push(['sparkle', f.x | 0, f.y | 0, def.r | 0, 0]);
          } else {
            const n = 1 + (Math.random() < 0.5 ? 1 : 0);
            for (let i = 0; i < n; i++) this.addNpc('bee', f.x + rand(-10, 10), f.y + rand(-10, 10), { target: p.id });
            if (f.bites <= 0) p.xp += def.xp + 40;
          }
          if (f.bites <= 0) this.removeFood(f);
          continue;
        }
        this.removeFood(f);
        p.xp += f.xp;
        if (def.w && !p.lava) p.bar = Math.min(100, p.bar + def.w);
        if (def.lavaGain && p.lava) p.bar = Math.min(100, p.bar + def.lavaGain);
        if (def.heal) p.hp = Math.min(100, p.hp + def.heal);
        if (def.buff === 'speed') p.speedT = 5;
        if (def.buff === 'regen') p.regenT = 6;
        if (def.hurt) this.damage(p, def.hurt, 0, 'cactus');
      }
      // 吃 NPC（海蛞蝓、蜜蜂）
      for (const n of this.npcs.values()) {
        const def = NPCS[n.kind];
        if (!def.xp || p.tier < def.t || n.owner === p.id) continue;
        const rr = p.r + def.r * 0.5;
        if (dist2(p.x, p.y, n.x, n.y) > rr * rr) continue;
        p.xp += def.xp;
        this.npcs.delete(n.id);
      }
    }

    updateProjs(dt) {
      for (const pr of this.projs.values()) {
        pr.life -= dt;
        const s = pr.spec;
        if (s.grow) pr.r += s.grow * dt;
        if (s.home) {
          let best = null, bd = 500 * 500;
          for (const o of this.players.values()) {
            if (!o.alive || o.id === pr.src.id || o.hidden) continue;
            const d = dist2(o.x, o.y, pr.x, pr.y);
            if (d < bd) { bd = d; best = o; }
          }
          if (best) {
            const sp = Math.hypot(pr.vx, pr.vy);
            const a = Math.atan2(pr.vy, pr.vx);
            const na = a + clamp(angDiff(a, Math.atan2(best.y - pr.y, best.x - pr.x)), -2.5 * dt, 2.5 * dt);
            pr.vx = Math.cos(na) * sp; pr.vy = Math.sin(na) * sp;
          }
        }
        pr.x += pr.vx * dt; pr.y += pr.vy * dt;
        const out = pr.x < 0 || pr.y < 0 || pr.x > W || pr.y > W;

        if (pr.kind === 'lavaBomb') {
          if (pr.life <= 0) {
            this.projs.delete(pr.id);
            this.fx.push(['stomp', pr.x | 0, pr.y | 0, 60, 0]);
            this.addZone('lavaSplash', pr.x, pr.y, 45, 5, { burn: 2 }, 0, 99);
            for (const o of this.players.values()) {
              if (o.alive && !o.hidden && dist2(o.x, o.y, pr.x, pr.y) < (55 + o.r) ** 2 && !o.def.p.fireImmune && !this.isInvuln(o)) {
                o.burnT = Math.max(o.burnT, 3);
                this.damage(o, 8, 0, 'fire');
              }
            }
            if (Math.random() < 0.08) this.spawnFood('lavaChunk', pr.x, pr.y, { ttl: this.time + 45 });
          }
          continue;
        }

        let dead = pr.life <= 0 || out;
        if (!dead) {
          // 水噴到可分裂的食物
          if (s.water) {
            for (const f of this.food.values()) {
              const def = FOODS[f.f];
              if (def.split && dist2(f.x, f.y, pr.x, pr.y) < (def.r + pr.r) ** 2) { this.splitFood(f); dead = true; break; }
            }
          }
          for (const o of this.players.values()) {
            if (dead && !s.pierce) break;
            if (!o.alive || o.id === pr.src.id || pr.hits.has(o.id) || o.hidden) continue;
            if (dist2(o.x, o.y, pr.x, pr.y) > (o.r + pr.r) ** 2) continue;
            pr.hits.add(o.id);
            if (s.water) {
              o.burnT = 0;
              if (o.lava) this.damage(o, 3, pr.src.id, 'ability');
              const l = Math.hypot(pr.vx, pr.vy) || 1;
              o.vx += pr.vx / l * 60; o.vy += pr.vy / l * 60;
              if (!s.pierce) dead = true;
              continue;
            }
            if (this.applyHit(pr.src, o, s, pr.x, pr.y, pr.vx, pr.vy) && !s.pierce) dead = true;
          }
          if (s.dmg) this.hitNpcs(pr.src, pr.x, pr.y, pr.r, s);
        }
        if (dead) {
          this.projs.delete(pr.id);
          if (s.zoneEnd) this.addZone(s.zoneEnd.zone, pr.x, pr.y, s.zoneEnd.r, s.zoneEnd.life, s.zoneEnd, pr.src.id, pr.src.tier);
        }
      }
    }

    updateZones(dt) {
      for (const z of this.zones.values()) {
        z.life -= dt;
        if (z.life <= 0) { this.zones.delete(z.id); continue; }
        if (z.kind === 'hole' || z.kind === 'mud') continue;
        const s = z.spec;
        const src = { id: z.owner, tier: z.ownerTier, buff: 1, x: z.x, y: z.y };
        for (const o of this.players.values()) {
          if (!o.alive || o.id === z.owner || o.hidden || this.isInvuln(o)) continue;
          if (dist2(o.x, o.y, z.x, z.y) > (z.r + o.r * 0.3) ** 2) continue;
          const lower = o.tier < z.ownerTier;
          const flying = this.isFlying(o) || o.def.p.flyer;
          switch (z.kind) {
            case 'stink':
              if (o.tier - z.ownerTier <= (s.maxRel || 8)) this.damage(o, (s.dps || 4) * dt, z.owner, 'ability');
              break;
            case 'ink': case 'dust':
              o.slowT = Math.max(o.slowT, 0.3); o.slowF = s.slow || 0.5;
              break;
            case 'web':
              if (flying) break;
              if (lower) o.immobT = Math.max(o.immobT, 0.3);
              else {
                const l = Math.hypot(o.x - z.x, o.y - z.y) || 1;
                o.vx += (o.x - z.x) / l * 300 * dt * 10; o.vy += (o.y - z.y) / l * 300 * dt * 10;
                if (s.poison && !o.def.p.poisonImmune) o.poisonT = Math.max(o.poisonT, s.poison);
              }
              break;
            case 'whirl': case 'sink': {
              if (flying && z.kind === 'whirl') break;
              const l = Math.hypot(z.x - o.x, z.y - o.y) || 1;
              if (lower) {
                o.vx += (z.x - o.x) / l * (s.pull || 250) * dt * 6;
                o.vy += (z.y - o.y) / l * (s.pull || 250) * dt * 6;
                if (s.dps) this.damage(o, s.dps * dt, z.owner, z.kind === 'sink' ? 'fire' : 'ability');
              } else if (s.stun) o.stunT = Math.max(o.stunT, s.stun);
              if (s.burn && !o.def.p.fireImmune) o.burnT = Math.max(o.burnT, s.burn);
              break;
            }
            case 'lavaSplash':
              if (!flying && !o.def.p.fireImmune) o.burnT = Math.max(o.burnT, 1.5);
              break;
          }
        }
      }
    }

    updateNpcs(dt, list) {
      for (const n of this.npcs.values()) {
        const def = NPCS[n.kind];
        n.hitCd = Math.max(0, n.hitCd - dt);
        if (def.life && this.time - n.born > (n.life || def.life)) { this.npcs.delete(n.id); continue; }
        let tx = null, ty = null;
        if (n.kind === 'seaSlug') {
          n.wander += rand(-0.6, 0.6) * dt;
          n.ang = n.wander;
          n.vx = Math.cos(n.ang) * def.sp; n.vy = Math.sin(n.ang) * def.sp;
          if (biomeAt(n.x + n.vx, n.y + n.vy) !== 'ocean') n.wander += Math.PI;
        } else {
          let target = n.target ? this.players.get(n.target) : null;
          if (!target || !target.alive || target.hidden || dist2(target.x, target.y, n.x, n.y) > 600 * 600 ||
            (n.kind === 'bee' && target.def.p.beeImmune)) {
            target = null;
            let bd = 380 * 380;
            for (const o of list) {
              if (!o.alive || o.hidden || o.id === n.owner) continue;
              if (n.kind === 'bee' && o.def.p.beeImmune) continue;
              if (n.kind === 'ostrichBaby' && o.tier > n.ownerTier) continue;
              const d = dist2(o.x, o.y, n.x, n.y);
              if (d < bd) { bd = d; target = o; }
            }
            n.target = target ? target.id : null;
          }
          if (target) { tx = target.x; ty = target.y; }
          else if (n.owner && this.players.get(n.owner)) { const o = this.players.get(n.owner); tx = o.x; ty = o.y; }
          if (tx != null) {
            const a = Math.atan2(ty - n.y, tx - n.x);
            n.ang = a;
            n.vx += (Math.cos(a) * def.sp - n.vx) * Math.min(1, dt * 4);
            n.vy += (Math.sin(a) * def.sp - n.vy) * Math.min(1, dt * 4);
          } else {
            n.vx *= 0.95; n.vy *= 0.95;
          }
          if (target && n.hitCd <= 0 && dist2(target.x, target.y, n.x, n.y) < (target.r + def.r) ** 2 && !this.isInvuln(target)) {
            n.hitCd = n.kind === 'bee' ? 1 : 0.8;
            this.damage(target, def.dmg, n.owner || 0, 'ability');
            if (n.kind === 'ostrichBaby') target.stunT = Math.max(target.stunT, 0.3);
            this.fx.push(['peck', target.x | 0, target.y | 0, 14, 0]);
          }
        }
        n.x = clamp(n.x + n.vx * dt, 5, W - 5);
        n.y = clamp(n.y + n.vy * dt, 5, W - 5);
      }
    }

    updateVolcanoes(dt) {
      const v = this.volcano;
      const t = this.time;
      if (!v.until && t >= v.next - 3 && !v.warnAt) {
        v.warnAt = t;
        this.events.push({ type: 'volcano', warn: 1 });
      }
      if (t >= v.next && !v.until) {
        v.until = t + 7;
        this.events.push({ type: 'volcano', erupt: 1 });
      }
      if (v.until) {
        v.bombT -= dt;
        while (v.bombT <= 0) {
          v.bombT += 0.08;
          this.lavaBomb(VOL.x, VOL.y, VOL.crater * 0.5, rand(VOL.crater + 50, 1250));
        }
        if (t >= v.until) {
          v.until = 0; v.warnAt = 0; v.next = t + rand(28, 50);
        }
      }
      for (const s of this.terrain.snowVolcanoes) {
        if (!s.until && t >= s.next) s.until = t + 3;
        if (s.until) {
          s.bombT = (s.bombT || 0) - dt;
          while (s.bombT <= 0) { s.bombT += 0.3; this.lavaBomb(s.x, s.y, s.core * 0.5, rand(s.r, 360)); }
          if (t >= s.until) { s.until = 0; s.next = t + rand(22, 45); }
        }
      }
    }

    lavaBomb(cx, cy, r0, dist) {
      const a = rand(0, Math.PI * 2);
      const sx = cx + Math.cos(a) * r0, sy = cy + Math.sin(a) * r0;
      const ex = cx + Math.cos(a) * dist, ey = cy + Math.sin(a) * dist;
      const life = rand(1, 1.6);
      this.addProj('lavaBomb', sx, sy, (ex - sx) / life, (ey - sy) / life, 16, life, {}, { id: 0, tier: 99 });
    }

    progress(p, dt) {
      if (p.tier >= 13) p.xp -= p.xp * 0.0008 * dt;
      if (p.tier < MAX_TIER && p.xp >= TIER_XP[p.tier + 1]) {
        if (!p.opts) {
          p.opts = D.evolveOptions(p.tier, biomeAt(p.x, p.y));
          p.optsAt = this.time;
          if (!p.opts.length) p.opts = null;
          else this.events.push({ type: 'opts', id: p.id });
        } else if (p.isBot ? this.time - p.optsAt > 1 : this.time - p.optsAt > 25) {
          let pickI = 0;
          if (p.isBot) {
            const own = p.opts.filter((i) => ANIMALS[i].b === p.def.b || (p.def.b === 'volcano' && ANIMALS[i].b === 'land'));
            const pool = own.length && Math.random() < 0.75 ? own : p.opts;
            pickI = p.opts.indexOf(pool[Math.floor(Math.random() * pool.length)]);
          }
          this.evolveTo(p, p.opts[pickI]);
        }
      } else if (p.opts && p.xp < TIER_XP[p.tier + 1]) {
        p.opts = null;
      }
      if (p.tier > 0 && p.xp < TIER_XP[p.tier] * 0.8) {
        const prev = ANIMALS.filter((a) => !a.rare && a.t === p.tier - 1);
        const same = prev.find((a) => a.b === p.def.b) || prev.find((a) => a.b === 'land') || prev[0];
        this.setAnimal(p, same.i);
        p.opts = null;
        this.events.push({ type: 'devolve', id: p.id, a: same.i });
      }
    }

    // ---------------- 機器人 ----------------
    manageBots() {
      let humans = 0;
      const bots = [];
      for (const p of this.players.values()) {
        if (p.isBot) bots.push(p);
        else humans++;
      }
      const want = Math.max(this.minBots, this.botTarget - humans);
      if (bots.length < want) {
        this.addPlayer(BOT_NAMES[this.botNameIdx++ % BOT_NAMES.length], true);
      } else if (bots.length > want) {
        const v = bots.find((b) => !b.alive) || bots[bots.length - 1];
        this.removePlayer(v.id);
      }
    }

    think(p) {
      const ai = p.ai;
      const t = this.time;
      p.wHeld = false;
      if (p.opts) return;
      if (t < ai.next) { this.steer(p); return; }
      ai.next = t + rand(0.25, 0.5) + (1 - ai.skill) * 0.3;

      let threat = null, td = Infinity, prey = null, pd = Infinity;
      for (const o of this.players.values()) {
        if (o === p || !o.alive || o.hidden) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (o.tier > p.tier && d < 230 + o.r && d < td) { threat = o; td = d; }
        if (o.tier < p.tier && d < 320 && d < pd && !this.isInvuln(o)) { prey = o; pd = d; }
      }

      // 1. 逃跑（不是每次都會發現）
      if (threat && Math.random() < 0.5 + ai.skill * 0.5) {
        ai.mode = 'flee'; ai.target = threat.id; ai.until = t + rand(1.2, 2.5);
        if (td < threat.r + p.r + 60 && Math.random() < ai.skill) p.dashReq = true;
        const ab = p.def.ab;
        if (td < 180 && Math.random() < 0.3 * ai.skill && ab && ab.k !== 'passive' && ab.k !== 'digFood') p.wHeld = true;
      } else if (ai.mode === 'flee' && t > ai.until) ai.mode = 'roam';

      // 2. 喝水
      if (ai.mode !== 'flee' && p.bar < 35) {
        const w = this.nearestDrink(p);
        if (w) { ai.mode = 'drink'; ai.wp = w; }
      } else if (ai.mode === 'drink' && p.bar > 90) ai.mode = 'roam';

      // 3. 偶爾狩獵，但不會窮追不捨
      if (ai.mode !== 'flee' && ai.mode !== 'drink' && prey && t > ai.huntCd && Math.random() < ai.aggro) {
        ai.mode = 'hunt'; ai.target = prey.id; ai.until = t + rand(2, 4);
      }
      if (ai.mode === 'hunt') {
        const o = this.players.get(ai.target);
        if (!o || !o.alive || o.hidden || t > ai.until || Math.hypot(o.x - p.x, o.y - p.y) > 450) {
          ai.mode = 'roam'; ai.huntCd = t + rand(5, 10);
        } else {
          const d = Math.hypot(o.x - p.x, o.y - p.y);
          if (d < 140 && Math.random() < 0.25 * ai.skill) p.dashReq = true;
          const ab = p.def.ab;
          if (d < 160 && Math.random() < 0.25 * ai.skill && ab && ab.k !== 'passive') p.wHeld = true;
        }
      }

      // 4. 找食物 / 四處遊蕩
      if (ai.mode === 'roam' || ai.mode === 'eat') {
        const f = this.pickFood(p);
        if (f) { ai.mode = 'eat'; ai.target = f.id; }
        else if (!ai.wp || Math.hypot(ai.wp.x - p.x, ai.wp.y - p.y) < 120 || Math.random() < 0.05) {
          ai.mode = 'roam';
          let zone = p.def.b === 'volcano' ? (Math.random() < 0.5 ? 'volcano' : 'land') : p.def.b;
          if (Math.random() < 0.1) zone = BIOME_KEYS[Math.floor(Math.random() * 4)];
          ai.wp = this.randIn(zone);
        }
      }
      if (p.def.ab && p.def.ab.k === 'digFood' && ai.mode === 'roam' && Math.random() < 0.15) p.wHeld = true;
      if (Math.random() < 0.03) {
        const near = [...this.food.values()].find((f) => FOODS[f.f].split && FOODS[f.f].t > p.tier && dist2(f.x, f.y, p.x, p.y) < 200 * 200);
        if (near) { p.inAng = Math.atan2(near.y - p.y, near.x - p.x); p.sprayReq = true; }
      }
      this.steer(p);
    }

    steer(p) {
      const ai = p.ai;
      let tx = null, ty = null, m = 1;
      if (ai.mode === 'flee') {
        const o = this.players.get(ai.target);
        if (o) {
          let fx = p.x - o.x, fy = p.y - o.y;
          const l = Math.hypot(fx, fy) || 1;
          fx /= l; fy /= l;
          const mg = 300;
          if (p.x < mg) fx += 1; if (p.x > W - mg) fx -= 1;
          if (p.y < mg) fy += 1; if (p.y > W - mg) fy -= 1;
          tx = p.x + fx * 100; ty = p.y + fy * 100;
          const hole = this.terrain.holes.find((h) => p.r <= h.r * 1.1 && dist2(h.x, h.y, p.x, p.y) < 300 * 300);
          if (hole) { tx = hole.x; ty = hole.y; if (dist2(hole.x, hole.y, p.x, p.y) < 15 * 15) m = 0; }
        }
      } else if (ai.mode === 'hunt') {
        const o = this.players.get(ai.target);
        if (o) { tx = o.x; ty = o.y; }
      } else if (ai.mode === 'eat') {
        const f = this.food.get(ai.target);
        if (f) { tx = f.x; ty = f.y; }
        else { ai.mode = 'roam'; ai.next = 0; }
      } else if ((ai.mode === 'drink' || ai.mode === 'roam') && ai.wp) {
        tx = ai.wp.x; ty = ai.wp.y;
        if (ai.mode === 'drink' && dist2(tx, ty, p.x, p.y) < (ai.wp.r || 40) ** 2 * 0.4) m = 0.1;
      }
      if (tx != null) p.inAng = Math.atan2(ty - p.y, tx - p.x) + (Math.random() - 0.5) * (1 - ai.skill) * 0.5;
      p.throttle = m;
    }

    pickFood(p) {
      const cands = [];
      for (const f of this.food.values()) {
        const def = FOODS[f.f];
        if (def.t > p.tier || (def.bone && !p.def.p.bones) || def.hurt && p.hp < 50) continue;
        const d = Math.hypot(f.x - p.x, f.y - p.y);
        if (d > 650) continue;
        if (!p.def.p.fireImmune && this.inHazard(f.x, f.y, 0) && biomeAt(f.x, f.y) !== 'volcano') continue;
        if (!p.def.p.fireImmune && dist2(f.x, f.y, VOL.x, VOL.y) < (VOL.crater + 40) ** 2) continue;
        cands.push([(f.xp + 2) / (d + 80), f]);
      }
      if (!cands.length) return null;
      cands.sort((a, b) => b[0] - a[0]);
      const top = cands.slice(0, 6);
      return top[Math.floor(Math.random() * top.length)][1];
    }

    nearestDrink(p) {
      let best = null, bd = Infinity;
      const consider = (x, y, r) => {
        const d = dist2(x, y, p.x, p.y);
        if (d < bd) { bd = d; best = { x, y, r }; }
      };
      if (p.lava) {
        consider(VOL.x + (p.x > VOL.x ? 1 : -1) * (VOL.crater + 120), VOL.y, 200);
        for (const l of this.terrain.lavaPits) consider(l.x, l.y, l.r);
        for (const v of this.terrain.snowVolcanoes) consider(v.x, v.y, v.core);
      } else {
        for (const w of this.terrain.puddles) consider(w.x, w.y, w.r);
        consider(p.x < W / 2 ? GEO.oceanW - 120 : W - GEO.oceanW + 120, p.y, 200);
      }
      return best;
    }

    // ---------------- 快照 ----------------
    snapshotFor(id) {
      const me = this.players.get(id);
      if (!me) return null;
      const vr = viewRadius(me.tier) + 200;
      const inView = (x, y) => Math.abs(x - me.x) < vr && Math.abs(y - me.y) < vr;
      const p = [];
      for (const o of this.players.values()) {
        if (!o.alive || !inView(o.x, o.y)) continue;
        if (o !== me && (o.inHole || o.volHide)) continue;
        let flags = (o.st ? STATE_FLAGS[o.st.s] || 0 : 0);
        if (this.isFlying(o)) flags |= 2;
        if (o.sprintT > 0 || o.dashT > 0 || o.charge) flags |= 1;
        if (o.stunT > 0) flags |= 256;
        if (o.freezeT > 0) flags |= 512;
        if (o.burnT > 0) flags |= 1024;
        if (o.poisonT > 0) flags |= 2048;
        if (o.hurtT > 0) flags |= 4096;
        if (this.time < o.protUntil || this.time < o.invulnUntil) flags |= 8192;
        if (o.inHole) flags |= 16384;
        if (o.isBot) flags |= 32768;
        if (o.grabbedBy) flags |= 65536;
        if (o.volHide) flags |= 131072;
        if (o.immobT > 0) flags |= 262144;
        p.push([o.id, Math.round(o.x), Math.round(o.y), Math.round(o.ang * 100), o.a, Math.round(o.hp), flags, o.name]);
      }
      const f = [];
      for (const o of this.food.values()) if (inView(o.x, o.y)) f.push([o.id, o.f, Math.round(o.x), Math.round(o.y), o.seed]);
      const n = [];
      for (const o of this.npcs.values()) if (inView(o.x, o.y)) n.push([o.id, NPC_KINDS.indexOf(o.kind), Math.round(o.x), Math.round(o.y), Math.round(o.ang * 100)]);
      const pr = [];
      for (const o of this.projs.values()) {
        if (!inView(o.x, o.y)) continue;
        pr.push([o.id, PROJ_KINDS.indexOf(o.kind), Math.round(o.x), Math.round(o.y), Math.round(o.r), Math.round(Math.atan2(o.vy, o.vx) * 100), Math.round(100 - o.life / o.life0 * 100)]);
      }
      const z = [];
      for (const o of this.zones.values()) {
        if (!inView(o.x, o.y)) continue;
        z.push([o.id, ZONE_KINDS.indexOf(o.kind), Math.round(o.x), Math.round(o.y), Math.round(o.r), Math.round(o.life / o.life0 * 100)]);
      }
      const fx = this.fx.filter((e) => inView(e[1], e[2]));
      const ab = me.def.ab;
      const tierNext = TIER_XP[me.tier + 1];
      return {
        t: 's',
        me: {
          id: me.id, alive: me.alive, x: Math.round(me.x), y: Math.round(me.y), a: me.a, tier: me.tier,
          xp: Math.round(me.xp), next: tierNext || 0, cur: TIER_XP[me.tier],
          hp: Math.round(me.hp), bar: Math.round(me.bar), lava: me.lava ? 1 : 0,
          ab: ab.k === 'passive' ? -1 : +(me.abCd / (ab.cd || 1)).toFixed(2),
          dash: +(me.dashCd / DASH_CD).toFixed(2), kills: me.kills,
          opts: me.opts, optsLeft: me.opts ? Math.max(0, Math.round(25 - (this.time - me.optsAt))) : 0,
          biome: biomeAt(me.x, me.y), hidden: me.hidden ? 1 : 0,
          st: (me.burnT > 0 ? 1 : 0) | (me.poisonT > 0 ? 2 : 0) | (me.freezeT > 0 ? 4 : 0) | (me.stunT > 0 ? 8 : 0) | (me.speedT > 0 ? 16 : 0) | (me.regenT > 0 ? 32 : 0) | (me.bleedT > 0 ? 64 : 0) | (me.shiverT > 0 ? 128 : 0),
        },
        v: this.volcano.until ? 2 : this.volcano.warnAt ? 1 : 0,
        p, f, n, pr, z, fx,
      };
    }

    leaderboard() {
      const all = [...this.players.values()].filter((p) => p.alive);
      all.sort((a, b) => b.xp - a.xp);
      return {
        l: all.slice(0, 10).map((p) => [p.id, p.name, Math.round(p.xp), p.a]),
        n: this.players.size,
        h: [...this.players.values()].filter((p) => !p.isBot).length,
        pos: all.map((p) => [p.id, Math.round(p.x), Math.round(p.y), p.tier]),
      };
    }
  }

  // ---------------- Host：管理連線 ----------------
  class Host {
    constructor(world) {
      this.world = world;
      this.clients = new Set();
      this.timer = null;
      this.lbTimer = 0;
      this.tickN = 0;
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
        const biome = String(m.biome || 'land');
        if (c.playerId != null && w.players.has(c.playerId)) w.respawn(c.playerId, m.name, biome);
        else c.playerId = w.addPlayer(m.name, false, biome).id;
        c.send({ t: 'joined', id: c.playerId });
      } else if (m.t === 'i' && c.playerId != null) {
        w.setInput(c.playerId, { a: Number(m.a), m: Number(m.m), b: !!m.b, s: !!m.s, w: !!m.w });
      } else if (m.t === 'pick' && c.playerId != null) {
        w.pick(c.playerId, Number(m.i));
      }
    }

    tick(dt) {
      const w = this.world;
      w.step(dt);
      this.tickN++;
      const events = w.events.splice(0);
      const byPlayer = new Map();
      for (const c of this.clients) if (c.playerId != null) byPlayer.set(c.playerId, c);

      for (const ev of events) {
        if (ev.type === 'kill') {
          const feed = { t: 'k', a: ev.killerName, aa: ev.killerA, b: ev.victimName, ba: ev.victimA, cause: ev.cause };
          for (const c of this.clients) c.send(feed);
          const vc = byPlayer.get(ev.victim);
          if (vc) vc.send({ t: 'dead', by: ev.killerName, byA: ev.killerA, cause: ev.cause, xp: ev.xp, kills: ev.kills, time: ev.time });
        } else if (ev.type === 'evolve' || ev.type === 'devolve') {
          const c = byPlayer.get(ev.id);
          if (c) c.send({ t: ev.type === 'evolve' ? 'lv' : 'dv', a: ev.a });
        } else if (ev.type === 'tail') {
          const ca = byPlayer.get(ev.a), cb = byPlayer.get(ev.b);
          if (ca) ca.send({ t: 'tail', who: ev.bName, gain: ev.gain, me: 0 });
          if (cb) cb.send({ t: 'tail', who: ev.aName, gain: ev.gain, me: 1 });
        } else if (ev.type === 'volcano') {
          for (const c of this.clients) c.send({ t: 'vol', warn: ev.warn || 0, erupt: ev.erupt || 0 });
        }
      }

      if (this.tickN % 2 === 0) {
        for (const c of this.clients) {
          if (c.playerId == null) continue;
          const s = w.snapshotFor(c.playerId);
          if (s) c.send(s);
        }
        w.fx.length = 0;
      }

      this.lbTimer += dt;
      if (this.lbTimer >= 1) {
        this.lbTimer = 0;
        const lb = Object.assign({ t: 'lb' }, w.leaderboard());
        for (const c of this.clients) c.send(lb);
      }
    }

    start() {
      let last = Date.now();
      let acc = 0;
      const stepMs = 1000 / TICK_RATE;
      this.timer = setInterval(() => {
        const now = Date.now();
        acc += Math.min(250, now - last);
        last = now;
        while (acc >= stepMs) {
          acc -= stepMs;
          this.tick(stepMs / 1000);
        }
      }, 8);
    }

    stop() {
      clearInterval(this.timer);
    }
  }

  return { World, Host, PROJ_KINDS, ZONE_KINDS, NPC_KINDS, TICK_RATE, DASH_CD };
});
