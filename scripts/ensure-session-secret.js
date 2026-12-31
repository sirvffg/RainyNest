// scripts/ensure-session-secret.js — .env 里的会话密钥为空时生成随机值写回
// boot.sh 首次启动调用；已有非空密钥时直接跳过，不会让已登录用户掉线
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { projectRoot } = require('./lib/data-root.cjs');

const KEYS = ['NEXTAUTH_SECRET', 'AUTH_SECRET'];
const envFile = path.join(projectRoot, '.env');

let text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';

function readValue(key) {
  const match = text.match(new RegExp('^[ \\t]*' + key + '[ \\t]*=(.*)$', 'm'));
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '');
}

if (KEYS.every((key) => readValue(key) !== '')) {
  console.log('[boot] 会话密钥已存在，跳过生成');
  process.exit(0);
}

const value = crypto.randomBytes(32).toString('base64');
for (const key of KEYS) {
  const pattern = new RegExp('^[ \\t]*' + key + '[ \\t]*=.*$', 'm');
  if (pattern.test(text)) {
    text = text.replace(pattern, `${key}="${value}"`);
  } else {
    if (text && !text.endsWith('\n')) text += '\n';
    text += `${key}="${value}"\n`;
  }
}
fs.writeFileSync(envFile, text);
console.log('[boot] 已生成会话密钥并写入 .env');
