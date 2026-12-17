// prisma/seed-pages.ts — 初始化自带的两个独立页面示例（Markdown / HTML）
// 只在页面不存在时创建 不会覆盖用户已经改过的内容

export interface DemoPage {
  title: string;
  slug: string;
  summary: string;
  content: string;
  contentFormat: 'markdown' | 'html';
  status: 'PUBLISHED';
  allowComment: boolean;
}

// ── Markdown 示例：展示站内 Markdown 管线支持的内容 ────────────────
const MARKDOWN_CONTENT = [
  '# Markdown 示例',
  '',
  '这是独立页面的 Markdown 模式 适合文档 说明页 图文内容 专注写作 不用关心样式',
  '',
  '## 文本样式',
  '',
  '**加粗** *斜体* ~~删除线~~ `行内代码` 以及 [站内链接](/blog)',
  '',
  '## 列表',
  '',
  '- 无序列表',
  '- 支持嵌套',
  '  - 二级条目',
  '- 项目之间自动留白',
  '',
  '1. 有序列表',
  '2. 第二项',
  '3. 第三项',
  '',
  '- [x] 已完成的任务',
  '- [ ] 待办的任务',
  '',
  '## 表格',
  '',
  '| 模式 | 编辑方式 | 适合场景 |',
  '| --- | --- | --- |',
  '| Markdown | 表单编辑 | 文档 说明页 图文内容 |',
  '| HTML | 代码编辑器 | 自定义布局 交互动效 |',
  '',
  '## 引用',
  '',
  '> 好的排版让内容自己说话',
  '',
  '## 代码',
  '',
  '```ts',
  "type PageMode = 'markdown' | 'html';",
  '',
  'export function describe(mode: PageMode): string {',
  "  return mode === 'html' ? '沙箱 iframe 渲染' : 'Markdown 渲染';",
  '}',
  '```',
  '',
  '## 数学公式',
  '',
  '行内公式 $E = mc^2$ 与独立公式',
  '',
  '$$',
  '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
  '$$',
  '',
  '## 下一步',
  '',
  '1. 在后台「页面」里编辑这篇示例',
  '2. 换成自己的内容后保存',
  '3. 需要自定义布局或交互时切换到 HTML 模式',
].join('\n');

