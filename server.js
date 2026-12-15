// 零依賴伺服器：只需 Node.js，不需要 npm install
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { World, Host } = require('./public/shared/world.js');

const PORT = Number(process.env.PORT) || 3000;
const BOTS = process.env.BOTS != null ? Number(process.env.BOTS) : 20;
const XP_RATE = Number(process.env.XP_RATE) || 1;
const PUBLIC = path.join(__dirname, 'public');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

const world = new World({ bots: BOTS, xpRate: XP_RATE });
const host = new Host(world, { allowCheat: process.env.CHEAT !== '0' });
host.start();

function frame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if ((req.headers.upgrade || '').toLowerCase() !== 'websocket' || !key) {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);

  let buf = Buffer.alloc(0);
  let closed = false;
  let msgCount = 0;
  let msgWindow = Date.now();

  const client = host.connect((msg) => {
    if (closed || socket.destroyed) return;
    // 網路太慢的客戶端略過畫面更新，避免記憶體堆積
    if (msg.t === 's' && socket.writableLength > 512 * 1024) return;
    socket.write(frame(0x1, Buffer.from(JSON.stringify(msg))));
  });

  const close = () => {
    if (closed) return;
    closed = true;
    host.disconnect(client);
    socket.destroy();
  };

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(MAX_PAYLOAD)) return close();
        len = Number(big);
        off = 10;
      }
      if (!masked || len > MAX_PAYLOAD) return close();
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      off += 4;
      const data = Buffer.from(buf.subarray(off, off + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + len);

      if (opcode === 0x8) {
        if (!socket.destroyed) socket.end(frame(0x8, Buffer.alloc(0)));
        return close();
      }
      if (opcode === 0x9) {
        socket.write(frame(0xa, data));
        continue;
      }
      if (opcode !== 0x1) continue;

      const now = Date.now();
      if (now - msgWindow > 1000) {
        msgWindow = now;
        msgCount = 0;
      }
      if (++msgCount > 120) return close();

      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        continue;
      }
      host.message(client, msg);
    }
  });
  socket.on('close', close);
  socket.on('error', close);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🐾 動物進化 .io 伺服器已啟動（機器人數量：${BOTS}，經驗倍率：${XP_RATE}×）`);
  console.log(`   本機遊玩：  http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`   區網朋友：  http://${a.address}:${PORT}`);
    }
  }
  console.log('');
});
