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
  provider('google', 'Google Gemini', 'https://generativelanguage.googleapis.com', ['google-genai'], ['chat', 'vision', 'image', 'tts'], ['GOOGLE_API_KEY', 'GEMINI_API_KEY']),
  provider('minimax', 'MiniMax', 'https://api.minimax.io', ['minimax-native', 'openai-compatible'], ['chat', 'image', 'video', 'tts', 'music'], ['MINIMAX_API_KEY']),
  provider('dashscope', '阿里云百炼', 'https://dashscope.aliyuncs.com', ['dashscope', 'openai-compatible'], ['chat', 'vision', 'image', 'video', 'tts', 'transcription'], ['DASHSCOPE_API_KEY']),
  provider('ark', '火山方舟', 'https://ark.cn-beijing.volces.com', ['volcengine-native', 'openai-compatible'], ['chat', 'vision', 'image', 'video'], ['ARK_API_KEY']),
  provider('custom', '自定义服务', '', MODEL_SERVICE_PROTOCOLS, MODEL_SERVICE_CATEGORIES.map(row => row.id)),
]);
const consumer = (id, name, capabilities, protocols, options = {}) => Object.freeze({id, name, capabilities, protocols, integration: 'runtime', ...options});
export const MODEL_SERVICE_CONSUMERS = Object.freeze([
  consumer('canvas', '创作画布', ['chat', 'vision', 'image', 'video', 'tts', 'music'], ['openai-compatible', 'anthropic', 'minimax-native', 'custom'], {
    capabilityProtocols:{chat:['openai-compatible','anthropic','custom'],vision:['openai-compatible','anthropic','custom'],image:['openai-compatible','anthropic','minimax-native','custom'],video:['openai-compatible','anthropic','minimax-native','custom'],tts:['openai-compatible','anthropic','minimax-native','custom'],music:['openai-compatible','anthropic','minimax-native','custom']},
    adapterConstraints:{chat:{custom:{requiresRequestMapping:true}},vision:{custom:{requiresRequestMapping:true}},image:{anthropic:{requiresRequestMapping:true},custom:{requiresRequestMapping:true}},video:{'openai-compatible':{requiresRequestMapping:true},anthropic:{requiresRequestMapping:true},custom:{requiresRequestMapping:true}},tts:{anthropic:{requiresRequestMapping:true},custom:{requiresRequestMapping:true}},music:{'openai-compatible':{requiresRequestMapping:true},anthropic:{requiresRequestMapping:true},custom:{requiresRequestMapping:true}}},
  }),
  consumer('arena', '模型竞技场', ['image', 'video'], ['openai-compatible', 'minimax-native', 'volcengine-native', 'dashscope', 'custom'], {capabilityProtocols:{image:['openai-compatible','volcengine-native','dashscope','custom'],video:['minimax-native','volcengine-native','dashscope','custom']}}),
  consumer('openchatcut', 'OpenChatCut', ['chat', 'image', 'video', 'tts', 'music', 'transcription'], ['openai-compatible', 'anthropic', 'minimax-native'], {
    capabilityProtocols:{chat:['openai-compatible','anthropic'],image:['openai-compatible','minimax-native'],video:['minimax-native'],tts:['openai-compatible','minimax-native'],music:['minimax-native'],transcription:['openai-compatible']},
    adapterConstraints:{chat:{'openai-compatible':{authTypes:['bearer']},anthropic:{authTypes:['bearer','api-key']}},image:{'openai-compatible':{modelIds:['gpt-image-2'],authTypes:['bearer']},'minimax-native':{modelIds:['image-01'],authTypes:['bearer']}},
      video:{'minimax-native':{authTypes:['bearer']}},tts:{'openai-compatible':{authTypes:['bearer']},'minimax-native':{authTypes:['bearer']}},music:{'minimax-native':{authTypes:['bearer']}},transcription:{'openai-compatible':{authTypes:['bearer']}}},
  }),
  consumer('deepseek', 'Codex DeepSeek 模型', ['chat'], ['openai-compatible'], {hosts:['codex'],integrationNote:'仅增强现有 DeepSeek Flash Responses 入口；原生 GPT 与订阅模型保持宿主路由。',adapterConstraints:{chat:{'openai-compatible':{modelIds:['deepseek-flash'],providerIds:['deepseek'],baseUrls:['https://api.deepseek.com'],authTypes:['bearer'],authHeaders:['authorization']}}}}),
  consumer('native-agent', '原生 Agent', ['chat', 'vision'], ['openai-compatible', 'anthropic'], {hosts:['dsh'],adapterConstraints: Object.fromEntries(['chat','vision'].map(cap=>[cap, {'openai-compatible': {authTypes:['bearer'],authHeaders:['authorization']}, anthropic: {authTypes:['api-key'],authHeaders:['x-api-key']}}]))}),
]);
