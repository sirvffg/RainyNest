// lib/widgets/page-widgets.ts — HTML 页面内嵌站级组件（<rn-*> 占位符服务端渲染）
import { db } from '@/lib/prisma';
import { getSiteSetting } from '@/lib/site';

type AttrMap = Record<string, string>;

function parseAttrs(raw: string): AttrMap {
  const map: AttrMap = {};
  const re = /([a-zA-Z-]+)\s*=\s*"([^"]*)"|([a-zA-Z-]+)\s*=\s*'([^']*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    if (m[1]) map[m[1].toLowerCase()] = m[2];
    else if (m[3]) map[m[3].toLowerCase()] = m[4];
  }
  return map;
}

const num = (v: string | undefined, fallback: number, max = 30) =>
  Math.min(max, Math.max(1, parseInt(v ?? '', 10) || fallback));

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const fmtDate = (d: Date | string | null) => {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return `${t.getFullYear()}.${String(t.getMonth() + 1).padStart(2, '0')}.${String(t.getDate()).padStart(2, '0')}`;
};

/**
 * 页面组件注册表
 * 新增组件只需调用 registerPageWidget 注册一个 <rn-xxx> 占位标签与渲染函数，
 * 之后即可在 HTML 页面正文里直接使用，无需改动渲染管线。
 */
export interface PageWidgetExample {
  /** 示例占位标签，如 <rn-posts limit="6" /> */
  usage: string;
  /** 该示例的说明 */
  note: string;
}

export interface PageWidgetDef {
  /** 占位标签（不含尖括号），如 rn-posts */
  tag: string;
  /** 组件名，用于文档展示 */
  name: string;
  /** 一句话说明 */
  description: string;
  /** 文档示例；缺省时用 <标签 /> 加 description 生成一行 */
  examples?: PageWidgetExample[];
  /** 渲染函数，返回 HTML 字符串，抛错时该组件位置留空不影响整页 */
  render: (attrs: AttrMap) => Promise<string> | string;
}

const registry = new Map<string, PageWidgetDef>();

export function registerPageWidget(def: PageWidgetDef) {
  const tag = def.tag.toLowerCase();
  registry.set(tag, { ...def, tag });
}

export function listPageWidgets(): PageWidgetDef[] {
  return [...registry.values()];
}

/** 文档用的纯数据快照（不含渲染函数，可直接 JSON 序列化给客户端） */
export function listPageWidgetDocs() {
  return [...registry.values()].map((w) => ({
    tag: w.tag,
    name: w.name,
    description: w.description,
    examples: w.examples?.length ? w.examples : [{ usage: `<${w.tag} />`, note: w.description }],
  }));
}

