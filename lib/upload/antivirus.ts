// lib/upload/antivirus.ts — 上传文件的病毒扫描（可选 ClamAV）
// 后台「设置 → 附件」配置优先，环境变量作为兜底；
// 配置后所有上传在落盘前通过 ClamAV INSTREAM 协议扫描，未配置时直接放行。
import 'server-only';
import net from 'node:net';
import { getSiteSetting } from '@/lib/site';

export interface VirusScanResult {
  clean: boolean;
  /** 未配置或扫描服务不可用时跳过 */
  skipped?: boolean;
  /** 检测结果或跳过原因 */
  reason?: string;
}

const CHUNK_SIZE = 64 * 1024;

interface VirusScanConfig {
  enabled: boolean;
  host: string;
  port: number;
  /** clamd 的 unix socket 路径：填了优先于 TCP（Linux 部署常用） */
  socketPath: string;
  /** 扫描服务不可用时是否拒绝上传 */
  required: boolean;
  timeoutMs: number;
}

/** 后台设置优先，环境变量兜底；读取失败（构建、无数据库）时按未配置处理 */
async function resolveConfig(): Promise<VirusScanConfig> {
  let site: Awaited<ReturnType<typeof getSiteSetting>> | null = null;
  try {
    site = await getSiteSetting();
  } catch {
    site = null;
  }

  const envHost = (process.env.CLAMAV_HOST || '').trim();
  const dbHost = (site?.virusScanHost || '').trim();
  const socketPath = (site?.virusScanSocket || process.env.CLAMAV_SOCKET || '').trim();
  return {
    // 后台开关是主开关；数据库里没填主机时，环境变量可作为兜底启用
    enabled: Boolean(site?.virusScanEnabled) || (!dbHost && !socketPath && Boolean(envHost)),
    host: dbHost || envHost,
    port: site?.virusScanPort || Number(process.env.CLAMAV_PORT || 3310) || 3310,
    socketPath,
    required: Boolean(site?.virusScanRequired) || process.env.CLAMAV_REQUIRED === '1',
    timeoutMs: site?.virusScanTimeoutMs || Number(process.env.CLAMAV_TIMEOUT_MS || 10_000) || 10_000,
  };
}

/** 建立与 clamd 的连接：配置了 unix socket 就走 socket，否则走 TCP */
function connectClamd(config: VirusScanConfig): net.Socket {
  return config.socketPath
    ? net.createConnection({ path: config.socketPath })
    : net.createConnection({ host: config.host, port: config.port });
}

/**
 * 连通性测试：向 clamd 发送 PING，期望返回 PONG。
 * 后台「设置 → 附件」的测试按钮用它，避免只能靠真实上传才发现扫描服务没起来。
 */
export async function pingVirusScanner(): Promise<{ ok: boolean; message: string; latencyMs?: number }> {
  const config = await resolveConfig();
  if (!config.host && !config.socketPath) return { ok: false, message: '未配置 ClamAV 主机或 socket' };
  if (!config.enabled) return { ok: false, message: '病毒扫描未启用' };

  const started = Date.now();
  return new Promise((resolve) => {
    const socket = connectClamd(config);
    let response = '';
    let settled = false;
    const finish = (result: { ok: boolean; message: string; latencyMs?: number }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(config.timeoutMs, () => finish({ ok: false, message: '连接超时' }));
    socket.on('connect', () => socket.write('zPING\0'));
    socket.on('data', (data) => {
      response += data.toString('utf8');
    });
    socket.on('end', () => {
      const text = response.trim();
      if (text.includes('PONG')) {
        const latencyMs = Date.now() - started;
        finish({ ok: true, message: `ClamAV 可用（${latencyMs}ms）`, latencyMs });
      } else {
        finish({ ok: false, message: text || '返回内容无法识别' });
      }
    });
    socket.on('error', (err) => finish({ ok: false, message: err.message }));
  });
}

/**
 * 通过 ClamAV INSTREAM 扫描 Buffer。
 * 协议：zINSTREAM\0 + 若干「4 字节大端长度 + 数据」块 + 4 字节零长度结束。
 */
export async function scanUploadBuffer(buffer: Buffer): Promise<VirusScanResult> {
  const config = await resolveConfig();
  if (!config.enabled || (!config.host && !config.socketPath)) return { clean: true, skipped: true };

  return new Promise<VirusScanResult>((resolve) => {
    const socket = connectClamd(config);
    let response = '';
    let settled = false;

    const finish = (result: VirusScanResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const unavailable = (reason: string): VirusScanResult => {
      console.warn('[upload] 病毒扫描不可用:', reason);
      return config.required
        ? { clean: false, reason: `病毒扫描不可用：${reason}` }
        : { clean: true, skipped: true, reason };
    };

    socket.setTimeout(config.timeoutMs, () => finish(unavailable('扫描超时')));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      for (let offset = 0; offset < buffer.length; offset += CHUNK_SIZE) {
        const chunk = buffer.subarray(offset, offset + CHUNK_SIZE);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length, 0);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (data) => {
      response += data.toString('utf8');
    });
    socket.on('end', () => {
      if (response.includes('FOUND')) {
        finish({ clean: false, reason: response.trim() || '检测到恶意内容' });
      } else if (response.includes('OK')) {
        finish({ clean: true });
      } else {
        finish(unavailable(response.trim() || '扫描服务返回异常'));
      }
    });
    socket.on('error', (err) => finish(unavailable(err.message)));
  });
}