// ── HTML 示例：完整网页 展示样式 动效 接口取数 内嵌组件 ─────────────
const HTML_CONTENT = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>HTML 示例</title>
<style>
  :root{--ink:#0f172a;--muted:#64748b;--line:#e5eaf3;--blue:#2563eb;--bg:#fbfcfe}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;line-height:1.6}
  .wrap{max-width:880px;margin:0 auto;padding:48px 20px 64px}
  .reveal{opacity:0;transform:translateY(18px);transition:opacity .65s cubic-bezier(.22,1,.36,1),transform .65s cubic-bezier(.22,1,.36,1)}
  .reveal.in{opacity:1;transform:none}
  .hero{position:relative;padding:44px 32px;border:1px solid var(--line);border-radius:20px;background:#fff;overflow:hidden}
  .hero::before{content:"";position:absolute;right:-90px;top:-120px;width:320px;height:320px;border-radius:50%;background:radial-gradient(circle,rgba(59,130,246,.16),rgba(59,130,246,0) 68%)}
  .hero::after{content:"";position:absolute;left:-120px;bottom:-150px;width:280px;height:280px;border-radius:50%;background:radial-gradient(circle,rgba(37,99,235,.1),rgba(37,99,235,0) 70%)}
  .badge{position:relative;display:inline-flex;align-items:center;gap:6px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--blue);background:#eff6ff;border:1px solid #dbeafe;border-radius:999px;padding:4px 12px}
  h1{position:relative;margin:16px 0 10px;font-size:32px;line-height:1.25;letter-spacing:-.02em}
  .lead{position:relative;margin:0;color:var(--muted);font-size:14px;max-width:560px}
  .actions{position:relative;display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}
  .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--blue);border-radius:10px;background:var(--blue);color:#fff;font-size:13px;font-weight:500;padding:9px 18px;text-decoration:none;cursor:pointer;transition:transform .18s ease,box-shadow .25s ease,background .25s ease}
  .btn:hover{transform:translateY(-1px);box-shadow:0 12px 24px -14px rgba(37,99,235,.7)}
  .btn:active{transform:scale(.96)}
  .btn.ghost{background:#fff;color:var(--ink);border-color:var(--line)}
  .btn.ghost:hover{border-color:#bfdbfe;color:var(--blue);box-shadow:0 10px 22px -16px rgba(15,23,42,.4)}
  .panel{margin-top:22px;padding:26px 24px;border:1px solid var(--line);border-radius:18px;background:#fff}
  h2{margin:0 0 6px;font-size:17px;letter-spacing:-.01em}
  .desc{margin:0 0 16px;color:var(--muted);font-size:13px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
  .card{display:block;border:1px solid var(--line);border-radius:12px;background:#fff;padding:14px;text-decoration:none;color:inherit;transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease}
  .card:hover{transform:translateY(-3px);border-color:#bfdbfe;box-shadow:0 14px 30px -20px rgba(30,64,175,.4)}
  .card h3{margin:0 0 6px;font-size:14px;line-height:1.45}
  .card p{margin:0 0 10px;color:var(--muted);font-size:12.5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .meta{font-size:11.5px;color:#94a3b8}
  .skeleton{height:104px;border-style:dashed;background:#f8fafc;color:#94a3b8;font-size:12.5px;display:flex;align-items:center;justify-content:center}
  .demo-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  .hint{font-size:12px;color:#94a3b8}
  .tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;margin-top:16px}
  .tile{border:1px solid var(--line);border-radius:12px;padding:16px;transition:transform .25s cubic-bezier(.22,1,.36,1),border-color .25s ease,box-shadow .25s ease}
  .tile:hover{transform:translateY(-3px);border-color:#bfdbfe;box-shadow:0 14px 30px -20px rgba(30,64,175,.4)}
  .tile h3{margin:0 0 4px;font-size:14px}
  .tile p{margin:0;color:var(--muted);font-size:12.5px}
  .dot{display:block;width:8px;height:8px;border-radius:50%;background:var(--blue);margin-bottom:10px}
  .tile:hover .dot{animation:pulse .9s ease}
  @keyframes pulse{0%{box-shadow:0 0 0 0 rgba(37,99,235,.45)}100%{box-shadow:0 0 0 12px rgba(37,99,235,0)}}
  #counter.pop{animation:bump .32s cubic-bezier(.34,1.56,.64,1)}
  @keyframes bump{0%{transform:scale(1)}45%{transform:scale(1.08)}100%{transform:scale(1)}}
  .foot{margin-top:26px;text-align:center;color:#94a3b8;font-size:12px}
  @media (prefers-reduced-motion:reduce){.reveal{opacity:1;transform:none;transition:none}.btn,.card,.tile{transition:none}}
</style>
</head>
<body>
<div class="wrap">
  <header class="hero reveal">
    <span class="badge">HTML 模式</span>
    <h1>这个页面完全由你写</h1>
    <p class="lead">完整的 HTML / CSS / JavaScript 在隔离沙箱里运行 可以直接调用站内接口 也能内嵌站点组件 保存后按原样渲染</p>
    <div class="actions">
      <a class="btn" href="/blog" target="_top">去看看文章</a>
      <a class="btn ghost" href="/console/pages" target="_top">编辑这个页面</a>
    </div>
  </header>

  <section class="panel reveal">
    <h2>接口取数</h2>
    <p class="desc">下面三张卡片由脚本 fetch /api/posts 渲染 不是写死的</p>
    <div class="grid" id="api-list"></div>
    <button class="btn ghost" id="reload" type="button" style="margin-top:14px">重新加载</button>
  </section>

  <section class="panel reveal">
    <h2>内嵌站点组件</h2>
    <p class="desc">写一个占位标签 由站点服务端渲染真实数据 组件内链接跳转整站</p>
    <rn-posts limit="3" order="latest" />
    <rn-link-apply />
  </section>

  <section class="panel reveal">
    <h2>交互动效</h2>
    <p class="desc">按钮与卡片都是纯 CSS 过渡 不依赖任何框架</p>
    <div class="demo-row">
      <button class="btn" id="counter" type="button">点我 0</button>
      <span class="hint">按下有缩放 数字带弹跳</span>
    </div>
    <div class="tiles">
      <article class="tile"><span class="dot"></span><h3>过渡</h3><p>悬停抬升 边框变色 阴影展开</p></article>
      <article class="tile"><span class="dot"></span><h3>入场</h3><p>滚动到视口时逐块淡入上移</p></article>
      <article class="tile"><span class="dot"></span><h3>弹性</h3><p>点击反馈使用回弹曲线</p></article>
    </div>
  </section>

  <footer class="foot reveal">内容在后台「页面」里编辑 随时可以在 Markdown 与 HTML 之间切换</footer>
</div>
<rn-backtop />
<script>
(function () {
  // 滚动入场
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });

  // 接口取数：/api/posts 是公开读接口 返回 list 与 total
  var list = document.getElementById('api-list');
  function fmt(date) {
    var d = new Date(date);
    if (isNaN(d.getTime())) return '';
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '.' + m + '.' + day;
  }
  function card(post) {
    var a = document.createElement('a');
    a.className = 'card';
    a.href = '/blog/' + post.slug;
    a.target = '_top';
    var h = document.createElement('h3');
    h.textContent = post.title;
    var p = document.createElement('p');
    p.textContent = post.summary || '暂无摘要';
    var meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = fmt(post.publishedAt || post.createdAt);
    a.appendChild(h);
    a.appendChild(p);
    a.appendChild(meta);
    return a;
  }
  function skeleton() {
    var d = document.createElement('div');
    d.className = 'card skeleton';
    d.textContent = '加载中';
    return d;
  }
  function load() {
    list.innerHTML = '';
    list.appendChild(skeleton());
    list.appendChild(skeleton());
    list.appendChild(skeleton());
    fetch('/api/posts?size=3', { cache: 'no-store' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        list.innerHTML = '';
        var rows = (data && data.list) || [];
        if (!rows.length) {
          var empty = document.createElement('div');
          empty.className = 'card skeleton';
          empty.textContent = '还没有文章';
          list.appendChild(empty);
          return;
        }
        rows.forEach(function (post) { list.appendChild(card(post)); });
      })
      .catch(function () {
        list.innerHTML = '';
        var fail = document.createElement('div');
        fail.className = 'card skeleton';
        fail.textContent = '加载失败 稍后重试';
        list.appendChild(fail);
      });
  }
  document.getElementById('reload').addEventListener('click', load);
  load();

  // 计数器：点击弹跳
  var count = 0;
  var btn = document.getElementById('counter');
  btn.addEventListener('click', function () {
    count += 1;
    btn.textContent = '点我 ' + count;
    btn.classList.remove('pop');
    void btn.offsetWidth;
    btn.classList.add('pop');
  });
})();
</script>
</body>
</html>`;

export const DEMO_PAGES: DemoPage[] = [
  {
    title: 'Markdown 示例',
    slug: 'markdown-demo',
    summary: '独立页面的 Markdown 模式示例 展示文本 列表 表格 代码 数学公式',
    content: MARKDOWN_CONTENT,
    contentFormat: 'markdown',
    status: 'PUBLISHED',
    allowComment: true,
  },
  {
    title: 'HTML 示例',
    slug: 'html-demo',
    summary: '独立页面的 HTML 模式示例 展示自定义样式 动效 接口取数 与内嵌站点组件',
    content: HTML_CONTENT,
    contentFormat: 'html',
    status: 'PUBLISHED',
    allowComment: true,
  },
];
