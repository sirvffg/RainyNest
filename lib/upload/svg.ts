// lib/upload/svg.ts — SVG 上传内容清洗（白名单 + 标记解析，而非简单删除危险片段）
// 思路：把 SVG 拆成「开始标签 / 结束标签 / 文本」序列，只放行白名单标签与属性，
// 未在白名单里的一律丢弃（含其子树），属性值再校验协议与外部引用。
// 这样编码混淆、大小写变形、事件属性等都无法绕过，而旧的正则「删黑名单」方案容易被绕开。
const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textpath',
  'title',
  'desc',
  'clippath',
  'mask',
  'pattern',
  'marker',
  'lineargradient',
  'radialgradient',
  'stop',
  'filter',
  'feblend',
  'fecolormatrix',
  'fecomponenttransfer',
  'fecomposite',
  'feconvolvematrix',
  'fediffuselighting',
  'fedisplacementmap',
  'fedropshadow',
  'feflood',
  'fegaussianblur',
  'feimage',
  'femerge',
  'femergenode',
  'femorphology',
  'feoffset',
  'fespecularlighting',
  'fetile',
  'feturbulence',
  'image',
  'style',
]);

/** 明确禁止：脚本容器、外链文档、SMIL 动画（可用 set/animate 改 href 绕过） */
const DENIED_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'handler', 'animate', 'animatemotion', 'animatetransform', 'set']);

const ALLOWED_ATTRS = new Set([
  'd', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'opacity', 'transform', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'points', 'viewbox', 'preserveaspectratio', 'version', 'id', 'class',
  'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'spreadmethod',
  'patternunits', 'patterncontentunits', 'patterntransform', 'clippathunits', 'maskunits',
  'maskcontentunits', 'clip-path', 'clip-rule', 'mask', 'filter', 'filterunits', 'primitiveunits',
  'stddeviation', 'in', 'in2', 'result', 'type', 'values', 'dur', 'begin', 'repeatcount',
  'calcmode', 'keytimes', 'keysplines', 'attributename', 'pathlength', 'text-anchor',
  'dominant-baseline', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing',
  'word-spacing', 'textlength', 'lengthadjust', 'dx', 'dy', 'rotate', 'startoffset',
  'markerwidth', 'markerheight', 'markerunits', 'refx', 'refy', 'orient', 'display', 'visibility',
  'color', 'overflow', 'shape-rendering', 'image-rendering', 'vector-effect', 'paint-order',
  'role', 'aria-hidden', 'focusable', 'tabindex', 'xmlns', 'xmlns:xlink', 'style', 'href', 'xlink:href',
]);

export interface SvgSanitizeResult {
  ok: boolean;
  svg?: string;
  reason?: string;
}

// SVG 标签与属性名大小写敏感：白名单用小写比对，输出时必须还原成规范写法，
// 否则 clipPath / viewBox 这类名字在 XML 解析（<img src="*.svg">）下会失效。
const TAG_CASE: Record<string, string> = {
  clippath: 'clipPath',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  textpath: 'textPath',
  feblend: 'feBlend',
  fecolormatrix: 'feColorMatrix',
  fecomponenttransfer: 'feComponentTransfer',
  fecomposite: 'feComposite',
  feconvolvematrix: 'feConvolveMatrix',
  fediffuselighting: 'feDiffuseLighting',
  fedisplacementmap: 'feDisplacementMap',
  fedropshadow: 'feDropShadow',
  feflood: 'feFlood',
  fegaussianblur: 'feGaussianBlur',
  feimage: 'feImage',
  femerge: 'feMerge',
  femergenode: 'feMergeNode',
  femorphology: 'feMorphology',
  feoffset: 'feOffset',
  fespecularlighting: 'feSpecularLighting',
  fetile: 'feTile',
  feturbulence: 'feTurbulence',
};

const ATTR_CASE: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  patternunits: 'patternUnits',
  patterncontentunits: 'patternContentUnits',
  patterntransform: 'patternTransform',
  clippathunits: 'clipPathUnits',
  maskunits: 'maskUnits',
  maskcontentunits: 'maskContentUnits',
  filterunits: 'filterUnits',
  primitiveunits: 'primitiveUnits',
  stddeviation: 'stdDeviation',
  repeatcount: 'repeatCount',
  calcmode: 'calcMode',
  keytimes: 'keyTimes',
  keysplines: 'keySplines',
  attributename: 'attributeName',
  textlength: 'textLength',
  lengthadjust: 'lengthAdjust',
  startoffset: 'startOffset',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  markerunits: 'markerUnits',
  refx: 'refX',
  refy: 'refY',
};

const TAG_RE = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:_-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)\s*>/g;
const ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/g;

