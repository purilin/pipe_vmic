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

  presets: VoicePreset[];
  quick_phrases: string[];
}

export interface ConfigEnvelope {
  config: AppConfig;
  has_api_key: boolean;
  config_path: string;
  version: string;
}

export interface SpeechRecord {
  timestamp: string;
  text: string;
  source: string;
  model: string;
  voice_name: string;
  elapsed_ms: number;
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

export const EMOTION_TAGS = [
  { tag: '[laugh]', label: '笑声' },
  { tag: '[whisper]', label: '耳语' },
  { tag: '[sigh]', label: '叹气' },
  { tag: '[excited]', label: '兴奋' },
  { tag: '[sad]', label: '低落' },
  { tag: '[calm]', label: '平静' },
] as const;
