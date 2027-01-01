import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // 允许通过本机 hosts 映射的域名访问 dev server（含 HMR WebSocket 与 /_next 资源）
  allowedDevOrigins: ['rainynext.cn', '*.rainynext.cn'],
  // 锁定文件追踪根目录（防止 Next 把用户主目录误判为 workspace root，
  // 扫描 C:\Users\xiaha\Application Data 系统联接导致 EPERM）
  outputFileTracingRoot: __dirname,
  // 原生模块 / Node-only 依赖不打包，运行时直接 require
  serverExternalPackages: [
    'better-sqlite3',
    'bcryptjs',
    'nodemailer',
    'node-cron',
    '@prisma/client',
    'prisma',
    '@momark/core',
    'isomorphic-dompurify',
    // IP 属地离线库：需要按包内相对路径读取 data/ip2region.xdb，不能被 bundle
    'ip2region-ts',
    // 图片变体（?w=640）按需缩放：原生模块不能打进产物
    'sharp',
  ],
  images: {
    remotePatterns: [{ protocol: 'https', hostname: '**' }],
  },
  // 客户端路由缓存时长（秒）：同标签页跳转时 RSC 缓存的存活时间，
  // 静态页默认 5 分钟太长，统一压到 20s 保证后台改动前台更快可见
  experimental: {
    staleTimes: {
      dynamic: 20,
      static: 20,
    },
    // 经过 middleware 的请求体默认只保留前 10MB（超出部分被丢弃且不报错），
    // 站内升级包、附件上传动辄上百 MB，必须显式放开
    middlewareClientMaxBodySize: '300mb',
  },
  // 旧个人页面已迁移到个人中心
  async redirects() {
    return [{ source: '/profile', destination: '/uc/profile', permanent: true }];
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Momark 编辑器插入 draw.io 时默认请求 /drawio，映射到随编辑器部署的离线资源
        { source: '/drawio/:path*', destination: '/momark/drawio/:path*' },
        // 站点 Logo / Favicon 统一对外地址，实际文件存放在数据根 uploads 根目录
        { source: '/logo.webp', destination: '/uploads/logo.webp' },
        { source: '/favicon.webp', destination: '/uploads/favicon.webp' },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