const WIDGET_CSS = `<style data-rn-widgets>
.rnw-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;margin:0;padding:0}
.rnw-card{display:block;border:1px solid #e5eaf3;border-radius:14px;background:#fff;padding:16px;text-decoration:none;transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease}
.rnw-card:hover{transform:translateY(-3px);border-color:#bfdbfe;box-shadow:0 14px 30px -18px rgba(30,64,175,.35)}
.rnw-title{font-size:15px;font-weight:600;color:#0f172a;margin:0 0 6px;line-height:1.45}
.rnw-desc{margin:0 0 10px;font-size:12.5px;line-height:1.6;color:#64748b;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.rnw-meta{display:flex;align-items:center;gap:12px;font-size:12px;color:#94a3b8}
.rnw-tag{font-size:11px;color:#2563eb;background:#eff6ff;border-radius:6px;padding:2px 8px}
.rnw-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.rnw-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid #e5eaf3;border-radius:999px;padding:6px 14px;font-size:13px;color:#475569;background:#fff;text-decoration:none;transition:all .22s cubic-bezier(.22,1,.36,1)}
.rnw-chip:hover{border-color:#bfdbfe;color:#2563eb;transform:translateY(-1px)}
.rnw-count{font-size:11px;color:#94a3b8}
.rnw-cover{display:block;width:100%;height:120px;object-fit:cover;border-radius:10px;margin-bottom:10px;background:linear-gradient(135deg,#e0edff,#f4f8ff)}
.rnw-search{display:flex;align-items:center;gap:8px;border:1px solid #e5eaf3;border-radius:12px;background:#fff;padding:6px 6px 6px 14px;max-width:520px}
.rnw-search input{flex:1;min-width:0;border:0;outline:none;background:transparent;font-size:14px;color:#0f172a}
.rnw-search button{border:0;border-radius:8px;background:#3b82f6;color:#fff;font-size:13px;padding:8px 16px;cursor:pointer;transition:transform .2s ease}
.rnw-search button:active{transform:scale(.95)}
.rnw-share{display:flex;gap:8px;flex-wrap:wrap}
.rnw-share button{display:inline-flex;align-items:center;gap:6px;border:1px solid #e5eaf3;border-radius:10px;background:#fff;color:#475569;font-size:13px;padding:8px 14px;cursor:pointer;transition:all .2s ease}
.rnw-share button:hover{border-color:#bfdbfe;color:#2563eb;transform:translateY(-1px)}
.rnw-moment{border:1px solid #e5eaf3;border-radius:14px;background:#fff;padding:14px 16px;font-size:13.5px;line-height:1.7;color:#334155}
.rnw-moment .rnw-meta{margin-top:8px}
.rnw-form{border:1px solid #e5eaf3;border-radius:14px;background:#fff;padding:18px}
.rnw-form-grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));margin-top:12px}
.rnw-input{width:100%;box-sizing:border-box;border:1px solid #e5eaf3;border-radius:10px;background:#fff;padding:9px 12px;font-size:13.5px;color:#0f172a;outline:none;font-family:inherit;transition:border-color .2s ease,box-shadow .2s ease}
.rnw-input:focus{border-color:#93c5fd;box-shadow:0 0 0 3px rgba(59,130,246,.15)}
.rnw-form-wide{grid-column:1/-1}
.rnw-captcha{display:flex;align-items:center;gap:8px}
.rnw-captcha-img{width:104px;height:38px;flex:0 0 104px;display:flex;align-items:center;justify-content:center;overflow:hidden;border:1px solid #e5eaf3;border-radius:10px;background:#f8fafc;cursor:pointer;font-size:11px;color:#94a3b8}
.rnw-captcha-img svg{width:100%;height:100%;display:block}
.rnw-captcha-img img{width:100%;height:100%;object-fit:cover;display:block}
.rnw-form-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:12px}
.rnw-btn{border:0;border-radius:10px;background:#3b82f6;color:#fff;font-size:13px;padding:9px 18px;cursor:pointer;transition:transform .2s ease,opacity .2s ease}
.rnw-btn:active{transform:scale(.96)}
.rnw-btn[disabled]{opacity:.6;cursor:not-allowed}
.rnw-email{grid-column:1/-1}
.rnw-email-row{display:flex;align-items:center;gap:8px}
.rnw-email-row .rnw-input{flex:1;min-width:0}
.rnw-btn-ghost{flex:0 0 auto;background:#fff;color:#2563eb;border:1px solid #e5eaf3;white-space:nowrap}
.rnw-btn-ghost:hover{border-color:#bfdbfe}
.rnw-msg{font-size:12px;color:#94a3b8}
.rnw-msg.ok{color:#2563eb}
.rnw-msg.err{color:#ef4444}
@media (prefers-reduced-motion:reduce){.rnw-card,.rnw-chip,.rnw-share button,.rnw-btn{transition:none}}
</style>`;

async function replaceTag(content: string, tag: string, fn: (attrs: AttrMap) => Promise<string>): Promise<string> {
  const re = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
  const matches = [...content.matchAll(re)];
  if (matches.length === 0) return content;
  const parts: string[] = [];
  let last = 0;
  for (const m of matches) {
    const index = m.index ?? 0;
    parts.push(content.slice(last, index));
    try {
      parts.push(await fn(parseAttrs(m[1] ?? '')));
    } catch (err) {
      console.error(`[widgets] ${tag} 渲染失败:`, err);
      parts.push('');
    }
    last = index + m[0].length;
  }
  parts.push(content.slice(last));
  return parts.join('');
}

