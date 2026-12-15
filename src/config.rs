use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const TTS_MODELS: &[(&str, &str)] = &[
    ("s3-pro", "S3 Pro (推荐 · 68语种 · 低延迟)"),
    ("s3-pro-free", "S3 Pro Free (免费试用)"),
    ("drama-3", "Drama 3 (高表现力 · 语气情绪导演)"),
    ("s2.1-pro", "S2.1 Pro (83语种 · 标签表现力)"),
    ("s2-pro", "S2 Pro (经典高质)"),
    ("s1", "S1 (旧版兼容)"),
];

#[allow(dead_code)]
pub const ASR_MODELS: &[(&str, &str)] = &[
    ("transcribe-2-pro", "Transcribe 2 Pro (推荐 · 热词/语种)"),
    ("transcribe-1-pro", "Transcribe 1 Pro (多说话人/长音频)"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiStylePreset {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub prompt: String,
}

fn default_ai_api_base() -> String { "https://api.deepseek.com/v1".into() }
fn default_ai_model() -> String { "deepseek-chat".into() }
fn default_ai_temp() -> f32 { 0.7 }
fn default_ai_active_style() -> String { "cute".into() }
fn default_ai_styles() -> Vec<AiStylePreset> {
    vec![
        AiStylePreset {
            id: "natural".into(),
            name: "自然口语润色".into(),
            description: "贴近真人日常语音连麦，克制自然".into(),
            prompt: "保持自然真实的日常口语，避免书面腔。根据语义克制地加入 1 个最贴合的 Fish Audio 情绪或停顿标签，像平时和朋友语音聊天一样自然。".into(),
        },
        AiStylePreset {
            id: "cute".into(),
            name: "软萌可爱".into(),
            description: "轻快软糯、带点俏皮撒娇与治愈感".into(),
            prompt: "说话风格软萌可爱、轻快亲近，像熟络又元气的好朋友在语音连麦。句子偏短有呼吸感，偶尔自然地在句尾带一点「呀」「嘛」「诶」「哒」「啦」等柔和语气词，委屈或害羞时可以轻轻拖一点小情绪，俏皮时带点轻笑。善用 [happy]、[delighted]、[soft tone]、[chuckling]、[excited]、[embarrassed]、[curious]、[break] 等 Fish Audio 标签，自然灵动、不油腻不刻意。".into(),
        },
        AiStylePreset {
            id: "tsundere".into(),
            name: "傲娇吐槽".into(),
            description: "口嫌体正直、简短机灵的吐槽役".into(),
            prompt: "带有轻微傲娇和机灵吐槽的口吻，说话简短有节奏，嘴硬心软。适合搭配 [sighing]、[sarcastic]、[disdainful]、[embarrassed]、[chuckling] 等标签。".into(),
        },
        AiStylePreset {
            id: "gentle".into(),
            name: "温柔治愈".into(),
            description: "轻声细语、舒缓有陪伴感".into(),
            prompt: "语气温柔舒缓、有耐心和安抚感，节奏放慢。多使用 [soft tone]、[calm]、[empathetic]、[whispering]、[break] 等标签。".into(),
        },
        AiStylePreset {
            id: "jp_chat".into(),
            name: "中译日自然口语".into(),
            description: "把中文描述转成地道日语口语 + 情绪标签".into(),
            prompt: "把用户的中文意图翻译成地道、自然的日常日语口语（タメ口/朋友间自然对话，除非用户要求敬语），并配上最贴切的 Fish Audio 情绪/语气标签。只输出最终日语台词。".into(),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoicePreset {
    pub name: String,
    #[serde(default)]
    pub reference_id: String,
    #[serde(default = "default_tts_model")]
    pub model: String,
    #[serde(default = "default_speed")]
    pub speed: f32,
    #[serde(default)]
    pub volume: f32,
    #[serde(default = "default_temp")]
    pub temperature: f32,
    #[serde(default = "default_top_p")]
    pub top_p: f32,
    #[serde(default = "default_latency")]
    pub latency: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub notes: String,
}

fn default_api_base() -> String { "https://api.fish.audio".into() }
fn default_tts_model() -> String { "s3-pro".into() }
fn default_transport() -> String { "http".into() }
fn default_ref_name() -> String { "默认音色".into() }
fn default_latency() -> String { "balanced".into() }
fn default_speed() -> f32 { 1.0 }
fn default_temp() -> f32 { 0.7 }
fn default_top_p() -> f32 { 0.7 }
fn default_chunk_len() -> u32 { 200 }
fn default_true() -> bool { true }
fn default_rep_pen() -> f32 { 1.2 }
fn default_asr_model() -> String { "transcribe-2-pro".into() }
fn default_asr_fmt() -> String { "written".into() }
fn default_keyterms() -> Vec<String> {
    vec!["VRChat".into(), "WiVRn".into(), "FishAudio".into(), "NixOS".into()]
}
fn default_vad_thresh() -> f32 { 0.025 }
fn default_vad_silence_ms() -> u32 { 750 }
fn default_vad_min_ms() -> u32 { 300 }
fn default_node_name() -> String { "fish_vmic".into() }
fn default_node_desc() -> String { "FishAudio Virtual Mic".into() }
fn default_sample_rate() -> u32 { 48000 }
fn default_channels() -> u32 { 2 }
fn default_mic_gain() -> f32 { 1.0 }
fn default_mon_gain() -> f32 { 0.75 }
fn default_web_port() -> u16 { 17420 }
fn default_stage_visual() -> String { "resonance".into() }
fn default_theme() -> String { "obsidian".into() }
fn default_overlay_position() -> String { "center".into() }
fn default_overlay_width() -> u32 { 660 }
fn default_overlay_opacity() -> u8 { 94 }

fn default_presets() -> Vec<VoicePreset> {
    vec![
        VoicePreset {
            name: "默认低延迟 (VRChat)".into(),
            reference_id: String::new(),
            model: "s3-pro".into(),
            speed: 1.05,
            volume: 0.0,
            temperature: 0.7,
            top_p: 0.7,
            latency: "low".into(),
            language: String::new(),
            notes: "适合 VRChat 实时对话".into(),
        },
        VoicePreset {
            name: "Drama 3 表现力".into(),
            reference_id: String::new(),
            model: "drama-3".into(),
            speed: 1.0,
            volume: 0.0,
            temperature: 0.8,
            top_p: 0.75,
            latency: "balanced".into(),
            language: String::new(),
            notes: "支持情绪与语气表现力".into(),
        },
    ]
}

fn default_quick_phrases() -> Vec<String> {
    vec![
        "你好呀，欢迎来到这边！".into(),
        "等我一下，我调一下麦。".into(),
        "[laugh] 哈哈哈哈这也太离谱了吧！".into(),
        "[whisper] 嘘，小声点说...".into(),
        "我听得见，你那边声音很清楚。".into(),
        "谢谢！辛苦啦！".into(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub api_key: String,
    #[serde(default = "default_api_base")]
    pub api_base: String,

    // TTS
    #[serde(default = "default_tts_model")]
    pub tts_model: String,
    #[serde(default = "default_transport")]
    pub tts_transport: String,
    pub reference_id: String,
    #[serde(default = "default_ref_name")]
    pub reference_name: String,
    #[serde(default = "default_latency")]
    pub latency: String,
    #[serde(default = "default_speed")]
    pub speed: f32,
    pub volume: f32,
    #[serde(default = "default_temp")]
    pub temperature: f32,
    #[serde(default = "default_top_p")]
    pub top_p: f32,
    #[serde(default = "default_chunk_len")]
    pub chunk_length: u32,
    #[serde(default = "default_true")]
    pub normalize: bool,
    pub language: String,
    #[serde(default = "default_rep_pen")]
    pub repetition_penalty: f32,
    #[serde(default = "default_true")]
    pub condition_on_previous_chunks: bool,
    pub quality_guard: bool,

    // ASR / STT
    #[serde(default = "default_asr_model")]
    pub asr_model: String,
    pub asr_language: String,
    pub asr_diarize: bool,
    pub asr_tag_audio_events: bool,
    #[serde(default = "default_asr_fmt")]
    pub asr_text_format: String,
    #[serde(default = "default_keyterms")]
    pub asr_keyterms: Vec<String>,
    #[serde(default = "default_true")]
    pub stt_auto_send: bool,
    pub stt_source_target: String,
    #[serde(default = "default_vad_thresh")]
    pub vad_threshold: f32,
    #[serde(default = "default_vad_silence_ms")]
    pub vad_silence_ms: u32,
    #[serde(default = "default_vad_min_ms")]
    pub vad_min_speech_ms: u32,

    // PipeWire
    #[serde(default = "default_node_name")]
    pub node_name: String,
    #[serde(default = "default_node_desc")]
    pub node_description: String,
    #[serde(default = "default_sample_rate")]
    pub sample_rate: u32,
    #[serde(default = "default_channels")]
    pub channels: u32,
    #[serde(default = "default_mic_gain")]
    pub mic_gain: f32,
    #[serde(default = "default_true")]
    pub monitor_enabled: bool,
    #[serde(default = "default_mon_gain")]
    pub monitor_gain: f32,
    pub monitor_target: String,

    // WiVRn & Web
    #[serde(default = "default_true")]
    pub wivrn_auto_default_mic: bool,
    #[serde(default = "default_true")]
    pub wivrn_route_monitor_to_headset: bool,
    #[serde(default = "default_web_port")]
    pub web_port: u16,
    #[serde(default = "default_stage_visual")]
    pub stage_visual: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_overlay_position")]
    pub overlay_position: String,
    #[serde(default = "default_true")]
    pub overlay_auto_hide: bool,
    #[serde(default = "default_overlay_width")]
    pub overlay_width: u32,
    #[serde(default = "default_overlay_opacity")]
    pub overlay_opacity: u8,
    #[serde(default)]
    pub send_delay_ms: u32,

    // Collections
    #[serde(default = "default_presets")]
    pub presets: Vec<VoicePreset>,
    #[serde(default = "default_quick_phrases")]
    pub quick_phrases: Vec<String>,

    // AI Director (OpenAI-compatible LLM)
    #[serde(default = "default_ai_api_base")]
    pub ai_api_base: String,
    #[serde(default)]
    pub ai_api_key: String,
    #[serde(default = "default_ai_model")]
    pub ai_model: String,
    #[serde(default = "default_ai_temp")]
    pub ai_temperature: f32,
    #[serde(default = "default_true")]
    pub ai_include_history: bool,
    #[serde(default = "default_ai_active_style")]
    pub ai_active_style_id: String,
    #[serde(default = "default_ai_styles")]
    pub ai_styles: Vec<AiStylePreset>,

    // Emotion tag frequency stats (e.g. "[happy]" -> 12)
    #[serde(default)]
    pub emotion_usage: HashMap<String, u32>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            api_key: String::new(),
            api_base: default_api_base(),
            tts_model: default_tts_model(),
            tts_transport: default_transport(),
            reference_id: String::new(),
            reference_name: default_ref_name(),
            latency: default_latency(),
            speed: default_speed(),
            volume: 0.0,
            temperature: default_temp(),
            top_p: default_top_p(),
            chunk_length: default_chunk_len(),
            normalize: true,
            language: String::new(),
            repetition_penalty: default_rep_pen(),
            condition_on_previous_chunks: true,
            quality_guard: false,
            asr_model: default_asr_model(),
            asr_language: String::new(),
            asr_diarize: false,
            asr_tag_audio_events: false,
            asr_text_format: default_asr_fmt(),
            asr_keyterms: default_keyterms(),
            stt_auto_send: true,
            stt_source_target: String::new(),
            vad_threshold: default_vad_thresh(),
            vad_silence_ms: default_vad_silence_ms(),
            vad_min_speech_ms: default_vad_min_ms(),
            node_name: default_node_name(),
            node_description: default_node_desc(),
            sample_rate: default_sample_rate(),
            channels: default_channels(),
            mic_gain: default_mic_gain(),
            monitor_enabled: true,
            monitor_gain: default_mon_gain(),
            monitor_target: String::new(),
            wivrn_auto_default_mic: true,
            wivrn_route_monitor_to_headset: true,
            web_port: default_web_port(),
            stage_visual: default_stage_visual(),
            theme: default_theme(),
            overlay_position: default_overlay_position(),
            overlay_auto_hide: true,
            overlay_width: default_overlay_width(),
            overlay_opacity: default_overlay_opacity(),
            send_delay_ms: 0,
            presets: default_presets(),
            quick_phrases: default_quick_phrases(),
            ai_api_base: default_ai_api_base(),
            ai_api_key: String::new(),
            ai_model: default_ai_model(),
            ai_temperature: default_ai_temp(),
            ai_include_history: true,
            ai_active_style_id: default_ai_active_style(),
            ai_styles: default_ai_styles(),
            emotion_usage: HashMap::new(),
        }
    }
}

impl AppConfig {
    pub fn resolved_api_key(&self) -> String {
        if !self.api_key.trim().is_empty() {
            return self.api_key.trim().to_string();
        }
        if let Ok(env_k) = std::env::var("FISH_API_KEY") {
            if !env_k.trim().is_empty() {
                return env_k.trim().to_string();
            }
        }
        if let Ok(content) = fs::read_to_string(".env") {
            for line in content.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = line.split_once('=') {
                    if k.trim() == "FISH_API_KEY" {
                        let val = v.trim().trim_matches('"').trim_matches('\'');
                        if !val.is_empty() && val != "your_fish_audio_api_key_here" {
                            return val.to_string();
                        }
                    }
                }
            }
        }
        String::new()
    }

    pub fn resolved_api_base(&self) -> String {
        let base = std::env::var("FISH_API_BASE")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| self.api_base.clone());
        let b = if base.trim().is_empty() {
            "https://api.fish.audio"
        } else {
            base.trim()
        };
        b.trim_end_matches('/').to_string()
    }

    pub fn resolved_ai_api_key(&self) -> String {
        if !self.ai_api_key.trim().is_empty() {
            return self.ai_api_key.trim().to_string();
        }
        for env_name in ["AI_API_KEY", "DEEPSEEK_API_KEY", "OPENAI_API_KEY"] {
            if let Ok(k) = std::env::var(env_name) {
                if !k.trim().is_empty() {
                    return k.trim().to_string();
                }
            }
        }
        String::new()
    }

    pub fn resolved_ai_api_base(&self) -> String {
        let base = if !self.ai_api_base.trim().is_empty() {
            self.ai_api_base.trim().to_string()
        } else if let Ok(env_b) = std::env::var("AI_API_BASE") {
            env_b.trim().to_string()
        } else {
            default_ai_api_base()
        };
        base.trim_end_matches('/').to_string()
    }

    pub fn apply_preset(&mut self, p: &VoicePreset) {
        self.reference_id = p.reference_id.clone();
        self.reference_name = p.name.clone();
        self.tts_model = p.model.clone();
        self.speed = p.speed;
        self.volume = p.volume;
        self.temperature = p.temperature;
        self.top_p = p.top_p;
        self.latency = p.latency.clone();
        self.language = p.language.clone();
    }

    pub fn set_key(&mut self, key: &str, raw: &str) -> Result<String> {
        let v = raw.trim();
        let parse_bool = |s: &str| -> Result<bool> {
            match s.to_lowercase().as_str() {
                "1" | "true" | "yes" | "on" => Ok(true),
                "0" | "false" | "no" | "off" => Ok(false),
                _ => Err(anyhow!("无效布尔值: {s}")),
            }
        };
        match key {
            "api_key" => { self.api_key = v.into(); Ok(mask_secret(v)) }
            "api_base" => { self.api_base = v.into(); Ok(self.api_base.clone()) }
            "tts_model" => { self.tts_model = v.into(); Ok(self.tts_model.clone()) }
            "tts_transport" => { self.tts_transport = v.into(); Ok(self.tts_transport.clone()) }
            "reference_id" => { self.reference_id = v.into(); Ok(self.reference_id.clone()) }
            "reference_name" => { self.reference_name = v.into(); Ok(self.reference_name.clone()) }
            "latency" => { self.latency = v.into(); Ok(self.latency.clone()) }
            "speed" => { self.speed = v.parse()?; Ok(format!("{:.2}", self.speed)) }
            "volume" => { self.volume = v.parse()?; Ok(format!("{:.1}", self.volume)) }
            "temperature" => { self.temperature = v.parse()?; Ok(format!("{:.2}", self.temperature)) }
            "top_p" => { self.top_p = v.parse()?; Ok(format!("{:.2}", self.top_p)) }
            "chunk_length" => { self.chunk_length = v.parse()?; Ok(self.chunk_length.to_string()) }
            "normalize" => { self.normalize = parse_bool(v)?; Ok(self.normalize.to_string()) }
            "language" => { self.language = v.into(); Ok(self.language.clone()) }
            "repetition_penalty" => { self.repetition_penalty = v.parse()?; Ok(format!("{:.2}", self.repetition_penalty)) }
            "condition_on_previous_chunks" => { self.condition_on_previous_chunks = parse_bool(v)?; Ok(self.condition_on_previous_chunks.to_string()) }
            "quality_guard" => { self.quality_guard = parse_bool(v)?; Ok(self.quality_guard.to_string()) }
            "asr_model" => { self.asr_model = v.into(); Ok(self.asr_model.clone()) }
            "asr_language" => { self.asr_language = v.into(); Ok(self.asr_language.clone()) }
            "asr_diarize" => { self.asr_diarize = parse_bool(v)?; Ok(self.asr_diarize.to_string()) }
            "asr_tag_audio_events" => { self.asr_tag_audio_events = parse_bool(v)?; Ok(self.asr_tag_audio_events.to_string()) }
            "asr_text_format" => { self.asr_text_format = v.into(); Ok(self.asr_text_format.clone()) }
            "asr_keyterms" => {
                self.asr_keyterms = v.replace('，', ",").split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
                Ok(self.asr_keyterms.join(", "))
            }
            "stt_auto_send" => { self.stt_auto_send = parse_bool(v)?; Ok(self.stt_auto_send.to_string()) }
            "stt_source_target" => { self.stt_source_target = v.into(); Ok(self.stt_source_target.clone()) }
            "vad_threshold" => { self.vad_threshold = v.parse()?; Ok(format!("{:.3}", self.vad_threshold)) }
            "vad_silence_ms" => { self.vad_silence_ms = v.parse()?; Ok(self.vad_silence_ms.to_string()) }
            "node_name" => { self.node_name = v.into(); Ok(self.node_name.clone()) }
            "node_description" => { self.node_description = v.into(); Ok(self.node_description.clone()) }
            "sample_rate" => { self.sample_rate = v.parse()?; Ok(self.sample_rate.to_string()) }
            "channels" => { self.channels = v.parse()?; Ok(self.channels.to_string()) }
            "mic_gain" => { self.mic_gain = v.parse()?; Ok(format!("{:.2}", self.mic_gain)) }
            "monitor_enabled" => { self.monitor_enabled = parse_bool(v)?; Ok(self.monitor_enabled.to_string()) }
            "monitor_gain" => { self.monitor_gain = v.parse()?; Ok(format!("{:.2}", self.monitor_gain)) }
            "monitor_target" => { self.monitor_target = v.into(); Ok(self.monitor_target.clone()) }
            "web_port" => { self.web_port = v.parse()?; Ok(self.web_port.to_string()) }
            "overlay_position" => {
                match v {
                    "center" | "bottom" | "top" => {
                        self.overlay_position = v.into();
                        Ok(self.overlay_position.clone())
                    }
                    _ => Err(anyhow!("无效 overlay_position（仅支持 center / bottom / top）: {v}")),
                }
            }
            "overlay_auto_hide" => { self.overlay_auto_hide = parse_bool(v)?; Ok(self.overlay_auto_hide.to_string()) }
            "overlay_width" => {
                let w: u32 = v.parse()?;
                self.overlay_width = w.clamp(480, 960);
                Ok(self.overlay_width.to_string())
            }
            "overlay_opacity" => {
                let o: u8 = v.parse()?;
                self.overlay_opacity = o.clamp(55, 100);
                Ok(self.overlay_opacity.to_string())
            }
            "send_delay_ms" => {
                let ms: u32 = v.parse()?;
                self.send_delay_ms = ms.min(30_000);
                Ok(self.send_delay_ms.to_string())
            }
            _ => Err(anyhow!("未知配置项: {key}")),
        }
    }
}

pub fn mask_secret(s: &str) -> String {
    let t = s.trim();
    if t.is_empty() {
        return "(未设置)".into();
    }
    if t.len() <= 8 {
        return "*".repeat(t.len());
    }
    format!("{}...{}", &t[..4], &t[t.len() - 4..])
}

pub fn config_path() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("pipe-vmic").join("config.json")
}

pub fn load_config() -> AppConfig {
    let mut path = config_path();
    if !path.is_file() {
        let legacy = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("fish-vmic")
            .join("config.json");
        if legacy.is_file() {
            path = legacy;
        } else {
            return AppConfig::default();
        }
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<AppConfig>(&s).ok())
        .unwrap_or_default()
}

pub fn save_config(cfg: &AppConfig) -> Result<PathBuf> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(cfg)?;
    fs::write(&path, json)?;
    Ok(path)
}

#[allow(dead_code)]
pub fn save_config_to(cfg: &AppConfig, path: &Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, serde_json::to_string_pretty(cfg)?)?;
    Ok(())
}
