# 儲存點（2026-12-14）— 第二版大改版進行中

> 下次繼續時，把這份檔案給 AI 看，並說「從 CHECKPOINT.md 繼續製作」。

## 目前狀態
- **第一版（可以玩）**：`server.js` + `public/game.js` + `public/client.js` + `public/index.html` + `public/style.css`
  還是舊的 9 種 emoji 動物版本，執行 `node server.js` 就能玩。
- **第二版（製作中，尚未接上畫面）**：
  - ✅ `public/shared/data.js`：地圖設定、mope.io 全部 17 階 93 種動物＋26 種稀有動物、每隻的能力參數、30 種食物、NPC、生成規則
  - ✅ `public/shared/world.js`：全新遊戲邏輯，已用 Node 測試 20 隻機器人跑 2 分鐘無錯誤
  - ❌ `public/client/art.js`：動物/食物手繪圖（不用 emoji）— **尚未製作**（負責的子代理遇到 API 額度上限而中斷）
  - ❌ `public/client/main.js`、新的 `index.html` / `style.css`：畫面、操作、進化選擇介面 — **尚未製作**
  - ❌ `server.js` 改成載入 `public/shared/world.js`（目前還載入舊的 `public/game.js`）

## 第二版已完成的機制（world.js）
- 地圖：中間火山（會隨機噴發，噴發前 3 秒預警）、左右海洋、上方雪地、下方沙漠、中間陸地
- 陸地泥巴區（生紅蘿蔔、蜂巢）、沙漠岩漿坑（生西瓜）、雪地小火山（會小噴發）、陸地/雪地/沙漠的小水坑、躲藏洞
- 黑龍可躲進火山口（隱身＋無敵＋無視噴發）
- 每次進化跳出所有下一階動物供選擇（選別區的動物會被傳送過去），有機率出現稀有動物；25 秒未選自動選
- 咬一口扣血（不再一碰就死）；比你高階（紅色）的只能咬屁股，可獲得經驗值
- 岩漿/火焰持續燒傷；被燒死掉落大肉塊＋小肉塊＋骨頭（只有鬣狗、禿鷹、鱷魚、科摩多、暴龍、怪獸、黑龍能吃骨頭）
- 水分條（火系動物為岩漿條），0 時扣血；水坑/海洋補水，火山/岩漿補岩漿
- 左鍵/空白鍵：短衝刺，冷卻 0.5 秒
- S 鍵：噴水（火系動物噴火），消耗水分/岩漿條；水會讓蘑菇、西瓜、甜瓜分裂
- W 鍵：每隻動物的 mope.io 專屬技能（衝刺、挖洞、飛行、鑽地、縮殼、臭氣、暈眩、火球、漩渦、抓取、跳躍、召喚鴕鳥寶寶等）
- 進化後 1 秒無敵、出生 3 秒無敵
- 食物特效：辣椒加速、蘆薈持續回血、仙人掌咬了扣一點血、寶石可重複咬（會用完）、蜂巢咬了跑出 1~2 隻蜜蜂叮人
- NPC：海蛞蝓（海洋緩慢移動，可吃）、蜜蜂、鴕鳥寶寶
- 機器人：會四處遊蕩找食物、口渴會去喝水、偶爾狩獵但幾秒後就放棄，不會死追

## 接下來要做（照順序）
1. `public/client/art.js`：定義 `window.IOArt`
   - `drawAnimal(ctx, a, r, o)`：依 `a.look`（ears/face/tail/pat/x）畫出朝 +X 的俯視動物
   - `drawFood(ctx, f, r, seed, time)`、`drawNpc(ctx, kind, r, time)`、`drawProjectile(ctx, kind, r, time)`
   - `drawZone(ctx, kind, r, time)`、`drawEffect(ctx, fx, r, progress)`、`preview(canvas, a)`
   - 所有 look 代號可用 node 指令列出（見下方）
2. `public/client/main.js`：連線（沿用第一版 LocalConn/WSConn 架構，改用 `IOWorld.Host`）、繪製地形/生態區、插值、HUD（血量、水分/岩漿條、經驗條、W/S/衝刺冷卻）、進化選擇卡片（按 1~6 或點擊，送出 `{t:'pick', i}`）、火山預警、小地圖、手機按鈕（W、S、衝刺）
   - 輸入訊息：`{t:'i', a:角度, m:油門0~1, b:衝刺, w:W是否按住, s:噴水}`
   - 加入訊息：`{t:'join', name, biome:'land'|'ocean'|'arctic'|'desert'}`
   - 快照格式見 `world.js` 的 `snapshotFor()`
3. 新的 `index.html`（載入順序：`shared/data.js` → `shared/world.js` → `client/art.js` → `client/main.js`）、主選單加出生地選擇
4. `server.js`：`require('./public/shared/world.js')`，預設機器人 20 隻
5. 瀏覽器實測、調整平衡，最後刪掉舊的 `public/game.js`、`public/client.js`

## 常用指令
```powershell
# 暫存的免安裝 Node（重開機後可能被清掉，建議到 https://nodejs.org 安裝）
$env:Path="C:\Users\user\AppData\Local\Temp\opencode\node-v26.15.0-win-x64;$env:Path"
node server.js
# 測試新邏輯
node -e "const {World,Host}=require('./public/shared/world.js');const w=new World();const h=new Host(w);const c=h.connect(()=>{});h.message(c,{t:'join',name:'t'});for(let i=0;i<3600;i++)h.tick(1/30);console.log('ok')"
# 列出所有動物外觀代號
node -e "const D=require('./public/shared/data.js');const s=new Set();for(const a of D.ANIMALS){for(const k of ['ears','face','tail','pat'])if(a.look[k])s.add(k+':'+a.look[k]);for(const x of a.look.x||[])s.add('x:'+x)}console.log([...s].join(' '))"
```