async function renderPosts(attrs: AttrMap): Promise<string> {
  const limit = num(attrs.limit, 6);
  const order = attrs.order === 'hot' || attrs.order === 'views' ? 'views' : 'latest';
  const category = attrs.category?.trim();
  const list = await db.post.findMany({
    where: {
      status: 'PUBLISHED',
      ...(category ? { category: { slug: category } } : {}),
    },
    orderBy: order === 'views' ? { views: 'desc' } : { publishedAt: 'desc' },
    take: limit,
    include: { category: { select: { name: true } } },
  });
  if (list.length === 0) return '<p class="rnw-meta">暂无文章</p>';
  return `<div class="rnw-grid">${list
    .map(
      (p) =>
        `<a class="rnw-card" href="/blog/${encodeURIComponent(p.slug)}" target="_top">` +
        `<h3 class="rnw-title">${esc(p.title)}</h3>` +
        (p.summary ? `<p class="rnw-desc">${esc(p.summary)}</p>` : '') +
        `<div class="rnw-meta"><span>${fmtDate(p.publishedAt ?? p.createdAt)}</span><span>${p.views} 阅读</span>` +
        (p.category ? `<span class="rnw-tag">${esc(p.category.name)}</span>` : '') +
        `</div></a>`
    )
    .join('')}</div>`;
}

async function renderTags(attrs: AttrMap): Promise<string> {
  const limit = num(attrs.limit, 20, 60);
  const list = await db.tag.findMany({
    take: limit,
    orderBy: { posts: { _count: 'desc' } },
    include: { _count: { select: { posts: true } } },
  });
  if (list.length === 0) return '<p class="rnw-meta">暂无标签</p>';
  return `<ul class="rnw-chips">${list
    .map(
      (t) =>
        `<li><a class="rnw-chip" href="/tags" target="_top">${esc(t.name)}<span class="rnw-count">${t._count.posts}</span></a></li>`
    )
    .join('')}</ul>`;
}

async function renderCategories(attrs: AttrMap): Promise<string> {
  const limit = num(attrs.limit, 12, 40);
  const list = await db.category.findMany({
    take: limit,
    orderBy: { posts: { _count: 'desc' } },
    include: { _count: { select: { posts: true } } },
  });
  if (list.length === 0) return '<p class="rnw-meta">暂无分类</p>';
  return `<ul class="rnw-chips">${list
    .map(
      (c) =>
        `<li><a class="rnw-chip" href="/categories" target="_top">${esc(c.name)}<span class="rnw-count">${c._count.posts}</span></a></li>`
    )
    .join('')}</ul>`;
}

