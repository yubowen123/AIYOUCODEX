/**
 * The kinds of model provider the agent can be pointed at, and how much a model can be told to
 * think: one table, read by the page (what to offer) and by the agent service (what to send).
 * Nothing here may need Node or the DOM.
 */

/** The two request formats the harness speaks to a model: OpenAI's chat completions, and Anthropic's messages. */
export type Protocol = 'openai' | 'anthropic';

/**
 * How much thinking is asked of a model before each answer. `default` says nothing and leaves it
 * to the model; the rest are sent the way the provider takes them.
 */
export type Thinking = 'default' | 'off' | 'low' | 'medium' | 'high';

export const THINKING_LABELS: Record<Thinking, string> = { default: '默认', off: '不思考', low: '低', medium: '中', high: '高' };

/**
 * The ways a provider lets thinking be set, each with what can be asked of it: `none` nothing;
 * `switch` only off (`thinking.type`); `graded` off, or on at a level (`thinking.type` with
 * `reasoning_effort`); `effort` a level, never off (`reasoning_effort`).
 */
export const THINKING_STYLES = {
  none: ['default'],
  switch: ['default', 'off'],
  graded: ['default', 'off', 'low', 'medium', 'high'],
  effort: ['default', 'low', 'medium', 'high'],
} as const satisfies Record<string, readonly Thinking[]>;

export type ThinkingStyle = keyof typeof THINKING_STYLES;

export interface ProviderKind {
  id: string;
  /** Shown where a kind is chosen. */
  label: string;
  /** What a provider of this kind is called until someone names it; empty where the address says it better. */
  name: string;
  protocol: Protocol;
  /** Its usual address; empty where there is none to suggest. */
  baseUrl: string;
  /** How thinking is set for its models whose names do not say (see `thinkingStyle`). */
  thinking?: ThinkingStyle;
}

export const PROVIDER_KINDS = [
  { id: 'openai', label: 'OpenAI（GPT）', name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1' },
  { id: 'anthropic', label: 'Anthropic（Claude）', name: 'Anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  { id: 'doubao', label: '火山方舟（豆包）', name: '火山方舟', protocol: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', thinking: 'graded' },
  { id: 'openai-compatible', label: '其他（OpenAI 兼容接口）', name: '', protocol: 'openai', baseUrl: '' },
  { id: 'anthropic-compatible', label: '其他（Anthropic 兼容接口）', name: '', protocol: 'anthropic', baseUrl: '' },
] as const satisfies readonly ProviderKind[];

export type ProviderKindId = (typeof PROVIDER_KINDS)[number]['id'];

export const providerKind = (id: string): ProviderKind | undefined => PROVIDER_KINDS.find((kind) => kind.id === id);

export interface ModelFamily {
  /** Told by the model's name, wherever it is served. */
  name: RegExp;
  thinking: ThinkingStyle;
  /** Its models usually take pictures. */
  sees: boolean;
  /** OpenAI's own: it takes OpenAI's newer parameter names, also behind somebody else's gateway. */
  openai?: true;
  /** It does not think unless asked to, so an answer is only what is read: a small cap on it is enough, and is what its smaller models allow. */
  quiet?: true;
}

/** Model families, first match first. */
const FAMILIES: readonly ModelFamily[] = [
  { name: /doubao/i, thinking: 'graded', sees: true },
  { name: /(^|[/:])(gpt-5|o[134](-|$))/i, thinking: 'effort', sees: true, openai: true },
  { name: /(^|[/:])gpt-/i, thinking: 'none', sees: true, openai: true, quiet: true },
  { name: /claude/i, thinking: 'none', sees: true, quiet: true },
  { name: /gemini/i, thinking: 'none', sees: true },
];

/** The family a model's name puts it in, when it is one of those known. */
export const modelFamily = (model: string): ModelFamily | undefined => FAMILIES.find((family) => family.name.test(model));

/**
 * How thinking is set for one model of a provider. Over Anthropic's format nothing is sent: what
 * that takes differs from one model to the next, and the model's own default always works.
 */
export function thinkingStyle(kind: ProviderKind, model: string): ThinkingStyle {
  if (kind.protocol === 'anthropic') return 'none';
  return modelFamily(model)?.thinking ?? kind.thinking ?? 'none';
}

/** What can be asked of one model of a provider, `default` first. */
export function thinkingLevels(kind: ProviderKind, model: string): readonly Thinking[] {
  return THINKING_STYLES[thinkingStyle(kind, model)];
}

/** Whether a model of this name usually takes pictures: a first guess, which trying the model settles. */
export function likelySees(model: string): boolean {
  return modelFamily(model)?.sees ?? false;
}

/**
 * The most a model may write in one answer when nobody says: every request names a cap, and a
 * provider refuses one above the model's own. Thinking is written under the same cap by most
 * providers, so a model that may think gets room for it; one that will not gets a cap small enough
 * for any model to allow, and still several times the longest answer a run gives.
 */
export const OUTPUT_CAPS = { thinking: 32768, quiet: 8192, least: 256, most: 400_000 };

export function defaultOutputCap(kind: ProviderKind, model: string, thinking: Thinking): number {
  return kind.protocol === 'anthropic' || modelFamily(model)?.quiet || thinking === 'off' ? OUTPUT_CAPS.quiet : OUTPUT_CAPS.thinking;
}
