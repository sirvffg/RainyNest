import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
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
  },
  // 旧个人页面已迁移到个人中心
  async redirects() {
    return [{ source: '/profile', destination: '/uc/profile', permanent: true }];
  },
  // 插件 customApi 的根路径映射（rss-feed 预装，固定映射）
  async rewrites() {
    return {
      beforeFiles: [
        { source: '/rss.xml', destination: '/api/plugin/rss-feed/rss.xml' },
        { source: '/atom.xml', destination: '/api/plugin/rss-feed/atom.xml' },
        // Momark 编辑器插入 draw.io 时默认请求 /drawio，映射到随编辑器部署的离线资源
        { source: '/drawio/:path*', destination: '/momark/drawio/:path*' },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
