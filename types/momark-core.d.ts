// types/momark-core.d.ts — @momark/core 类型声明
// 上游包的 exports.types 指向 TS 源码，直接参与主项目类型检查会产生大量
// 上游依赖（markdown-it 系列）的类型噪音，这里声明对外实际使用的 API 面。
declare module '@momark/core' {
  export interface TocItem {
    level: number;
    text: string;
    id: string;
  }

  export interface MomarkStats {
    cjk: number;
    words: number;
    chars: number;
    lines: number;
    minutes: number;
  }

  export interface RenderResult {
    html: string;
    toc: TocItem[];
    meta: Record<string, unknown>;
    frontmatter: string;
    stats: MomarkStats;
    title: string;
  }

  export interface MomarkCodeTheme {
    light?: string;
    dark?: string;
  }

  export interface MomarkMermaidTheme {
    light?: string;
    dark?: string;
  }

  export interface MomarkExtensions {
    mark?: boolean;
    sup?: boolean;
    sub?: boolean;
    emoji?: boolean;
    footnote?: boolean;
    taskLists?: boolean;
    attrs?: boolean;
    deflist?: boolean;
  }

  export interface MomarkOptions {
    allowHtml?: boolean;
    htmlWhiteList?: string[];
    breaks?: boolean;
    highlight?: boolean;
    sanitize?: boolean;
    externalLinks?: boolean;
    customRules?: string;
    math?: boolean;
    drawio?: boolean;
    drawioEditable?: boolean;
    drawioBaseUrl?: string;
    drawioEditorUrl?: string;
    abcjsUrl?: string;
    graphvizUrl?: string;
    echartsUrl?: string;
    jszipUrl?: string;
    docxPreviewUrl?: string;
    xlsxUrl?: string;
    pptxPreviewUrl?: string;
    codeTheme?: MomarkCodeTheme;
    mermaidTheme?: MomarkMermaidTheme;
    extensions?: MomarkExtensions;
  }

  export interface MomarkEnhanceOptions {
    drawioEditable?: boolean;
    drawioBaseUrl?: string;
    abcjsUrl?: string;
    graphvizUrl?: string;
    echartsUrl?: string;
    jszipUrl?: string;
    docxPreviewUrl?: string;
    xlsxUrl?: string;
    pptxPreviewUrl?: string;
  }

  export interface MomarkInstance {
    options: Record<string, unknown>;
    render: (source: string, override?: MomarkOptions) => Promise<RenderResult>;
  }

  export function createMomark(options?: MomarkOptions): Promise<MomarkInstance>;
  export function getMomark(options?: MomarkOptions): Promise<MomarkInstance>;
  export function render(source: string, options?: MomarkOptions): Promise<RenderResult>;
  export function enhance(root?: ParentNode, options?: MomarkEnhanceOptions): void;
}
