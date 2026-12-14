// 遊戲資料：動物、能力、食物、地形設定（伺服器與瀏覽器共用）
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.IOData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------- 世界與地形 ----------------
  const WORLD = 6400;
  const GEO = {
    size: WORLD,
    oceanW: 1100, // 左右兩側海洋寬度
    snowH: 1500, // 上方雪地高度
    desertY: 4900, // 下方沙漠起點
    volcano: { x: WORLD / 2, y: WORLD / 2, r: 650, crater: 170 },
  };

  function biomeAt(x, y) {
    if (x < GEO.oceanW || x > WORLD - GEO.oceanW) return 'ocean';
    const dx = x - GEO.volcano.x, dy = y - GEO.volcano.y;
    if (dx * dx + dy * dy < GEO.volcano.r * GEO.volcano.r) return 'volcano';
    if (y < GEO.snowH) return 'arctic';
    if (y > GEO.desertY) return 'desert';
    return 'land';
  }

  const BIOMES = {
    land: { n: '陸地', c: '#5cb85c' },
    ocean: { n: '海洋', c: '#3a8fd8' },
    arctic: { n: '雪地', c: '#e8f2f8' },
    desert: { n: '沙漠', c: '#e8cf8a' },
    volcano: { n: '火山', c: '#5a4038' },
  };

  // 各等級進化所需經驗值（共 17 階）
  const TIER_XP = [0, 40, 110, 220, 380, 600, 900, 1300, 1850, 2550, 3450, 4600, 6100, 8000, 10500, 13800, 18000];
  const tierRadius = (t) => 18 + t * 3.8;
  const tierSpeed = (t) => 290 - t * 6.5;
  const viewRadius = (t) => 600 + t * 45;

  // ---------------- 能力模板 ----------------
  // k = 類型：sprint / charge / aoe / proj / zone / state / grab / leap / digFood / summon / multi / passive
  const AB = {
    hurtSprint: () => ({ k: 'passive', p: 'hurtSprint', d: '被攻擊時會自動加速逃跑' }),
    none: (d = '沒有主動技能') => ({ k: 'passive', p: 'none', d }),
    sprint: (mult = 1.8, dur = 1, cd = 6, d = '短暫大幅加速') => ({ k: 'sprint', mult, dur, cd, d }),
    hole: () => ({ k: 'zone', zone: 'hole', r: 34, life: 20, cd: 14, at: 'behind', d: '挖出一個躲藏洞（20 秒），小動物躲進去很安全' }),
    fly: (dur = 3, cd = 8, d) => ({ k: 'state', s: 'fly', dur, cd, hold: 1, d: d || `按住 W 飛行（最多 ${dur} 秒），飛行中不會被咬` }),
    dig: (dur = 4, cd = 6, mud = 0) => ({ k: 'state', s: 'dig', dur, cd, hold: 1, mud, d: mud ? '鑽進地底，並留下泥巴減慢敵人' : '按住 W 鑽進地底躲藏（無敵，但不能吃東西）' }),
    shell: (d = '按住 W 縮進殼裡，受到的傷害大幅降低但變慢') => ({ k: 'state', s: 'shell', dur: 8, cd: 2, hold: 1, d }),
    slide: (d = '按住 W 在雪地上滑行，速度大增') => ({ k: 'state', s: 'slide', dur: 3, cd: 3, hold: 1, d }),
    roll: () => ({ k: 'state', s: 'roll', dur: 2.5, cd: 6, d: '捲成球高速滾動，受到的傷害降低' }),
    stink: (r = 110) => ({ k: 'zone', zone: 'stink', r, life: 5, dps: 5, cd: 10, at: 'self', maxRel: 8, d: '放出臭氣，周圍動物持續扣血' }),
    peck: () => ({ k: 'aoe', r: 26, off: 1.1, dmg: 8, stun: 1, cd: 3, fx: 'peck', d: '啄擊前方，造成暈眩與少量傷害' }),
    digFood: (pool, d = '挖出食物') => ({ k: 'digFood', n: 3, cd: 6, pool, d }),
    ink: () => ({ k: 'zone', zone: 'ink', r: 120, life: 4, slow: 0.5, blind: 1, cd: 8, at: 'self', d: '噴出墨汁雲，減慢並遮蔽敵人（被攻擊時也會自動噴）', autoHurt: 1 }),
    leap: (dist = 260, d = '跳躍前進，可越過其他動物並傷害獵物') => ({ k: 'leap', dist, dur: 0.6, dmg: 12, stun: 1, r: 40, cd: 6, d }),
    kickHole: () => ({ k: 'aoe', r: 90, off: 0, eject: 1, stun: 1.5, cd: 6, fx: 'kick', d: '把附近躲在洞裡/地底的動物踢出來並暈眩' }),
    quills: () => ({ k: 'aoe', r: 75, off: 0, stun: 1.5, knock: 220, poison: 3, cd: 8, fx: 'quills', d: '豎起毒刺，彈開並毒傷周圍動物' }),
    hypno: () => ({ k: 'aoe', r: 150, off: 0, stun: 2.5, maxRel: 2, cd: 12, fx: 'hypno', d: '開屏催眠，讓周圍動物暈眩' }),
    sideKick: () => ({ k: 'aoe', r: 45, side: 1, dmg: 14, stun: 1.5, knock: 260, cd: 6, fx: 'kick', d: '向兩側踢擊，擊退並暈眩敵人' }),
    backKick: () => ({ k: 'aoe', r: 50, off: -1.2, dmg: 16, stun: 2, knock: 380, cd: 6, fx: 'kick', d: '向後猛踢，擊退並暈眩身後的敵人' }),
    disguise: (d = '偽裝成其他東西，解除時放出音波暈眩周圍') => ({ k: 'state', s: 'disguise', dur: 10, cd: 10, hold: 1, endAoe: { r: 110, stun: 1.5, fx: 'roar' }, d }),
    charge: (mult = 2.3, dmg = 16, stun = 1.5, knock = 350, d = '衝鋒！撞到的動物會被擊退、暈眩並受傷', o = {}) =>
      Object.assign({ k: 'charge', mult, dur: 1.2, dmg, stun, knock, lock: 1, cd: 7, d }, o),
    venom: () => ({ k: 'proj', n: 3, spread: 0.25, sp: 520, r: 9, life: 0.9, poison: 4, dmg: 4, cd: 5, kind: 'venom', d: '噴出毒液，中毒的動物會持續扣血' }),
    shock: () => ({ k: 'aoe', r: 130, off: 0, stun: 2, dmg: 8, cd: 9, fx: 'shock', d: '放電！暈眩周圍所有動物' }),
    howl: () => ({ k: 'proj', n: 1, sp: 340, r: 30, grow: 70, life: 1.2, stun: 2, pierce: 1, cd: 8, kind: 'sound', d: '嚎叫發出音波，碰到的動物會暈眩' }),
    owlDive: () => ({ k: 'leap', dist: 320, dur: 0.8, dmg: 14, stun: 2, r: 45, fly: 1, cd: 7, d: '飛起俯衝，攻擊落點的動物（暈眩+傷害）' }),
    spit: () => ({ k: 'proj', n: 1, sp: 560, r: 14, life: 0.9, stun: 1.5, slow: 2, cd: 6, kind: 'spit', d: '吐口水，被噴到的動物暈眩並打滑' }),
    banana: () => ({ k: 'proj', n: 1, sp: 520, r: 14, life: 1, stun: 1.5, dmg: 8, cd: 5, kind: 'banana', d: '丟出香蕉/椰子，暈眩並傷害目標' }),
    toucan: () => ({ k: 'multi', cd: 9, list: [{ k: 'state', s: 'fly', dur: 3 }, { k: 'proj', n: 1, sp: 480, r: 12, life: 1, stun: 1.2, kind: 'food', delay: 0.1 }], d: '飛起來並丟出食物暈眩敵人' }),
    inflate: () => ({ k: 'state', s: 'inflate', dur: 3, cd: 8, hold: 1, contact: { stun: 1.5, dmg: 8, knock: 260 }, d: '按住 W 膨脹，碰到的動物會被暈眩、受傷' }),
    rattle: () => ({ k: 'aoe', r: 170, off: 0, stun: 1.2, pull: 1, dmg: 6, repeat: 3, every: 0.5, selfSlow: 0.4, cd: 10, fx: 'sound', d: '搖尾發出音波，暈眩周圍並把獵物拉近' }),
    claw: (d = '揮爪攻擊前方，造成傷害與暈眩') => ({ k: 'aoe', r: 60, off: 1.2, dmg: 18, stun: 1.5, knock: 150, cd: 5, fx: 'slash', d }),
    roar: (r = 220, d = '怒吼！暈眩周圍所有動物') => ({ k: 'aoe', r, off: 0, stun: 2.5, cd: 12, fx: 'roar', d }),
    pelican: () => ({ k: 'multi', cd: 12, list: [{ k: 'state', s: 'fly', dur: 4 }, { k: 'proj', n: 1, sp: 0, r: 60, life: 0.4, stun: 2.5, kind: 'splash', delay: 4 }], d: '低空飛行舀水，降落時丟下水彈暈眩敵人' }),
    hyena: () => ({ k: 'proj', n: 3, spread: 0.5, sp: 300, r: 22, grow: 40, life: 1.1, stun: 1.5, pierce: 1, cd: 9, kind: 'sound', selfBack: 1, d: '大笑放出扇形音波，暈眩敵人' }),
    biteDrag: (dps = 12, dur = 2.5, d = '咬住前方的動物拖著甩動，造成持續傷害') => ({ k: 'grab', range: 45, dur, dps, shake: 1, cd: 9, d }),
    ambush: () => ({ k: 'multi', cd: 9, list: [{ k: 'sprint', mult: 2.4, dur: 0.6 }, { k: 'grab', range: 55, dur: 2, dps: 12, delay: 0.3 }], d: '伏擊衝刺並撲倒前方的動物' }),
    falconDive: () => ({ k: 'leap', dist: 420, dur: 0.9, dmg: 18, stun: 2, r: 50, fly: 1, cd: 8, d: '高空俯衝，落點的動物暈眩並受傷' }),
    octo: () => ({ k: 'state', s: 'disguise', dur: 12, cd: 8, hold: 1, contact: { stun: 2, ink: 1 }, d: '偽裝成食物，被碰到時噴墨暈眩對方' }),
    toss: (d = '用角把前方的獵物拋飛，落地時受傷') => ({ k: 'aoe', r: 55, off: 1.2, dmg: 20, stun: 2, knock: 450, toss: 1, cd: 7, fx: 'slash', d }),
    vulture: () => ({ k: 'state', s: 'fly', dur: 5, cd: 8, hold: 1, d: '飛上天空（5 秒），可以吃骨頭' }),
    stomp: () => ({ k: 'aoe', r: 55, off: 1.4, dmg: 10, stun: 1.2, repeat: 4, every: 0.4, cd: 10, fx: 'stomp', d: '連續踩踏前方的動物，造成暈眩與傷害' }),
    carry: (any = 0, d = '飛起抓住獵物帶到空中，再摔到地上') => ({ k: 'grab', range: 55, dur: 3, dps: 3, carry: 1, any, dropDmg: 18, dropStun: 2, cd: 12, d }),
    sharkBite: () => ({ k: 'grab', range: 50, dur: 2, dps: 14, shake: 1, meat: 1, bleed: 4, cd: 9, d: '咬住獵物猛甩，掉落肉塊並使其流血' }),
    groan: () => ({ k: 'aoe', r: 230, off: 0, stun: 3, cd: 13, fx: 'roar', d: '低吼，周圍動物暈眩 3 秒' }),
    eggs: () => ({ k: 'summon', kind: 'ostrichBaby', n: 3, life: 12, cd: 14, d: '生下鴕鳥寶寶，牠們會追咬附近的動物' }),
    wave: (d = '掀起兩道浪，暈眩並推開敵人') => ({ k: 'proj', n: 2, spread: 0.6, sp: 380, r: 40, grow: 30, life: 1.2, stun: 2, knock: 300, dmg: 6, pierce: 1, cd: 9, kind: 'wave', d }),
    doubleSlash: () => ({ k: 'aoe', r: 65, off: 1.2, dmg: 16, stun: 1.5, repeat: 2, every: 0.35, cd: 7, fx: 'slash', d: '雙重爪擊前方動物' }),
    sweat: () => ({ k: 'grab', range: 50, dur: 2, dps: 8, sweat: 20, cd: 10, d: '咬住並拖曳獵物，使其大量流汗（水分快速流失）' }),
    trunk: () => ({ k: 'aoe', r: 70, off: 1.4, dmg: 22, stun: 2, knock: 420, cd: 7, fx: 'slap', d: '象鼻甩擊！擊退、暈眩並傷害前方動物' }),
    web: () => ({ k: 'zone', zone: 'web', r: 140, life: 10, immob: 1, poison: 3, at: 'self', cd: 14, d: '吐出蜘蛛網，獵物碰到會被黏住，掠食者會中毒' }),
    cassowary: () => ({ k: 'charge', mult: 2, dur: 1, dmg: 24, stun: 2, knock: 450, lock: 0, cd: 8, d: '衝刺後一記重踢，擊退並暈眩敵人' }),
    snowball: () => ({ k: 'proj', n: 1, sp: 480, r: 26, life: 1.3, dmg: 16, freeze: 3, stun: 1, cd: 6, kind: 'snowball', d: '滾出大雪球，凍結並傷害命中的動物' }),
    tailSlap: () => ({ k: 'multi', cd: 10, list: [{ k: 'aoe', r: 75, off: -1.3, dmg: 22, stun: 2, knock: 400, fx: 'slap' }, { k: 'aoe', r: 240, off: 0, stun: 1.5, fx: 'shock', delay: 0.5 }], d: '尾巴拍擊，0.5 秒後再放出大範圍震波' }),
    widow: () => ({ k: 'proj', n: 1, sp: 420, r: 16, life: 1, kind: 'webShot', zoneEnd: { zone: 'web', r: 90, life: 8, immob: 1 }, cd: 10, d: '射出黏網，碰到的動物會被黏住' }),
    fireball: (n = 1, d) => ({ k: 'proj', n, spread: 0.18, sp: 560, r: 18, life: 1.1, dmg: 10, burn: 4, cd: n > 1 ? 3.5 : 3, kind: 'fireball', dmgAll: 1, d: d || (n > 1 ? `一次射出 ${n} 顆大火球` : '射出火球，燒傷碰到的動物') }),
    jaw: () => ({ k: 'grab', range: 60, dur: 2.5, dps: 16, shake: 1, meat: 1, bleed: 5, cd: 9, d: '巨顎咬住獵物甩動，使其流血並掉肉' }),
    whirl: (r = 200, d = '製造漩渦，把較低等級的動物吸進來') => ({ k: 'zone', zone: 'whirl', r, life: 4, pull: 260, stun: 0.3, dps: 4, at: 'front', cd: 12, d }),
    smash: () => ({ k: 'aoe', r: 85, off: 1.4, dmg: 20, stun: 2, knock: 300, cd: 7, fx: 'smash', d: '雙螯重擊前方，暈眩並傷害敵人' }),
    snowRoar: () => ({ k: 'aoe', r: 210, off: 0, dmg: 12, stun: 2, freeze: 4, cd: 12, fx: 'freeze', d: '冰雪怒吼，凍結周圍所有動物' }),
    tornado: () => ({ k: 'proj', n: 1, sp: 260, r: 36, life: 3, burn: 4, dmg: 6, pierce: 1, home: 1, cd: 10, kind: 'tornado', dmgAll: 1, d: '放出追蹤目標的火焰龍捲風' }),
    sinkhole: () => ({ k: 'zone', zone: 'sink', r: 220, life: 4, pull: 300, burn: 3, dps: 6, at: 'self', cd: 14, d: '製造熔岩坑，把周圍動物吸進來燒傷' }),
    iceCrystal: () => ({ k: 'proj', n: 1, sp: 640, r: 16, life: 1, dmg: 12, freeze: 3, cd: 1.5, kind: 'ice', d: '快速射出冰晶，凍結命中的動物' }),
    sting: () => ({ k: 'aoe', r: 60, off: 1.3, dmg: 16, stun: 1.5, shiver: 5, cd: 6, fx: 'sting', d: '螯刺！被刺中的動物會發抖，無法衝刺與用技能' }),
    dino: () => ({ k: 'charge', mult: 2.2, dur: 1.2, dmg: 22, stun: 2, knock: 500, toss: 1, lock: 1, cd: 9, d: '猛衝把敵人往後拋飛' }),
    stream: () => ({ k: 'proj', n: 6, spread: 0.5, sp: 600, r: 14, life: 1, dmg: 6, burn: 4, cd: 3, kind: 'fireball', dmgAll: 1, d: '噴出一整排火焰（S 鍵另有尾巴拍擊）' }),
  };

  // ---------------- 動物 ----------------
  // look: ears / face / tail / pat / x(額外特徵)
  const ANIMALS = [];
  const BY_ID = {};
  function A(id, n, tier, biome, c, c2, look, ab, p, rare) {
    const a = { id, n, t: tier - 1, b: biome, c, c2, look: look || {}, ab: ab || AB.none(), p: p || {}, rare: rare || null };
    a.i = ANIMALS.length;
    ANIMALS.push(a);
    BY_ID[id] = a;
    return a;
  }
  // 稀有動物：以 base 為範本，換色並稍微增強
  function R(baseId, id, n, c, c2, rarity, extra) {
    const b = BY_ID[baseId];
    const a = A(id, n, b.t + 1, b.b, c, c2, Object.assign({}, b.look, (extra && extra.look) || {}),
      (extra && extra.ab) || b.ab, Object.assign({}, b.p, (extra && extra.p) || {}),
      { base: baseId, r: rarity });
    a.p.buff = rarity === 'legendary' ? 1.25 : rarity === 'epic' ? 1.18 : 1.1;
    return a;
  }

  const L = 'land', O = 'ocean', C = 'arctic', D = 'desert', V = 'volcano';
  const SEA = { sea: 1 };
  const ARC = { cold: 1 };
  const DES = { heat: 1 };
  const m = (...o) => Object.assign({}, ...o);

  // Tier 1
  A('mouse', '老鼠', 1, L, '#9e8e84', '#f2b8b8', { ears: 'round', face: 'snout', tail: 'thin' }, AB.none('爬樹（被動）'), { notail: 1 });
  A('shrimp', '蝦子', 1, O, '#f28c6c', '#ffd0c0', { ears: 'none', face: 'antenna', tail: 'fan' }, AB.hurtSprint(), m(SEA, { notail: 1 }));
  A('chipmunk', '花栗鼠', 1, C, '#b07a4a', '#f0d6b0', { ears: 'round', face: 'snout', tail: 'fluffy', pat: 'backstripe' }, AB.none('爬樹（被動）'), m(ARC, { notail: 1 }));
  A('desertRat', '沙漠鼠', 1, D, '#d4a86a', '#f6e0c0', { ears: 'big', face: 'snout', tail: 'thin' }, AB.hurtSprint(), m(DES, { notail: 1 }));
  // Tier 2
  A('rabbit', '兔子', 2, L, '#c8b8a8', '#f4c4c4', { ears: 'long', face: 'snout', tail: 'puff' }, AB.hole(), { notail: 1, mud: 1 });
  A('pigeon', '鴿子', 2, L, '#8a94a8', '#c8d0e0', { ears: 'none', face: 'beak', tail: 'feathers', x: ['wings'] }, AB.fly(3, 8), { bird: 1 });
  A('trout', '鱒魚', 2, O, '#7aa86a', '#f0b0a0', { ears: 'none', face: 'fish', tail: 'fin', pat: 'spots', x: ['fins'] }, AB.sprint(1.9, 0.8, 4, '加速衝刺（消耗少量水分）'), SEA);
  A('arcticHare', '雪兔', 2, C, '#f4f6fa', '#f4c8d0', { ears: 'long', face: 'snout', tail: 'puff' }, AB.hole(), m(ARC, { notail: 1 }));
  A('desertChipmunk', '沙漠花栗鼠', 2, D, '#c89a60', '#f4dcb8', { ears: 'round', face: 'snout', tail: 'fluffy', pat: 'backstripe' },
    { k: 'multi', cd: 6, list: [{ k: 'sprint', mult: 1.8, dur: 0.6 }, { k: 'proj', n: 1, sp: -300, r: 12, life: 0.8, stun: 1.2, kind: 'food' }], d: '向後吐出食物暈眩追兵並向前衝' }, m(DES, { notail: 1 }));
  // Tier 3
  A('mole', '鼴鼠', 3, L, '#5a4a48', '#f0a0b0', { ears: 'none', face: 'mole', tail: 'thin', x: ['claws'] }, AB.dig(5, 5));
  A('chicken', '雞', 3, L, '#f4f0e8', '#e84030', { ears: 'none', face: 'beak', tail: 'feathers', x: ['comb', 'wings'] }, AB.sprint(1.8, 1, 5), { bird: 1 });
  A('crab', '螃蟹', 3, O, '#e05a3a', '#f8a080', { ears: 'none', face: 'none', tail: 'none', x: ['claws', 'legs'] }, AB.shell('按住 W 躲進殼中減傷'), m(SEA, { notail: 1, land: 1 }));
  A('penguin', '企鵝', 3, C, '#2a3040', '#f4f4f4', { ears: 'none', face: 'beak', tail: 'none', x: ['belly', 'flippers'] }, AB.slide(), ARC);
  A('meerkat', '狐獴', 3, D, '#c8a070', '#5a4a3a', { ears: 'small', face: 'snout', tail: 'thin', pat: 'mask' }, AB.dig(3, 6, 1), m(DES, { mud: 1 }));
  // Tier 4
  A('pig', '豬', 4, L, '#f4a8b0', '#e87888', { ears: 'pointy', face: 'pig', tail: 'curl' }, AB.stink(), { mud: 1 });
  A('woodpecker', '啄木鳥', 4, L, '#2a2a30', '#e03030', { ears: 'none', face: 'beak', tail: 'feathers', x: ['crest', 'wings'] }, AB.peck(), { bird: 1 });
  A('seal', '海豹', 4, C, '#8a9aa8', '#c8d4dc', { ears: 'none', face: 'whisker', tail: 'flipper', pat: 'spots', x: ['flippers'] }, AB.slide(), m(ARC, { swim: 1 }));
  A('seahorse', '海馬', 4, O, '#f0b030', '#f8d880', { ears: 'none', face: 'tube', tail: 'curl', x: ['crest'] }, AB.sprint(2, 0.9, 5), SEA);
  A('armadillo', '犰狳', 4, D, '#a08878', '#d8c0b0', { ears: 'small', face: 'snout', tail: 'thin', pat: 'bands' }, AB.roll(), DES);
  // Tier 5
  A('deer', '鹿', 5, L, '#b07848', '#f0d8b8', { ears: 'pointy', face: 'snout', tail: 'puff', pat: 'spots', x: ['antlers'] }, AB.digFood('land', '按住 W 挖出蘑菇和莓果'));
  A('squid', '魷魚', 5, O, '#e8a0b8', '#f8d0e0', { ears: 'none', face: 'none', tail: 'none', x: ['tentacles', 'mantle'] }, AB.ink(), SEA);
  A('flamingo', '紅鶴', 5, O, '#f890a8', '#fcd0dc', { ears: 'none', face: 'beak', tail: 'feathers', x: ['wings'] }, AB.digFood('ocean', '在水中挖出海帶和浮游生物'), m(SEA, { land: 1, bird: 1 }));
  A('reindeer', '馴鹿', 5, C, '#8a6a50', '#e8dcc8', { ears: 'pointy', face: 'snout', tail: 'puff', x: ['antlers', 'rednose'] }, AB.digFood('arctic', '在雪地挖出食物'), ARC);
  A('gazelle', '瞪羚', 5, D, '#d8a868', '#f8ecd8', { ears: 'pointy', face: 'snout', tail: 'thin', pat: 'sidestripe', x: ['twinhorns'] }, AB.leap(), DES);
  // Tier 6
  A('fox', '狐狸', 6, L, '#e87830', '#f8f0e8', { ears: 'pointy', face: 'snout', tail: 'fluffy', x: ['whitetip'] }, AB.kickHole());
  A('hedgehog', '刺蝟', 6, L, '#8a6a50', '#f0d8c0', { ears: 'small', face: 'snout', tail: 'none', x: ['spikes'] }, AB.quills());
  A('peacock', '孔雀', 6, L, '#2a7ad0', '#30b080', { ears: 'none', face: 'beak', tail: 'peacock', x: ['crest'] }, AB.hypno(), { bird: 1 });
  A('jellyfish', '水母', 6, O, '#c890f0', '#f0d8ff', { ears: 'none', face: 'none', tail: 'none', x: ['jelly'] }, AB.none('被動：碰到觸手的動物會被螫傷'), m(SEA, { sting: 1 }));
  A('arcticFox', '北極狐', 6, C, '#f0f4f8', '#c8d0dc', { ears: 'pointy', face: 'snout', tail: 'fluffy' }, AB.kickHole(), ARC);
  A('fennecFox', '耳廓狐', 6, D, '#f0c890', '#fff0dc', { ears: 'huge', face: 'snout', tail: 'fluffy' }, { k: 'proj', n: 2, spread: 0.4, sp: 220, r: 26, grow: 30, life: 1.4, stun: 1.8, dmg: 8, pierce: 1, cd: 9, kind: 'sound', d: '哀鳴放出兩道緩慢音波，暈眩並重傷獵物' }, DES);
  // Tier 7
  A('zebra', '斑馬', 7, L, '#f4f4f4', '#222222', { ears: 'pointy', face: 'snout', tail: 'tuft', pat: 'stripes', x: ['mane'] }, AB.sideKick());
  A('donkey', '驢子', 7, L, '#8a8a90', '#d8d8dc', { ears: 'long', face: 'snout', tail: 'tuft' }, AB.backKick(), { mud: 1 });
  A('macaw', '金剛鸚鵡', 7, L, '#e83030', '#30a0f0', { ears: 'none', face: 'hookbeak', tail: 'feathers', x: ['wings'] }, AB.disguise(), { bird: 1 });
  A('turtle', '海龜', 7, O, '#5a9a5a', '#b8a060', { ears: 'none', face: 'none', tail: 'none', pat: 'shell', x: ['flippers'] }, AB.shell(), m(SEA, { land: 1 }));
  A('muskox', '麝牛', 7, C, '#5a4030', '#c8b090', { ears: 'none', face: 'snout', tail: 'none', x: ['bosshorns', 'shaggy'] }, AB.charge(2.2, 14, 1.5, 380), ARC);
  A('warthog', '疣豬', 7, D, '#8a6a58', '#4a3a30', { ears: 'pointy', face: 'pig', tail: 'tuft', x: ['tusks', 'mane'] },
    { k: 'multi', cd: 8, list: [{ k: 'charge', mult: 2.2, dur: 1, dmg: 12, stun: 1.5, knock: 380, lock: 0 }, { k: 'zone', zone: 'dust', r: 110, life: 4, slow: 0.5, at: 'behind' }], d: '衝鋒並揚起沙塵減慢敵人' }, DES);
  // Tier 8
  A('cobra', '眼鏡蛇', 8, L, '#a08830', '#e8d080', { ears: 'none', face: 'snake', tail: 'none', x: ['hood'] }, AB.venom(), { mud: 1, poisonImmune: 1 });
  A('cheetah', '獵豹', 8, L, '#e8b840', '#f8ecd0', { ears: 'small', face: 'snout', tail: 'thin', pat: 'spots', x: ['tearline'] }, AB.sprint(2.6, 1.2, 8, '超高速衝刺'));
  A('stingray', '魟魚', 8, O, '#7a8a9a', '#d0d8e0', { ears: 'none', face: 'none', tail: 'whip', x: ['wingfins'] }, AB.shock(), SEA);
  A('wolf', '狼', 8, C, '#7a8088', '#d8dce0', { ears: 'pointy', face: 'snout', tail: 'fluffy' }, AB.howl(), ARC);
  A('snowyOwl', '雪鴞', 8, C, '#f8f8f8', '#2a2a2a', { ears: 'none', face: 'owl', tail: 'feathers', pat: 'specks', x: ['wings'] }, AB.owlDive(), m(ARC, { bird: 1 }));
  A('camel', '駱駝', 8, D, '#c89a60', '#e8c898', { ears: 'small', face: 'snout', tail: 'tuft', x: ['hump'] }, AB.spit(), m(DES, { thirst: 0.5 }));
  // Tier 9
  A('gorilla', '大猩猩', 9, L, '#3a3a3e', '#7a7078', { ears: 'small', face: 'ape', tail: 'none' }, AB.banana());
  A('toucan', '巨嘴鳥', 9, L, '#1a1a1e', '#f8a020', { ears: 'none', face: 'bigbeak', tail: 'feathers', x: ['wings', 'whitethroat'] }, AB.toucan(), { bird: 1 });
  A('snowLeopard', '雪豹', 9, C, '#e8e8e0', '#6a6a70', { ears: 'small', face: 'snout', tail: 'fluffy', pat: 'rosettes' }, AB.sprint(2.4, 1.2, 8, '高速衝刺'), ARC);
  A('pufferfish', '河豚', 9, O, '#e8c868', '#fff4d0', { ears: 'none', face: 'fish', tail: 'fin', pat: 'spots', x: ['fins', 'spikes'] }, AB.inflate(), SEA);
  A('rattlesnake', '響尾蛇', 9, D, '#b89060', '#6a5038', { ears: 'none', face: 'snake', tail: 'rattle', pat: 'diamonds' }, AB.rattle(), m(DES, { poisonImmune: 1, poisonBite: 1 }));
  // Tier 10
  A('bear', '熊', 10, L, '#7a4a28', '#c89068', { ears: 'round', face: 'bear', tail: 'none' }, AB.claw('熊掌重擊（對蜜蜂免疫）'), { beeImmune: 1 });
  A('lion', '獅子', 10, L, '#e0a850', '#c07028', { ears: 'round', face: 'snout', tail: 'tuft', x: ['bigmane'] }, AB.roar(), { heat: 1 });
  A('swordfish', '劍魚', 10, O, '#4a6aa0', '#c8d8f0', { ears: 'none', face: 'sword', tail: 'fin', x: ['fins', 'dorsal'] }, AB.charge(2.6, 18, 1.5, 380, '劍刺衝鋒，撞到的動物受傷暈眩'), SEA);
  A('pelican', '鵜鶘', 10, O, '#f4f0e8', '#f0b040', { ears: 'none', face: 'pouch', tail: 'feathers', x: ['wings'] }, AB.pelican(), m(SEA, { land: 1, bird: 1 }));
  A('walrus', '海象', 10, C, '#a07860', '#e8d0b8', { ears: 'none', face: 'whisker', tail: 'flipper', x: ['tusks', 'flippers'] }, AB.slide('在冰上滑行加速，轉向更靈活'), m(ARC, { swim: 1 }));
  A('gobiBear', '戈壁熊', 10, D, '#a07850', '#d8b890', { ears: 'round', face: 'bear', tail: 'none' }, { k: 'multi', cd: 6, list: [{ k: 'sprint', mult: 2, dur: 0.3 }, { k: 'aoe', r: 60, off: 1.3, dmg: 18, stun: 1.5, knock: 150, fx: 'slash', delay: 0.2 }], d: '向前撲擊揮爪' }, DES);
  A('hyena', '鬣狗', 10, D, '#b09870', '#5a4a38', { ears: 'round', face: 'snout', tail: 'tuft', pat: 'spots', x: ['mane'] }, AB.hyena(), m(DES, { bones: 1 }));
  // Tier 11
  A('crocodile', '鱷魚', 11, L, '#4a7a3a', '#a8c080', { ears: 'none', face: 'croc', tail: 'thick', pat: 'scales' }, AB.biteDrag(), { mud: 1, swim: 1, bones: 1 });
  A('tiger', '老虎', 11, L, '#f08828', '#f8f0e0', { ears: 'round', face: 'snout', tail: 'thin', pat: 'tigerstripes' }, AB.ambush(), { swim: 1, cold: 1 });
  A('falcon', '獵鷹', 11, L, '#6a5a50', '#e8dcc8', { ears: 'none', face: 'hookbeak', tail: 'feathers', pat: 'specks', x: ['wings'] }, AB.falconDive(), { bird: 1 });
  A('octopus', '章魚', 11, O, '#d05040', '#f09080', { ears: 'none', face: 'none', tail: 'none', x: ['tentacles8', 'mantle'] }, AB.octo(), SEA);
  A('wolverine', '狼獾', 11, C, '#4a3828', '#c8a070', { ears: 'small', face: 'snout', tail: 'fluffy', pat: 'sidestripe' }, Object.assign(AB.roar(180, '怒吼暈眩敵人，但自己會變慢'), { selfSlow: 0.4 }), m(ARC, { swim: 1, mud: 1 }));
  A('markhor', '捻角山羊', 11, C, '#b8a890', '#6a5a48', { ears: 'pointy', face: 'snout', tail: 'puff', x: ['spiralhorns', 'beard'] }, AB.toss(), ARC);
  A('vulture', '禿鷹', 11, D, '#3a3028', '#e8b8a0', { ears: 'none', face: 'hookbeak', tail: 'feathers', x: ['wings', 'ruff'] }, AB.vulture(), m(DES, { bird: 1, bones: 1 }));
  // Tier 12
  A('rhino', '犀牛', 12, L, '#8a8a90', '#b8b8c0', { ears: 'small', face: 'snout', tail: 'tuft', x: ['horn'] }, AB.charge(2.3, 20, 1.5, 420, '犀角衝鋒，猛烈擊退'), { mud: 1, swim: 1 });
  A('giraffe', '長頸鹿', 12, L, '#f0c060', '#9a6028', { ears: 'pointy', face: 'snout', tail: 'tuft', pat: 'patches', x: ['ossicones'] }, AB.stomp());
  A('eagle', '老鷹', 12, L, '#5a3a20', '#f8f8f8', { ears: 'none', face: 'hookbeak', tail: 'feathers', x: ['wings', 'whitehead'] }, AB.carry(), { bird: 1 });
  A('shark', '鯊魚', 12, O, '#7a8a98', '#e8eef2', { ears: 'none', face: 'shark', tail: 'fin', x: ['fins', 'dorsal'] }, AB.sharkBite(), SEA);
  A('polarBear', '北極熊', 12, C, '#f4f4ee', '#d8d8d0', { ears: 'round', face: 'bear', tail: 'none' }, AB.claw(), m(ARC, { swim: 1 }));
  A('bison', '野牛', 12, D, '#5a3a28', '#8a6040', { ears: 'small', face: 'snout', tail: 'tuft', x: ['twinhorns', 'shaggy'] }, AB.toss('用角把獵物連續拋飛'), DES);
  // Tier 13
  A('hippo', '河馬', 13, L, '#8a7a98', '#e8a8b8', { ears: 'small', face: 'hippo', tail: 'thin' }, AB.groan(), { mud: 1, swim: 1 });
  A('boa', '蟒蛇', 13, L, '#6a8a3a', '#3a4a20', { ears: 'none', face: 'snake', tail: 'none', pat: 'diamonds' }, AB.biteDrag(14, 3, '纏住前方的動物使其窒息'), { mud: 1 });
  A('ostrich', '鴕鳥', 13, L, '#2a2a2a', '#f0c8b0', { ears: 'none', face: 'beak', tail: 'feathers', x: ['wings', 'whitetail'] }, AB.eggs(), { mud: 1, thirst: 1.6, fast: 1.12, heat: 1, bird: 1 });
  A('killerWhale', '虎鯨', 13, O, '#1a1a22', '#f4f4f4', { ears: 'none', face: 'whale', tail: 'fluke', x: ['eyepatch', 'dorsal'] }, AB.wave(), SEA);
  A('sabertooth', '劍齒虎', 13, C, '#d8a868', '#f8ecd8', { ears: 'round', face: 'saber', tail: 'thin', pat: 'spots' }, AB.doubleSlash(), m(ARC, { swim: 1, mud: 1 }));
  A('komodo', '科摩多巨蜥', 13, D, '#6a6a50', '#9a9a78', { ears: 'none', face: 'lizard', tail: 'thick', pat: 'scales' }, AB.sweat(), m(DES, { mud: 1, bones: 1 }));
  // Tier 14
  A('elephant', '大象', 14, L, '#9aa0a8', '#c8ccd2', { ears: 'elephant', face: 'trunk', tail: 'thin', x: ['tusks'] }, AB.trunk(), { mud: 1, heat: 1 });
  A('giantSpider', '巨型蜘蛛', 14, L, '#3a2a3a', '#c83030', { ears: 'none', face: 'spider', tail: 'none', x: ['legs8'] }, AB.web(), { poisonBite: 1, poisonImmune: 1 });
  A('cassowary', '食火雞', 14, L, '#1a1a22', '#2a80e0', { ears: 'none', face: 'beak', tail: 'feathers', x: ['casque', 'wattle'] }, AB.cassowary(), { bird: 1 });
  A('mammoth', '長毛象', 14, C, '#7a5038', '#a87858', { ears: 'small', face: 'trunk', tail: 'thin', x: ['bigtusks', 'shaggy'] }, AB.snowball(), ARC);
  A('blueWhale', '藍鯨', 14, O, '#4a6a9a', '#b8c8e0', { ears: 'none', face: 'whale', tail: 'fluke', pat: 'specks' }, AB.tailSlap(), SEA);
  A('blackWidow', '黑寡婦蜘蛛', 14, D, '#1a1a1e', '#e02020', { ears: 'none', face: 'spider', tail: 'none', x: ['legs8', 'hourglass'] }, AB.widow(), m(DES, { poisonBite: 1, poisonImmune: 1 }));
  // Tier 15
  A('dragon', '龍', 15, L, '#4aa040', '#f0d050', { ears: 'none', face: 'dragon', tail: 'spiked', x: ['wings', 'horns2'] }, AB.fireball(1), { flyer: 1, fire: 1, fireImmune: 1 });
  A('trex', '暴龍', 15, L, '#6a8a4a', '#c8b880', { ears: 'none', face: 'rex', tail: 'thick', pat: 'scales' }, AB.jaw(), { mud: 1, bones: 1 });
  A('kraken', '海怪克拉肯', 15, O, '#8a3a6a', '#d080b0', { ears: 'none', face: 'none', tail: 'none', x: ['tentacles8', 'mantle'] }, AB.whirl(), SEA);
  A('kingCrab', '帝王蟹', 15, O, '#c03028', '#f08060', { ears: 'none', face: 'none', tail: 'none', x: ['bigclaws', 'legs', 'spikes'] }, AB.smash(), m(SEA, { land: 1, notail: 1 }));
  A('yeti', '雪怪', 15, C, '#e8f0f8', '#7ab0d8', { ears: 'none', face: 'ape', tail: 'none', x: ['shaggy'] }, AB.snowRoar(), m(ARC, { swim: 1 }));
  A('pterodactyl', '翼手龍', 15, D, '#a06040', '#e8b080', { ears: 'none', face: 'ptero', tail: 'none', x: ['bigwings', 'crestback'] }, AB.carry(0, '飛到高空俯衝抓起獵物，再摔下去'), m(DES, { bird: 1 }));
  A('phoenix', '鳳凰', 15, V, '#f05020', '#f8d040', { ears: 'none', face: 'hookbeak', tail: 'flame', x: ['wings', 'flames'] }, AB.tornado(), { lava: 1, flyer: 1, fire: 1, fireImmune: 1 });
  // Tier 16
  A('dinoMonster', '恐龍怪獸', 16, L, '#3a7a5a', '#a0d0a0', { ears: 'none', face: 'rex', tail: 'spiked', x: ['backplates'] }, AB.dino(), { mud: 1, heat: 1, bones: 1 });
  A('lavaMonster', '熔岩怪獸', 16, V, '#3a2a28', '#ff7020', { ears: 'none', face: 'monster', tail: 'none', x: ['lavacracks', 'flames'] }, AB.sinkhole(), { lava: 1, flyer: 1, fire: 1, fireImmune: 1, bones: 1 });
  A('seaMonster', '海怪', 16, O, '#2a5a6a', '#60c0b0', { ears: 'none', face: 'monster', tail: 'fluke', x: ['fins', 'spikes'] }, AB.whirl(300, '製造巨大漩渦，吸入動物與食物'), m(SEA, { bones: 1 }));
  A('iceMonster', '冰霜怪獸', 16, C, '#a0d8f0', '#f0faff', { ears: 'none', face: 'monster', tail: 'none', x: ['crystals'] }, AB.iceCrystal(), m(ARC, { bones: 1, freezeBite: 1 }));
  A('giantScorpion', '巨型蠍子', 16, D, '#2a2028', '#a04040', { ears: 'none', face: 'spider', tail: 'stinger', x: ['bigclaws', 'legs'] }, AB.sting(), m(DES, { fireImmune: 1, bones: 1 }));
  // Tier 17
  A('blackDragon', '黑龍', 17, V, '#1e1a22', '#c02818', { ears: 'none', face: 'dragon', tail: 'spiked', x: ['bigwings', 'horns2', 'lavacracks'] }, AB.fireball(2), { lava: 1, flyer: 1, fire: 1, fireImmune: 1, bones: 1, volcanoHide: 1 });

  // ---------------- 稀有動物 ----------------
  R('pigeon', 'whiteDove', '白鴿', '#f8f8fa', '#e0e4ec', 'uncommon');
  R('pig', 'pinkyPig', '粉紅豬', '#ff8ab8', '#ff5090', 'uncommon');
  R('pig', 'stinkyPig', '臭臭豬', '#8a9a50', '#6a7a30', 'rare', { ab: AB.stink(170) });
  R('deer', 'muskDeer', '麝鹿', '#6a5040', '#c8b098', 'uncommon', { look: { x: ['fangs'] } });
  R('deer', 'marshDeer', '沼澤鹿', '#a05a30', '#f0c890', 'rare', { p: { mud: 1 } });
  R('donkey', 'jackass', '傑克驢', '#6a5a50', '#c8b8a8', 'uncommon');
  R('macaw', 'blueMacaw', '藍金剛鸚鵡', '#2a70e0', '#f0d030', 'uncommon');
  R('macaw', 'spixMacaw', '小藍金剛鸚鵡', '#3a90d8', '#a0c8f0', 'rare');
  R('cheetah', 'jaguar', '美洲豹', '#d8a040', '#f0e0c0', 'uncommon', { look: { pat: 'rosettes', x: [] } });
  R('cheetah', 'leopard', '花豹', '#e0b050', '#f8ecd0', 'rare', { look: { pat: 'rosettes', x: [] } });
  R('cheetah', 'blackPanther', '黑豹', '#1e1e24', '#3a3a44', 'epic', { look: { pat: 'none', x: [] } });
  R('toucan', 'fieryToucan', '火焰巨嘴鳥', '#a02010', '#f8c020', 'rare');
  R('toucan', 'lavaToucan', '熔岩巨嘴鳥', '#2a1a18', '#ff6010', 'epic', { ab: Object.assign(AB.fireball(1, '吐出火球（熔岩巨嘴鳥）'), { cd: 5 }), p: { lava: 1, fire: 1, fireImmune: 1 } });
  R('pufferfish', 'yellowPuffer', '黃金河豚', '#f8d820', '#fff8c0', 'uncommon');
  R('pufferfish', 'demonFish', '惡魔魚', '#4a1a3a', '#e03060', 'epic', { look: { x: ['fins', 'spikes', 'horns2'] } });
  R('lion', 'whiteLion', '白獅', '#f4ecdc', '#d8c8a8', 'rare');
  R('lion', 'blackLion', '黑獅', '#3a3028', '#1a1410', 'epic');
  R('tiger', 'whiteTiger', '白老虎', '#f4f4f0', '#2a2a2a', 'rare');
  R('falcon', 'predatorFalcon', '獵食者獵鷹', '#3a3a48', '#e0c050', 'rare');
  R('markhor', 'bigGoat', '大山羊', '#e8e0d0', '#8a7a68', 'rare');
  R('rhino', 'whiteRhino', '白犀牛', '#d8d8dc', '#f0f0f4', 'uncommon');
  R('rhino', 'blackRhino', '黑犀牛', '#3a3a40', '#5a5a64', 'rare');
  R('giraffe', 'whiteGiraffe', '白長頸鹿', '#f8f4ec', '#d8c8a8', 'rare');
  R('eagle', 'goldenEagle', '金鵰', '#c89020', '#f8d860', 'legendary', { ab: AB.carry(1, '能抓起任何動物（包含更高等級）飛走') });
  R('eagle', 'harpyEagle', '角鵰', '#5a5a68', '#e8e8ec', 'epic');
  R('yeti', 'aquaYeti', '水藍雪怪', '#60c0e0', '#e0f8ff', 'rare');
  R('blackDragon', 'kingDragon', '龍王', '#5a1a5a', '#f0c030', 'legendary', { ab: AB.stream(), look: { x: ['bigwings', 'horns2', 'crown'] }, p: { tailSlapS: 1 } });

  const RARITY = {
    uncommon: { n: '少見', c: '#74e18c', chance: 0.12 },
    rare: { n: '稀有', c: '#4cafff', chance: 0.06 },
    epic: { n: '史詩', c: '#a366ff', chance: 0.03 },
    legendary: { n: '傳說', c: '#fcd13a', chance: 0.015 },
  };

  const COMMON = ANIMALS.filter((a) => !a.rare);
  const RARES_OF = {};
  for (const a of ANIMALS) if (a.rare) (RARES_OF[a.rare.base] = RARES_OF[a.rare.base] || []).push(a);

  // 進化選項：下一階所有生態區的動物，目前所在生態區的排在前面（選別區的動物會被傳送過去）
  function evolveOptions(tier, biome, rnd = Math.random) {
    const t = tier + 1;
    if (t >= TIER_XP.length) return [];
    const home = biome === 'volcano' ? 'land' : biome;
    const list = COMMON.filter((a) => a.t === t)
      .sort((a, b) => (b.b === home || b.b === biome) - (a.b === home || a.b === biome));
    return list.map((a) => {
      const rares = RARES_OF[a.id];
      if (rares) {
        for (const r of rares) if (rnd() < RARITY[r.rare.r].chance) return r.i;
      }
      return a.i;
    });
  }

  function spawnAnimal(biome) {
    const list = COMMON.filter((a) => a.t === 0 && a.b === biome);
    return (list[0] || BY_ID.mouse).i;
  }

  // ---------------- 食物 ----------------
  // t = 可以吃的最低等級（0 起算）, xp, r 半徑, w 補水, heal 回血
  const FOODS = [];
  const FOOD_ID = {};
  function F(id, n, o) {
    const f = Object.assign({ id, n, t: 0, xp: 3, r: 8, w: 0, heal: 0 }, o);
    f.i = FOODS.length;
    FOODS.push(f);
    FOOD_ID[id] = f;
    return f;
  }
  F('berry', '紅色莓果', { xp: 3, r: 7 });
  F('mushSmall', '小蘑菇', { t: 2, xp: 10, r: 11, split: [['berry', 3]] });
  F('mushRed', '紅色蘑菇', { t: 5, xp: 30, r: 15, split: [['mushSmall', 2], ['berry', 3]] });
  F('mushBush', '蘑菇叢', { t: 8, xp: 60, r: 24 });
  F('cloudberry', '雲莓', { t: 1, xp: 7, r: 9 });
  F('chili', '辣椒', { t: 3, xp: 8, r: 10, buff: 'speed' });
  F('pear', '梨子', { t: 2, xp: 10, r: 11, w: 4 });
  F('raspberry', '樹莓', { t: 1, xp: 6, r: 9 });
  F('carrot', '紅蘿蔔', { t: 3, xp: 14, r: 12 });
  F('beehive', '蜂巢', { t: 6, xp: 30, r: 20, bites: 3, bees: 1 });
  F('gemSmall', '小寶石', { xp: 2, r: 13, heal: 5, bites: 14, repeat: 1 });
  F('watermelon', '西瓜', { t: 9, xp: 120, r: 26, w: 30, split: [['wmSlice', 6]] });
  F('wmSlice', '西瓜片', { t: 4, xp: 16, r: 12, w: 10 });
  F('lavaChunk', '熔岩塊', { t: 12, xp: 150, r: 22, lavaGain: 25 });
  F('gemBig', '大寶石', { xp: 8, r: 26, heal: 18, bites: 16, repeat: 1 });
  F('kelpBig', '大海帶', { t: 6, xp: 45, r: 22, w: 10 });
  F('kelpSmall', '小海帶', { xp: 3, r: 9, w: 2 });
  F('conch', '海螺', { t: 9, xp: 90, r: 20 });
  F('chestnut', '栗子', { t: 2, xp: 9, r: 10 });
  F('snowberry', '莓果', { xp: 3, r: 7 });
  F('blueberry', '藍莓', { xp: 4, r: 7 });
  F('cactus', '仙人掌', { t: 8, xp: 60, r: 22, hurt: 5 });
  F('aloe', '蘆薈', { t: 6, xp: 35, r: 18, buff: 'regen' });
  F('melon', '甜瓜', { t: 7, xp: 70, r: 22, w: 20, split: [['melonSlice', 4]] });
  F('melonSlice', '甜瓜片', { t: 4, xp: 15, r: 11, w: 8 });
  F('orange', '橘子', { xp: 4, r: 9, w: 2 });
  F('dragonfruit', '火龍果', { t: 4, xp: 20, r: 12, w: 4 });
  F('meatBig', '大肉塊', { t: 4, xp: 0, r: 18 });
  F('meatSmall', '小肉塊', { xp: 0, r: 11 });
  F('bone', '骨頭', { t: 0, xp: 0, r: 16, bone: 1 });

  // 生成規則：zone = 'land' | 'ocean' | 'arctic' | 'desert' | 'volcano' | 'mud' | 'lavaPit'
  const SPAWN = [
    ['land', 'berry', 170], ['land', 'mushSmall', 55], ['land', 'mushRed', 22], ['land', 'mushBush', 12],
    ['land', 'cloudberry', 40], ['land', 'chili', 16], ['land', 'pear', 25], ['land', 'raspberry', 45], ['land', 'gemSmall', 5],
    ['mud', 'carrot', 22], ['mud', 'beehive', 7],
    ['lavaPit', 'watermelon', 9], ['lavaPit', 'wmSlice', 16],
    ['volcano', 'lavaChunk', 16], ['volcano', 'gemBig', 2], ['volcano', 'watermelon', 4], ['volcano', 'wmSlice', 12],
    ['ocean', 'kelpBig', 30], ['ocean', 'kelpSmall', 120], ['ocean', 'conch', 24],
    ['arctic', 'chestnut', 40], ['arctic', 'pear', 22], ['arctic', 'berry', 70], ['arctic', 'mushBush', 8],
    ['arctic', 'snowberry', 60], ['arctic', 'blueberry', 60],
    ['desert', 'cactus', 24], ['desert', 'aloe', 18], ['desert', 'melon', 14], ['desert', 'orange', 70], ['desert', 'dragonfruit', 30],
  ];

  // NPC：蛞蝓、小蜜蜂、鴕鳥寶寶
  const NPCS = {
    seaSlug: { n: '海蛞蝓', r: 14, sp: 40, hp: 1, t: 2, xp: 40, zone: 'ocean', count: 14 },
    bee: { n: '小蜜蜂', r: 8, sp: 230, hp: 1, t: 6, xp: 20, life: 10, dmg: 3 },
    ostrichBaby: { n: '鴕鳥寶寶', r: 12, sp: 300, hp: 1, t: 99, life: 12, dmg: 4 },
  };

  const BOT_NAMES = [
    '小黑', '阿福', '咪咪', '大壯', '旺財', '皮皮', '豆豆', '球球', '阿呆', '胖虎', '小白', '阿花',
    'Shadow', 'Ninja', 'Hunter', 'Rex', 'Bolt', 'Luna', 'Max', 'Kiwi', 'Mochi', 'Tofu', 'Pixel', 'Nova',
  ];

  return {
    GEO, BIOMES, biomeAt, TIER_XP, tierRadius, tierSpeed, viewRadius,
    ANIMALS, BY_ID, RARITY, evolveOptions, spawnAnimal,
    FOODS, FOOD_ID, SPAWN, NPCS, BOT_NAMES,
  };
});
