// lib/comment/lottie-emojis.ts — Lottie 动态表情清单（前后端共用）
// 素材：Google Noto Animated Emoji，CC BY 4.0，文件位于 public/lottie-emoji
export interface LottieEmoji {
  /** 短代码名，评论内容中以 :name: 存储 */
  name: string;
  /** 降级显示的 Unicode 字符 */
  char: string;
  label: string;
}

export const LOTTIE_EMOJIS: LottieEmoji[] = [
  { name: 'grin', char: '😀', label: '开心' },
  { name: 'joy', char: '😂', label: '笑哭' },
  { name: 'rofl', char: '🤣', label: '狂笑' },
  { name: 'heart_eyes', char: '😍', label: '花痴' },
  { name: 'thinking', char: '🤔', label: '思考' },
  { name: 'cry', char: '😢', label: '流泪' },
  { name: 'sob', char: '😭', label: '大哭' },
  { name: 'angry', char: '😡', label: '生气' },
  { name: 'scream', char: '😱', label: '惊恐' },
  { name: 'sunglasses', char: '😎', label: '酷' },
  { name: 'party', char: '🥳', label: '庆祝' },
  { name: 'thumbsup', char: '👍', label: '赞' },
  { name: 'clap', char: '👏', label: '鼓掌' },
  { name: 'pray', char: '🙏', label: '拜托' },
  { name: 'ok_hand', char: '👌', label: 'OK' },
  { name: 'heart', char: '❤️', label: '爱心' },
  { name: 'broken_heart', char: '💔', label: '心碎' },
  { name: 'fire', char: '🔥', label: '火' },
  { name: 'star', char: '⭐', label: '星星' },
  { name: 'sparkles', char: '✨', label: '闪光' },
  { name: 'tada', char: '🎉', label: '撒花' },
  { name: 'rocket', char: '🚀', label: '火箭' },
  { name: 'eyes', char: '👀', label: '围观' },
  { name: 'hundred', char: '💯', label: '满分' },
];

export const LOTTIE_EMOJI_MAP: Record<string, LottieEmoji> = Object.fromEntries(
  LOTTIE_EMOJIS.map((item) => [item.name, item])
);
