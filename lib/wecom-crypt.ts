// lib/wecom-crypt.ts — 企业微信回调消息签名校验与 AES 解密（WXBizMsgCrypt 兼容实现）
import crypto from 'node:crypto';

export function computeWecomSignature(token: string, timestamp: string, nonce: string, encrypt: string) {
  const parts = [token, timestamp, nonce, encrypt].sort();
  return crypto.createHash('sha1').update(parts.join('')).digest('hex');
}

export function verifyWecomSignature(
  token: string,
  msgSignature: string,
  timestamp: string,
  nonce: string,
  encrypt: string
): boolean {
  const expected = computeWecomSignature(token, timestamp, nonce, encrypt);
  if (expected.length !== msgSignature.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(msgSignature));
}

/** 解密企业微信回调消息 返回明文 XML 或 echostr 文本 */
export function decryptWecomMessage(opts: {
  encodingAESKey: string;
  receiveId: string;
  encrypt: string;
}): string {
  const key = Buffer.from(`${opts.encodingAESKey}=`, 'base64');
  if (key.length !== 32) throw new Error('EncodingAESKey 格式不正确');
  const iv = key.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  decipher.setAutoPadding(false);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(opts.encrypt, 'base64')),
    decipher.final(),
  ]);
  const pad = decrypted[decrypted.length - 1];
  if (pad < 1 || pad > 32) throw new Error('回调消息解密失败');
  const content = decrypted.subarray(0, decrypted.length - pad);
  if (content.length < 20) throw new Error('回调消息长度异常');
  const msgLen = content.readUInt32BE(16);
  if (20 + msgLen > content.length) throw new Error('回调消息长度异常');
  const msg = content.subarray(20, 20 + msgLen).toString('utf8');
  const receiveId = content.subarray(20 + msgLen).toString('utf8');
  if (opts.receiveId && receiveId !== opts.receiveId) {
    throw new Error('回调消息 ReceiveId 不匹配');
  }
  return msg;
}

/** 从 XML 文本中读取第一个指定标签的值 */
export function extractXmlTag(xml: string, tag: string): string | null {
  const match = xml.match(new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</${tag}>`));
  if (!match) return null;
  return (match[1] ?? match[2] ?? '').trim() || null;
}
