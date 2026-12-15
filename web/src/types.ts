export interface AiStylePreset {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

export interface VoicePreset {
  name: string;
  reference_id: string;
  model: string;
  speed: number;
  volume: number;
  temperature: number;
  top_p: number;
  latency: string;
  language: string;
  notes: string;
}

export interface AppConfig {
  api_key: string;
  api_base: string;
  tts_model: string;
  tts_transport: string;
  reference_id: string;
  reference_name: string;
  latency: string;
  speed: number;
  volume: number;
  temperature: number;
  top_p: number;
  chunk_length: number;
  normalize: boolean;
  language: string;
  repetition_penalty: number;
  condition_on_previous_chunks: boolean;
  quality_guard: boolean;

  asr_model: string;
  asr_language: string;
  asr_diarize: boolean;
  asr_tag_audio_events: boolean;
  asr_text_format: string;
  asr_keyterms: string[];
  stt_auto_send: boolean;
  stt_source_target: string;
  vad_threshold: number;
  vad_silence_ms: number;
  vad_min_speech_ms: number;

  node_name: string;
  node_description: string;
  sample_rate: number;
  channels: number;
  mic_gain: number;
  monitor_enabled: boolean;
  monitor_gain: number;
  monitor_target: string;

  wivrn_auto_default_mic: boolean;
  wivrn_route_monitor_to_headset: boolean;
  web_port: number;
  stage_visual?: string;
  theme?: string;
  overlay_position?: 'center' | 'bottom' | 'top' | string;
  overlay_auto_hide?: boolean;
  overlay_width?: number;
  overlay_opacity?: number;
  send_delay_ms?: number;

  presets: VoicePreset[];
  quick_phrases: string[];

  ai_api_base?: string;
  ai_api_key?: string;
  ai_model?: string;
  ai_temperature?: number;
  ai_include_history?: boolean;
  ai_active_style_id?: string;
  ai_styles?: AiStylePreset[];
  emotion_usage?: Record<string, number>;
}

export interface ConfigEnvelope {
  config: AppConfig;
  has_api_key: boolean;
  has_ai_key?: boolean;
  config_path: string;
  version: string;
}

export interface SpeechRecord {
  id?: number;
  timestamp: string;
  text: string;
  source: string;
  model: string;
  voice_name: string;
  elapsed_ms: number;
  has_audio?: boolean;
}

export interface FavoriteClip {
  id: string;
  text: string;
  voice_name: string;
  model: string;
  sample_rate: number;
  duration_ms: number;
  created_at: string;
}

export interface VoiceSample {
  title: string;
  text: string;
  task_id: string;
  audio: string;
}

export interface VoiceModelInfo {
  id: string;
  title: string;
  description: string;
  author: string;
  author_id?: string;
  licensed?: boolean;
  languages: string[];
  tags: string[];
  task_count: number;
  like_count: number;
  mark_count: number;
  visibility: string;
  cover_image: string;
  default_text: string;
  samples: VoiceSample[];
  has_preview: boolean;
}

export interface PwNodeInfo {
  id: number;
  name: string;
  description: string;
  media_class: string;
  is_vr_app: boolean;
}

export interface WiVRnStatus {
  wivrn_source: PwNodeInfo | null;
  wivrn_sink: PwNodeInfo | null;
  vmic_node: PwNodeInfo | null;
  default_source_id: number | null;
  capture_streams: PwNodeInfo[];
  all_sources: PwNodeInfo[];
  all_sinks: PwNodeInfo[];
}

export interface MixerInputDevice {
  id: number;
  name: string;
  description: string;
  media_class: string;
  category: 'mic' | 'monitor' | 'app';
  linked: boolean;
  linked_ports: number;
}

export interface MixerStatus {
  vmic_name: string;
  vmic_node_id: number | null;
  devices: MixerInputDevice[];
}

export interface TelemetryState {
  connected: boolean;
  out: number;
  in: number;
  node_id: number;
  state: string;
  muted: boolean;
  ptt: boolean;
  vad: boolean;
  wivrn: boolean;
}


export type StageVisualId = 'resonance' | 'oscilloscope' | 'spectrum' | 'particles' | 'aurora';

export const STAGE_VISUALS: {
  id: StageVisualId;
  label: string;
  desc: string;
  tag: string;
}[] = [
  {
    id: 'resonance',
    label: '声学共振仪',
    desc: '精密同心轨道仪与 64 根径向谐波频谱，打字与说话实时脉动',
    tag: 'STUDIO ORB',
  },
  {
    id: 'oscilloscope',
    label: '模拟示波器',
    desc: 'CRT 荧光双通道谐波波形与精密刻度网格，随声能调制相位',
    tag: 'ANALOG CRT',
  },
  {
    id: 'spectrum',
    label: '频谱矩阵',
    desc: '48 列高精度频谱柱 + 重力峰值保持帽与镜面倒影光晕',
    tag: 'LED MATRIX',
  },
  {
    id: 'particles',
    label: '声场粒子',
    desc: '90 颗物理微粒与星座连线，打字和发声触发声波冲击扩散',
    tag: 'FIELD MESH',
  },
  {
    id: 'aurora',
    label: '声波丝带',
    desc: '多层参数化声学光带在暗色舞台中随语音能量平滑流动',
    tag: 'SILK WAVE',
  },
];

export const TTS_MODELS = [
  { id: 's3-pro', label: 'S3 Pro', note: '推荐 · 68语种 · 低延迟' },
  { id: 's3-pro-free', label: 'S3 Pro Free', note: '免费额度试用' },
  { id: 'drama-3', label: 'Drama 3', note: '高表现力 · 语气情绪导演' },
  { id: 's2.1-pro', label: 'S2.1 Pro', note: '83语种 · 标签表现力' },
  { id: 's2-pro', label: 'S2 Pro', note: '经典高质' },
  { id: 's1', label: 'S1', note: '旧版兼容' },
] as const;

export const ASR_MODELS = [
  { id: 'transcribe-2-pro', label: 'Transcribe 2 Pro', note: '推荐 · 热词/语种' },
  { id: 'transcribe-1-pro', label: 'Transcribe 1 Pro', note: '多说话人/长音频' },
] as const;

export type EmotionCategory = 'basic' | 'advanced' | 'tone' | 'effect' | 'special';

export interface EmotionTagDef {
  tag: string;
  label: string;
  category: EmotionCategory;
  aliases?: string[];
  popular?: boolean;
}

export const EMOTION_CATEGORY_LABELS: Record<EmotionCategory, string> = {
  basic: '基础情绪',
  advanced: '进阶情绪',
  tone: '语气控制',
  effect: '人声音效',
  special: '特殊效果',
};

/**
 * Complete Fish Audio official Emotion & Expression Control reference (71 tags):
 * 24 Basic Emotions + 25 Advanced Emotions + 6 Tone Markers + 11 Audio Effects + 5 Special Effects
 */
export const EMOTION_TAGS: EmotionTagDef[] = [
  // --- Basic Emotions (24) ---
  { tag: '[happy]', label: '开心', category: 'basic', popular: true },
  { tag: '[sad]', label: '低落', category: 'basic', popular: true },
  { tag: '[angry]', label: '生气', category: 'basic', popular: true },
  { tag: '[excited]', label: '兴奋', category: 'basic', popular: true },
  { tag: '[calm]', label: '平静', category: 'basic', popular: true },
  { tag: '[nervous]', label: '紧张', category: 'basic', popular: true },
  { tag: '[confident]', label: '自信', category: 'basic' },
  { tag: '[surprised]', label: '惊讶', category: 'basic', popular: true },
  { tag: '[satisfied]', label: '满足', category: 'basic' },
  { tag: '[delighted]', label: '欣喜', category: 'basic' },
  { tag: '[scared]', label: '害怕', category: 'basic', popular: true },
  { tag: '[worried]', label: '担心', category: 'basic' },
  { tag: '[upset]', label: '难过', category: 'basic' },
  { tag: '[frustrated]', label: '沮丧', category: 'basic' },
  { tag: '[depressed]', label: '抑郁', category: 'basic' },
  { tag: '[empathetic]', label: '共情', category: 'basic' },
  { tag: '[embarrassed]', label: '尴尬', category: 'basic' },
  { tag: '[disgusted]', label: '厌恶', category: 'basic' },
  { tag: '[moved]', label: '感动', category: 'basic' },
  { tag: '[proud]', label: '自豪', category: 'basic' },
  { tag: '[relaxed]', label: '放松', category: 'basic' },
  { tag: '[grateful]', label: '感激', category: 'basic' },
  { tag: '[curious]', label: '好奇', category: 'basic', popular: true },
  { tag: '[sarcastic]', label: '讽刺', category: 'basic' },

  // --- Advanced Emotions (25) ---
  { tag: '[disdainful]', label: '轻蔑', category: 'advanced' },
  { tag: '[unhappy]', label: '不悦', category: 'advanced' },
  { tag: '[anxious]', label: '焦虑', category: 'advanced' },
  { tag: '[hysterical]', label: '歇斯底里', category: 'advanced' },
  { tag: '[indifferent]', label: '冷漠', category: 'advanced' },
  { tag: '[uncertain]', label: '犹豫', category: 'advanced' },
  { tag: '[doubtful]', label: '怀疑', category: 'advanced' },
  { tag: '[confused]', label: '困惑', category: 'advanced' },
  { tag: '[disappointed]', label: '失望', category: 'advanced' },
  { tag: '[regretful]', label: '遗憾', category: 'advanced' },
  { tag: '[guilty]', label: '愧疚', category: 'advanced' },
  { tag: '[ashamed]', label: '羞愧', category: 'advanced' },
  { tag: '[jealous]', label: '嫉妒', category: 'advanced' },
  { tag: '[envious]', label: '羡慕', category: 'advanced' },
  { tag: '[hopeful]', label: '期待', category: 'advanced' },
  { tag: '[optimistic]', label: '乐观', category: 'advanced' },
  { tag: '[pessimistic]', label: '悲观', category: 'advanced' },
  { tag: '[nostalgic]', label: '怀旧', category: 'advanced' },
  { tag: '[lonely]', label: '孤独', category: 'advanced' },
  { tag: '[bored]', label: '无聊', category: 'advanced' },
  { tag: '[contemptuous]', label: '鄙夷', category: 'advanced' },
  { tag: '[sympathetic]', label: '同情', category: 'advanced' },
  { tag: '[compassionate]', label: '怜悯', category: 'advanced' },
  { tag: '[determined]', label: '坚定', category: 'advanced' },
  { tag: '[resigned]', label: '无奈', category: 'advanced' },

  // --- Tone Markers (6) ---
  { tag: '[in a hurry tone]', label: '急促', category: 'tone', aliases: ['hurry', 'hurried'] },
  { tag: '[shouting]', label: '大喊', category: 'tone', aliases: ['shout'], popular: true },
  { tag: '[screaming]', label: '尖叫', category: 'tone', aliases: ['scream'] },
  { tag: '[whispering]', label: '耳语', category: 'tone', aliases: ['whisper'], popular: true },
  { tag: '[soft tone]', label: '轻柔', category: 'tone', aliases: ['soft'], popular: true },
  { tag: '[emphasis]', label: '重音', category: 'tone', aliases: ['stress'] },

  // --- Audio Effects (11) ---
  { tag: '[laughing]', label: '大笑', category: 'effect', aliases: ['laugh'], popular: true },
  { tag: '[chuckling]', label: '轻笑', category: 'effect', aliases: ['chuckle'], popular: true },
  { tag: '[sobbing]', label: '抽泣', category: 'effect', aliases: ['sob'] },
  { tag: '[crying loudly]', label: '痛哭', category: 'effect', aliases: ['cry', 'crying'] },
  { tag: '[sighing]', label: '叹气', category: 'effect', aliases: ['sigh'], popular: true },
  { tag: '[panting]', label: '喘气', category: 'effect', aliases: ['pant'] },
  { tag: '[groaning]', label: '呻吟', category: 'effect', aliases: ['groan'] },
  { tag: '[gasping]', label: '倒吸气', category: 'effect', aliases: ['gasp'], popular: true },
  { tag: '[yawning]', label: '打哈欠', category: 'effect', aliases: ['yawn'] },
  { tag: '[snoring]', label: '打呼噜', category: 'effect', aliases: ['snore'] },
  { tag: '[clear throat]', label: '清嗓', category: 'effect', aliases: ['ahem', 'cough'] },

  // --- Special Effects (5) ---
  { tag: '[audience laughing]', label: '观众笑声', category: 'special', aliases: ['audience'] },
  { tag: '[background laughter]', label: '背景笑声', category: 'special', aliases: ['bg-laugh'] },
  { tag: '[crowd laughing]', label: '人群大笑', category: 'special', aliases: ['crowd'] },
  { tag: '[break]', label: '短停顿', category: 'special', aliases: ['pause'], popular: true },
  { tag: '[long-break]', label: '长停顿', category: 'special', aliases: ['longpause'] },
];

export type ThemeId = 'obsidian' | 'sakura' | 'aurora' | 'amber' | 'violet' | 'forest';

export const APP_THEMES: {
  id: ThemeId;
  label: string;
  tag: string;
  desc: string;
  swatches: [string, string, string];
}[] = [
  {
    id: 'obsidian',
    label: '曜石暗夜',
    tag: 'OBSIDIAN',
    desc: '经典深黑录音棚质感，翡翠微光点缀',
    swatches: ['#09090b', '#18181b', '#34d399'],
  },
  {
    id: 'sakura',
    label: '樱夜微光',
    tag: 'SAKURA',
    desc: '深莓紫夜底配柔雾樱花粉，软萌氛围感',
    swatches: ['#110b15', '#211428', '#f472b6'],
  },
  {
    id: 'aurora',
    label: '极光青岚',
    tag: 'AURORA',
    desc: '深海墨蓝与冰青极光，清透科技感',
    swatches: ['#071018', '#0e202e', '#22d3ee'],
  },
  {
    id: 'violet',
    label: '紫罗兰梦境',
    tag: 'VIOLET',
    desc: '深邃靛蓝夜空配薰衣草星雾高光',
    swatches: ['#0c0a16', '#18142c', '#a78bfa'],
  },
  {
    id: 'amber',
    label: '琥珀胶片',
    tag: 'AMBER',
    desc: '暖调炭黑底色与复古暖金控制台灯光',
    swatches: ['#110d09', '#211911', '#fbbf24'],
  },
  {
    id: 'forest',
    label: '森屿静谧',
    tag: 'FOREST',
    desc: '深松绿暗底与薄荷柔光，久看护眼',
    swatches: ['#07110d', '#11241c', '#4ade80'],
  },
];