function escapeText(value: string): string {
  return value
    .replace(/&(?![a-zA-Z#][a-zA-Z0-9]{0,8};)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 属性值安全检查：禁止脚本协议与可执行的 CSS */
function isSafeAttrValue(name: string, value: string): boolean {
  const lower = value.toLowerCase().replace(/[\s\u0000-\u001f]/g, '');
  if (lower.includes('javascript:')) return false;
  if (lower.includes('data:text/html')) return false;
  if (lower.includes('vbscript:')) return false;
  if (lower.includes('expression(')) return false;
  if (name === 'style') {
    // style 里允许 url(#id) 引用，禁止外链与 javascript
    if (/url\(\s*['"]?(?!#)/i.test(value)) return false;
    if (lower.includes('@import')) return false;
  }
  if (name === 'href' || name === 'xlink:href') {
    // 只允许片段引用、站内路径、https 图片；其余（javascript/data/html）一律拒绝
    if (lower.startsWith('#')) return true;
    if (lower.startsWith('/uploads/')) return true;
    if (/^https?:\/\//i.test(value)) return true;
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(value)) return true;
    return false;
  }
  return true;
}

/** 清洗 <style> 文本：去掉 @import 与任何外部 url() */
function sanitizeStyleText(text: string): string {
  if (/[<>]/.test(text)) return '';
  return text
    .replace(/@import[^;]*;/gi, '')
    .replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '');
}

/**
 * 清洗 SVG：返回可安全落盘的内容；无法安全化时 ok=false。
 * 输出只包含白名单标签与属性，注释、DOCTYPE、处理指令全部丢弃。
 */
export function sanitizeSvg(input: string): SvgSanitizeResult {
  const source = input.replace(/^\uFEFF/, '');
  // 明显带脚本的输入直接拒绝，避免依赖后续清洗的边界情况
  if (/<script/i.test(source) && !/[<]\s*script[^>]*>[\s\S]*<\/\s*script/i.test(source)) {
    return { ok: false, reason: 'SVG 含有可执行脚本，已拒绝上传' };
  }

  let output = '';
  let skipDepth = 0;
  let rootSeen = false;
  let insideStyle = false;
  let styleBuffer = '';
  let lastIndex = 0;

  const pushText = (text: string) => {
    if (!text) return;
    if (skipDepth > 0) return;
    if (insideStyle) {
      styleBuffer += text;
      return;
    }
    output += escapeText(text);
  };

  for (const match of source.matchAll(TAG_RE)) {
    const [full, closing, rawName, rawAttrs, selfClosing] = match;
    const start = match.index ?? 0;
    pushText(source.slice(lastIndex, start));
    lastIndex = start + full.length;

    const name = rawName.toLowerCase();
    const isClosing = closing === '/';

    // 跳过被禁止标签的整个子树
    if (skipDepth > 0) {
      if (!isClosing && !selfClosing) skipDepth += 1;
      else if (isClosing) skipDepth -= 1;
      if (skipDepth <= 0) skipDepth = 0;
      continue;
    }

    if (DENIED_TAGS.has(name) || !ALLOWED_TAGS.has(name)) {
      // 未在白名单：整段丢弃（含子内容），保证 script 内容不会变成文本泄漏
      if (!isClosing && !selfClosing) skipDepth = 1;
      continue;
    }

    if (name === 'svg') rootSeen = true;

    if (name === 'style') {
      if (isClosing) {
        if (insideStyle) {
          output += sanitizeStyleText(styleBuffer) + '</style>';
          styleBuffer = '';
          insideStyle = false;
        }
      } else {
        insideStyle = true;
        styleBuffer = '';
        output += '<style>';
        if (selfClosing) {
          insideStyle = false;
          output += '</style>';
        }
      }
      continue;
    }

    const attrs: string[] = [];
    if (!isClosing) {
      for (const attr of rawAttrs.matchAll(ATTR_RE)) {
        const attrName = attr[1].toLowerCase();
        const value = attr[3] ?? attr[4] ?? '';
        if (!ALLOWED_ATTRS.has(attrName)) continue;
        if (!isSafeAttrValue(attrName, value)) continue;
        attrs.push(`${ATTR_CASE[attrName] ?? attrName}="${escapeAttr(value)}"`);
      }
    }

    const outName = TAG_CASE[name] ?? name;
    if (isClosing) {
      output += `</${outName}>`;
      continue;
    }
    const attrText = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
    output += selfClosing ? `<${outName}${attrText}/>` : `<${outName}${attrText}>`;
  }
  pushText(source.slice(lastIndex));

  if (insideStyle) {
    output += sanitizeStyleText(styleBuffer) + '</style>';
    insideStyle = false;
  }
  if (skipDepth > 0) skipDepth = 0;

  if (!rootSeen) return { ok: false, reason: '文件内容不是有效的 SVG' };
  if (/<script/i.test(output) || /javascript:/i.test(output)) {
    return { ok: false, reason: 'SVG 含有可执行内容，已拒绝上传' };
  }
  return { ok: true, svg: output };
}
