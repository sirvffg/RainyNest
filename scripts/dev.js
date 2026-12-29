// 本地开发启动器：同时运行 next dev 与 80 端口域名转发
// 使 http://rainynext.cn/（hosts 指向 127.0.0.1）与 http://localhost:3000 同时可用
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const NEXT_PORT = 3000;
const DOMAIN_PORT = 80;

const proxy = http.createServer((req, res) => {
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: NEXT_PORT,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, 'x-forwarded-host': req.headers.host || '', 'x-forwarded-proto': 'http' },
    },
    (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('RainyNest dev server 未就绪');
  });
  req.pipe(upstream);
});

// HMR WebSocket 透传
proxy.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(NEXT_PORT, '127.0.0.1', () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    upstream.write(`${raw}\r\n`);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

let started = false;
function startNext() {
  if (started) return;
  started = true;
  const nextBin = path.join(__dirname, '..', 'node_modules', 'next', 'dist', 'bin', 'next');
  const child = spawn(process.execPath, [nextBin, 'dev', ...process.argv.slice(2)], { stdio: 'inherit' });
  child.on('exit', (code) => {
    proxy.close();
    process.exit(code ?? 0);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => child.kill(sig));
  }
}

proxy.on('error', (err) => {
  console.warn(
    err.code === 'EADDRINUSE'
      ? `[dev-domain] 端口 ${DOMAIN_PORT} 被占用，跳过 http://rainynext.cn 转发`
      : `[dev-domain] 域名转发启动失败：${err.message}`
  );
  startNext();
});

proxy.listen(DOMAIN_PORT, () => {
  console.log(`[dev-domain] http://rainynext.cn/ -> http://localhost:${NEXT_PORT}`);
  startNext();
});
