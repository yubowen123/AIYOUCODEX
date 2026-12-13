export const MODEL_SERVICE_CATEGORIES = Object.freeze([
  ['chat', '对话与文本', '语言与理解'], ['vision', '图像理解', '语言与理解'],
  ['image', '图片生成', '媒体创作'], ['video', '视频生成', '媒体创作'], ['tts', '语音合成', '媒体创作'],
  ['music', '音乐生成', '媒体创作'], ['transcription', '语音转写', '语言与理解'],
  ['stock', '素材检索', '连接与工具'], ['storage', '文件存储', '连接与工具'], ['network', '网络代理', '连接与工具'], ['tools', '工具服务', '连接与工具'],
].map(([id, label, group]) => Object.freeze({id, label, group})));
export const MODEL_SERVICE_PROTOCOLS = Object.freeze(['openai-compatible', 'anthropic', 'google-genai', 'minimax-native', 'volcengine-native', 'dashscope', 'custom', 'http-proxy', 's3-compatible', 'mcp-http']);
const provider = (id, name, defaultBaseUrl, protocols, capabilities, credentialHints = []) => Object.freeze({id, name, defaultBaseUrl, protocols, capabilities, credentialHints});
export const MODEL_SERVICE_PROVIDERS = Object.freeze([
  provider('openai', 'OpenAI', 'https://api.openai.com', ['openai-compatible'], ['chat', 'vision', 'image', 'tts', 'transcription'], ['OPENAI_API_KEY']),
  provider('anthropic', 'Anthropic', 'https://api.anthropic.com', ['anthropic'], ['chat', 'vision'], ['ANTHROPIC_API_KEY']),
  provider('deepseek', 'DeepSeek', 'https://api.deepseek.com', ['openai-compatible'], ['chat', 'vision'], ['DEEPSEEK_API_KEY']),
  provider('google', 'Google Gemini', 'https://generativelanguage.googleapis.com', ['google-genai'], ['chat', 'vision', 'image', 'tts'], ['GOOGLE_API_KEY']),
  provider('minimax', 'MiniMax', 'https://api.minimax.io', ['minimax-native', 'openai-compatible'], ['chat', 'image', 'video', 'tts', 'music'], ['MINIMAX_API_KEY']),
  provider('dashscope', '阿里云百炼', 'https://dashscope.aliyuncs.com', ['dashscope', 'openai-compatible'], ['chat', 'vision', 'image', 'video', 'tts', 'transcription'], ['DASHSCOPE_API_KEY']),
  provider('ark', '火山方舟', 'https://ark.cn-beijing.volces.com', ['volcengine-native', 'openai-compatible'], ['chat', 'vision', 'image', 'video'], ['ARK_API_KEY']),
  provider('custom', '自定义服务', '', MODEL_SERVICE_PROTOCOLS, MODEL_SERVICE_CATEGORIES.map(row => row.id)),
]);
const consumer = (id, name, capabilities, protocols, options = {}) => Object.freeze({id, name, capabilities, protocols, integration: 'runtime', ...options});
export const MODEL_SERVICE_CONSUMERS = Object.freeze([
  // These tools still own their local connections in the public build.
  ...[
    ['canvas', '创作画布', ['chat', 'vision', 'image', 'video', 'tts', 'music']],
    ['arena', '模型竞技场', ['image', 'video']],
    ['openchatcut', 'OpenChatCut', ['chat', 'image', 'video', 'tts', 'music', 'transcription']],
  ].map(([id, name, capabilities]) => consumer(id, name, capabilities, [], {
    integration: 'declared', integrationNote: '当前版本请在模块内配置，尚未使用全局连接。',
  })),
  consumer('deepseek', 'Codex DeepSeek 模型', ['chat'], ['openai-compatible'], {hosts:['codex'],integrationNote:'选用 DeepSeek 官方连接和 deepseek-flash 模型。未设置默认时沿用原配置，GPT 与订阅模型保持原生路由。',adapterConstraints:{chat:{'openai-compatible':{modelIds:['deepseek-flash'],providerIds:['deepseek'],baseUrls:['https://api.deepseek.com'],authTypes:['bearer'],authHeaders:['authorization']}}}}),
]);