async function renderLinks(attrs: AttrMap): Promise<string> {
  const limit = num(attrs.limit, 12, 40);
  const list = await db.link.findMany({ take: limit, orderBy: { createdAt: 'desc' } });
  if (list.length === 0) return '<p class="rnw-meta">暂无友链</p>';
  return `<div class="rnw-grid">${list
    .map(
      (l) =>
        `<a class="rnw-card" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">` +
        `<h3 class="rnw-title">${esc(l.name)}</h3>` +
        (l.description ? `<p class="rnw-desc">${esc(l.description)}</p>` : '') +
        `<div class="rnw-meta"><span>${esc(l.url.replace(/^https?:\/\//, ''))}</span></div></a>`
    )
    .join('')}</div>`;
}

/** 友链申请表单：设置里关闭申请时整块不渲染 */
async function renderLinkApply(): Promise<string> {
  const site = await getSiteSetting();
  if (!site.linkApplicationEnabled || !site.linkSelfSubmissionEnabled) return '';

  const mode = (value: string) =>
    value === 'required' ? 'required' : value === 'hidden' ? 'hidden' : 'optional';
  const logoMode = mode(site.linkApplyLogoField);
  const emailMode = mode(site.linkApplyEmailField);
  const descriptionMode = mode(site.linkApplyDescriptionField);
  const feedMode = mode(site.linkApplyFeedField);
  const mark = (value: string) => (value === 'required' ? ' *' : '');
  const need = (value: string) => (value === 'required' ? ' required' : '');
  // 联系方式验证方式：none 不验证 | email 邮箱验证码 | sms 短信验证码
  const contactVerify =
    site.linkApplyContactVerify === 'sms'
      ? 'sms'
      : site.linkApplyContactVerify === 'email'
        ? 'email'
        : 'none';
  // 短信验证时手机号强制必填
  const phoneMode = contactVerify === 'sms' ? 'required' : mode(site.linkApplyPhoneField);

  const logoField =
    logoMode === 'hidden'
      ? ''
      : `<input class="rnw-input" data-field="logo" placeholder="站点图标 URL${mark(logoMode)}"${need(logoMode)} />`;
  const emailField =
    emailMode === 'hidden' && contactVerify !== 'email'
      ? ''
      : contactVerify === 'email'
        ? `<div class="rnw-email">` +
          `<div class="rnw-email-row">` +
          `<input class="rnw-input" data-field="email" type="email" placeholder="联系邮箱 用于接收验证码 *" required />` +
          `<button class="rnw-btn rnw-btn-ghost" type="button" data-send="email">获取验证码</button>` +
          `</div>` +
          `<input class="rnw-input" data-field="emailCode" placeholder="邮箱验证码 *" maxlength="10" autocomplete="off" style="display:none;margin-top:8px" />` +
          `</div>`
        : `<input class="rnw-input" data-field="email" type="email" placeholder="联系邮箱${mark(emailMode)}"${need(emailMode)} />`;
  const phoneField =
    phoneMode === 'hidden' && contactVerify !== 'sms'
      ? ''
      : contactVerify === 'sms'
        ? `<div class="rnw-email">` +
          `<div class="rnw-email-row">` +
          `<input class="rnw-input" data-field="phone" type="tel" placeholder="手机号 用于接收验证码 *" required />` +
          `<button class="rnw-btn rnw-btn-ghost" type="button" data-send="sms">获取验证码</button>` +
          `</div>` +
          `<input class="rnw-input" data-field="smsCode" placeholder="短信验证码 *" maxlength="10" autocomplete="off" inputmode="numeric" style="display:none;margin-top:8px" />` +
          `</div>`
        : `<input class="rnw-input" data-field="phone" type="tel" placeholder="手机号${mark(phoneMode)}"${need(phoneMode)} />`;
  const feedField =
    feedMode === 'hidden'
      ? ''
      : `<input class="rnw-input" data-field="feed" placeholder="订阅地址 如 example.com/feed${mark(feedMode)}"${need(feedMode)} />`;
  const descriptionField =
    descriptionMode === 'hidden'
      ? ''
      : `<textarea class="rnw-input rnw-form-wide" data-field="description" rows="2" maxlength="500" placeholder="一句话介绍你的站点${mark(descriptionMode)}"${need(descriptionMode)}></textarea>`;

  return (
    `<div class="rnw-form">` +
    `<div class="rnw-title">申请友链</div>` +
    `<p class="rnw-msg" style="margin:4px 0 0">先添加本站为友链 再在这里提交 审核通过后展示</p>` +
    `<form data-form novalidate>` +
    `<div class="rnw-form-grid">` +
    `<input class="rnw-input" data-field="name" placeholder="站点名称 *" maxlength="100" required />` +
    `<input class="rnw-input" data-field="url" placeholder="站点地址 如 example.com *" required />` +
    logoField +
    emailField +
    phoneField +
    feedField +
    `<div class="rnw-captcha">` +
    `<input class="rnw-input" data-field="captcha" placeholder="验证码" maxlength="20" autocomplete="off" />` +
    `<div class="rnw-captcha-img" data-cap title="换一张">加载中</div>` +
    `</div>` +
    descriptionField +
    `</div>` +
    `<div class="rnw-form-actions">` +
    `<span class="rnw-msg" data-msg>同一站点只需申请一次</span>` +
    `<button class="rnw-btn" type="submit" data-submit>提交申请</button>` +
    `</div>` +
    `</form>` +
    `<script>(function(){var root=document.currentScript.parentElement;` +
    `var form=root.querySelector('[data-form]'),cap=root.querySelector('[data-cap]'),msg=root.querySelector('[data-msg]'),btn=root.querySelector('[data-submit]');` +
    `function field(k){var el=root.querySelector('[data-field="'+k+'"]');return el?el.value.trim():''}` +
    `function loadCap(){cap.textContent='加载中';fetch('/api/captcha?scene=link-apply',{cache:'no-store'}).then(function(r){return r.json()}).then(function(d){if(!d||d.enabled===false){cap.parentElement&&(cap.parentElement.style.display='none');return}if(d.type==='TURNSTILE'){cap.textContent='人机验证加载中';var s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.onload=function(){if(window.turnstile)window.turnstile.render(cap,{sitekey:d.siteKey,callback:function(t){root.setAttribute('data-turnstile',t)}})};document.head.appendChild(s);return}if(d.svg){cap.innerHTML='<img src="'+d.svg+'" alt="验证码" style="width:100%;height:100%;object-fit:cover" />'}else{cap.textContent='点击重试'}}).catch(function(){cap.textContent='点击重试'})}` +
    `cap.addEventListener('click',loadCap);loadCap();` +
    `var send=root.querySelector('[data-send]');` +
    `if(send){var kind=send.getAttribute('data-send');send.addEventListener('click',function(){if(send.disabled)return;` +
    `var isSms=kind==='sms',value=field(isSms?'phone':'email');` +
    `if(!value){msg.className='rnw-msg err';msg.textContent=isSms?'请先填写手机号':'请先填写联系邮箱';return}` +
    `send.disabled=true;msg.className='rnw-msg';msg.textContent='发送中…';` +
    `fetch(isSms?'/api/links/applications/sms-code':'/api/links/applications/email-code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(isSms?{phone:value}:{email:value})})` +
    `.then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d}})}).then(function(res){if(!res.ok)throw new Error(res.data&&res.data.error?res.data.error:'验证码发送失败');` +
    `var code=root.querySelector('[data-field="'+(isSms?'smsCode':'emailCode')+'"]');if(code)code.style.display='block';` +
    `msg.className='rnw-msg ok';msg.textContent=isSms?'验证码已发送 请查收短信':'验证码已发送 请查收邮箱';` +
    `var left=60;send.textContent=left+'s';var timer=setInterval(function(){left--;if(left<=0){clearInterval(timer);send.disabled=false;send.textContent='获取验证码'}else{send.textContent=left+'s'}},1000)` +
    `}).catch(function(err){msg.className='rnw-msg err';msg.textContent=err.message;send.disabled=false})})}` +
    `form.addEventListener('submit',function(e){e.preventDefault();if(btn.disabled)return;` +
    `var feed=field('feed');` +
    `var body={name:field('name'),url:field('url'),logo:field('logo')||null,email:field('email')||null,phone:field('phone')||null,description:field('description')||null,feedUrls:feed?[feed]:undefined,captcha:field('captcha')||undefined,turnstileToken:root.getAttribute('data-turnstile')||undefined,emailCode:field('emailCode')||undefined,smsCode:field('smsCode')||undefined};` +
    `btn.disabled=true;msg.className='rnw-msg';msg.textContent='提交中…';` +
    `fetch('/api/links/applications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})` +
    `.then(function(r){return r.json().then(function(d){return {ok:r.ok,data:d}})})` +
    `.then(function(res){if(!res.ok)throw new Error(res.data&&res.data.error?res.data.error:'提交失败');` +
    `root.innerHTML='<div class="rnw-msg ok">申请已提交 审核通过后会出现在友链里</div>'})` +
    `.catch(function(err){msg.className='rnw-msg err';msg.textContent=err.message;btn.disabled=false;loadCap()})});` +
    `})();<\/script>` +
    `</div>`
  );
}

async function renderMoments(attrs: AttrMap): Promise<string> {  const limit = num(attrs.limit, 5, 20);
  const list = await db.moment.findMany({
    where: { status: 'PUBLISHED' },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });
  if (list.length === 0) return '<p class="rnw-meta">暂无说说</p>';
  return `<div style="display:grid;gap:12px">${list
    .map(
      (m) =>
        `<div class="rnw-moment">${esc(m.content.slice(0, 160))}<div class="rnw-meta"><span>${fmtDate(m.createdAt)}</span></div></div>`
    )
    .join('')}</div>`;
}

async function renderGallery(attrs: AttrMap): Promise<string> {
  const limit = num(attrs.limit, 6, 24);
  const list = await db.gallery.findMany({
    where: { status: 'PUBLISHED' },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: { photos: { take: 1, orderBy: { createdAt: 'asc' } }, _count: { select: { photos: true } } },
  });
  if (list.length === 0) return '<p class="rnw-meta">暂无相册</p>';
  return `<div class="rnw-grid">${list
    .map((g) => {
      const cover = g.coverImage || g.photos[0]?.url || '';
      return (
        `<a class="rnw-card" href="/gallery" target="_top">` +
        (cover ? `<img class="rnw-cover" src="${esc(cover)}" alt="${esc(g.title)}" loading="lazy" />` : '') +
        `<h3 class="rnw-title">${esc(g.title)}</h3>` +
        `<div class="rnw-meta"><span>${g._count.photos} 张照片</span></div></a>`
      );
    })
    .join('')}</div>`;
}

function renderSearch(): string {
  return (
    `<form class="rnw-search" action="/search" method="get" target="_top">` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>` +
    `<input type="search" name="q" placeholder="搜索文章 标签 分类" autocomplete="off" />` +
    `<button type="submit">搜索</button></form>`
  );
}

function renderShare(): string {
  return (
    `<div class="rnw-share">` +
    `<button type="button" data-copy>` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>` +
    `复制链接</button>` +
    `<button type="button" data-share>` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>` +
    `分享</button></div>` +
    `<script>(function(){var wrap=document.currentScript.previousElementSibling;` +
    `function tip(b){var t=b.textContent;b.textContent='已复制';setTimeout(function(){b.textContent=t},1200)}` +
    `wrap.querySelector('[data-copy]').addEventListener('click',function(){` +
    `navigator.clipboard.writeText(location.href).then(()=>tip(this)).catch(()=>{prompt('复制此链接',location.href)})});` +
    `wrap.querySelector('[data-share]').addEventListener('click',function(){` +
    `if(navigator.share){navigator.share({title:document.title,url:location.href}).catch(()=>{})}else{prompt('分享此链接',location.href)}})` +
    `})();<\/script>`
  );
}

function renderBacktop(): string {
  return (
    `<script>(function(){try{var doc=window.parent.document;` +
    `var btn=doc.createElement('button');btn.setAttribute('aria-label','回到顶部');` +
    `btn.style.cssText='position:fixed;right:20px;bottom:24px;z-index:60;width:42px;height:42px;border-radius:50%;border:1px solid #e5eaf3;background:#fff;color:#2563eb;box-shadow:0 10px 24px -12px rgba(15,23,42,.35);cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:0;pointer-events:none;transform:translateY(8px);transition:opacity .25s ease,transform .25s ease';` +
    `btn.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';` +
    `doc.body.appendChild(btn);` +
    `function sync(){var on=window.parent.scrollY>320;btn.style.opacity=on?'1':'0';btn.style.pointerEvents=on?'auto':'none';btn.style.transform=on?'none':'translateY(8px)'}` +
    `window.parent.addEventListener('scroll',sync,{passive:true});sync();` +
    `btn.addEventListener('click',function(){window.parent.scrollTo({top:0,behavior:'smooth'})})}catch(e){}})();<\/script>`
  );
}

// ── 内置组件注册 ────────────────────────────────────────────────
registerPageWidget({
  tag: 'rn-posts',
  name: '文章卡片',
  description: '最新或热门文章卡片',
  examples: [
    { usage: '<rn-posts limit="6" order="latest" />', note: '文章卡片 order 可选 hot 按阅读量' },
    { usage: '<rn-posts limit="4" category="news" />', note: '指定分类的最新文章' },
  ],
  render: renderPosts,
});
registerPageWidget({
  tag: 'rn-tags',
  name: '标签云',
  description: '按热度排序的标签 带文章数',
  examples: [{ usage: '<rn-tags limit="20" />', note: '标签云 带文章数' }],
  render: renderTags,
});
registerPageWidget({
  tag: 'rn-categories',
  name: '分类列表',
  description: '按文章数排序的分类 带数量',
  examples: [{ usage: '<rn-categories limit="12" />', note: '分类列表 带文章数' }],
  render: renderCategories,
});
registerPageWidget({
  tag: 'rn-links',
  name: '友链卡片',
  description: '友情链接卡片 新窗口打开',
  examples: [{ usage: '<rn-links limit="8" />', note: '友链卡片' }],
  render: renderLinks,
});
registerPageWidget({
  tag: 'rn-link-apply',
  name: '友链申请表单',
  description: '友链申请表 设置里开启申请后生效',
  examples: [{ usage: '<rn-link-apply />', note: '友链申请表 需在友链设置里开启申请' }],
  render: () => renderLinkApply(),
});
registerPageWidget({
  tag: 'rn-moments',
  name: '说说动态',
  description: '最新说说 截取摘要',
  examples: [{ usage: '<rn-moments limit="5" />', note: '说说动态' }],
  render: renderMoments,
});
registerPageWidget({
  tag: 'rn-gallery',
  name: '相册封面',
  description: '最新相册 封面与照片数',
  examples: [{ usage: '<rn-gallery limit="6" />', note: '相册封面' }],
  render: renderGallery,
});
registerPageWidget({
  tag: 'rn-search',
  name: '搜索框',
  description: '站内搜索 提交到 /search?q=',
  examples: [{ usage: '<rn-search />', note: '站内搜索框' }],
  render: () => renderSearch(),
});
registerPageWidget({
  tag: 'rn-share',
  name: '分享按钮',
  description: '复制当前链接 系统分享',
  examples: [{ usage: '<rn-share />', note: '复制链接与分享按钮' }],
  render: () => renderShare(),
});
registerPageWidget({
  tag: 'rn-backtop',
  name: '回到顶部',
  description: '悬浮按钮 滚动后出现',
  examples: [{ usage: '<rn-backtop />', note: '悬浮回到顶部按钮' }],
  render: () => renderBacktop(),
});

/**
 * 渲染 HTML 页面中的 <rn-*> 站级组件占位符
 * 仅渲染已注册的标签，未注册的标签原样保留
 */
export async function renderPageWidgets(html: string): Promise<string> {
  const tags = new Set(
    [...html.matchAll(/<rn-[a-z0-9-]+/gi)].map((m) => m[0].slice(1).toLowerCase())
  );
  if (tags.size === 0) return html;

  // 闭合标签统一去掉，组件按自闭合标签处理
  let out = html.replace(/<\/rn-[a-z0-9-]+>/gi, '');
  let rendered = false;
  for (const tag of tags) {
    const def = registry.get(tag);
    if (!def) continue;
    out = await replaceTag(out, tag, async (attrs) => def.render(attrs));
    rendered = true;
  }
  return rendered ? out + WIDGET_CSS : out;
}
