use anyhow::{anyhow, Result};
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, Mutex};

use crate::config::{config_path, load_config, save_config, AppConfig};
use crate::fish_api::{build_shared_http_client, ASRResult, FishAudioClient, TTSRequestParams, VoiceModelInfo};
use crate::pipewire::{decode_audio_to_pcm_s16, encode_wav_s16, PipeWireVirtualMic};
use crate::wivrn::{
    get_default_source_id, inspect_wivrn_status, link_vmic_to_capture_node, set_default_source,
    WiVRnStatus,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpeechRecord {
    #[serde(default)]
    pub id: u64,
    pub timestamp: String,
    pub text: String,
    pub source: String,
    pub model: String,
    pub voice_name: String,
    pub elapsed_ms: u64,
    #[serde(default)]
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FavoriteClip {
    pub id: String,
    pub text: String,
    pub voice_name: String,
    pub model: String,
    pub sample_rate: u32,
    pub duration_ms: u64,
    pub created_at: String,
}

fn favorites_dir() -> std::path::PathBuf {
    let base = config_path()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    base.join("favorites")
}

fn load_favorites_from_disk() -> Vec<FavoriteClip> {
    let dir = favorites_dir();
    let idx_path = dir.join("index.json");
    let Ok(raw) = std::fs::read_to_string(&idx_path) else {
        return Vec::new();
    };
    let Ok(items) = serde_json::from_str::<Vec<FavoriteClip>>(&raw) else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter(|it| dir.join(format!("{}.pcm", it.id)).is_file())
        .collect()
}

fn save_favorites_index(items: &[FavoriteClip]) -> Result<()> {
    let dir = favorites_dir();
    std::fs::create_dir_all(&dir)?;
    let idx_path = dir.join("index.json");
    std::fs::write(idx_path, serde_json::to_string_pretty(items)?)?;
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EngineEvent {
    Status { text: String },
    History { record: SpeechRecord },
    Toast { message: String, kind: String },
    Stt { text: String, auto_sent: bool },
    ConfigUpdated,
    FavoritesUpdated,
    Preview { model_id: Option<String> },
}

fn extract_emotion_tags(text: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' {
            if let Some(rel_end) = text[i + 1..].find(']') {
                let inner = text[i + 1..i + 1 + rel_end].trim();
                if !inner.is_empty()
                    && inner.len() <= 32
                    && inner
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b' ' || b == b'-' || b == b'_')
                {
                    tags.push(format!("[{}]", inner.to_ascii_lowercase()));
                }
                i += rel_end + 2;
                continue;
            }
        }
        let ch = text[i..].chars().next().unwrap();
        i += ch.len_utf8();
    }
    tags
}

pub fn expand_inline_phonemes(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'@' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j].is_ascii_alphabetic() && (j - (i + 1)) < 6 {
                j += 1;
            }
            if j > i + 1
                && j < bytes.len()
                && matches!(bytes[j], b'1'..=b'5')
                && (j + 1 == bytes.len() || !bytes[j + 1].is_ascii_alphanumeric())
            {
                let py = raw[i + 1..=j].to_ascii_lowercase();
                out.push_str("<|phoneme_start|>");
                out.push_str(&py);
                out.push_str("<|phoneme_end|>");
                i = j + 1;
                continue;
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub struct FishVMicEngine {
    pub config: RwLock<AppConfig>,
    pub vmic: Arc<PipeWireVirtualMic>,
    pub history: RwLock<Vec<SpeechRecord>>,
    pub favorites: RwLock<Vec<FavoriteClip>>,
    pub events: broadcast::Sender<EngineEvent>,

    history_seq: AtomicU64,
    history_audio: std::sync::Mutex<HashMap<u64, (Vec<u8>, u32)>>,

    http: reqwest::Client,
    speak_lock: Mutex<()>,
    cancel_speak: AtomicBool,
    cancel_preview: AtomicBool,
    preview_gen: AtomicU64,
    preview_cache: std::sync::Mutex<HashMap<String, Vec<u8>>>,
    muted: AtomicBool,
    ptt_active: AtomicBool,
    ptt_samples: std::sync::Mutex<Vec<i16>>,
    vad_active: AtomicBool,
    wivrn_active: AtomicBool,
    prev_default_source: std::sync::Mutex<Option<u32>>,
}

impl FishVMicEngine {
    pub fn new(config_opt: Option<AppConfig>) -> Result<Arc<Self>> {
        let cfg = config_opt.unwrap_or_else(load_config);
        let vmic = Arc::new(PipeWireVirtualMic::new(
            &cfg.node_name,
            &cfg.node_description,
            cfg.sample_rate,
            cfg.channels,
            cfg.monitor_enabled,
            &cfg.monitor_target,
        )?);
        vmic.set_gain(cfg.mic_gain);
        vmic.set_monitor(cfg.monitor_enabled, cfg.monitor_gain);

        let (events, _) = broadcast::channel(128);
        Ok(Arc::new(Self {
            config: RwLock::new(cfg),
            vmic,
            history: RwLock::new(Vec::new()),
            favorites: RwLock::new(load_favorites_from_disk()),
            events,
            history_seq: AtomicU64::new(0),
            history_audio: std::sync::Mutex::new(HashMap::new()),
            http: build_shared_http_client(),
            speak_lock: Mutex::new(()),
            cancel_speak: AtomicBool::new(false),
            cancel_preview: AtomicBool::new(false),
            preview_gen: AtomicU64::new(0),
            preview_cache: std::sync::Mutex::new(HashMap::new()),
            muted: AtomicBool::new(false),
            ptt_active: AtomicBool::new(false),
            ptt_samples: std::sync::Mutex::new(Vec::new()),
            vad_active: AtomicBool::new(false),
            wivrn_active: AtomicBool::new(false),
            prev_default_source: std::sync::Mutex::new(None),
        }))
    }

    pub fn make_client(&self) -> FishAudioClient {
        let cfg = self.config.read().unwrap();
        FishAudioClient::with_http(cfg.resolved_api_key(), cfg.resolved_api_base(), self.http.clone())
    }

    pub async fn ai_generate(
        &self,
        instruction: &str,
        current_text: &str,
        style_id: Option<&str>,
        mode: &str,
    ) -> Result<(String, String, String)> {
        let cfg = self.get_config();
        let hist = self.history.read().unwrap().clone();
        crate::ai_director::generate_director_line(
            &self.http,
            &cfg,
            instruction,
            current_text,
            style_id,
            mode,
            &hist,
        )
        .await
    }

    pub fn get_config(&self) -> AppConfig {
        self.config.read().unwrap().clone()
    }

    pub fn update_config(&self, new_cfg: AppConfig) -> Result<()> {
        {
            let mut guard = self.config.write().unwrap();
            *guard = new_cfg.clone();
        }
        self.vmic.set_gain(new_cfg.mic_gain);
        self.vmic
            .set_monitor(new_cfg.monitor_enabled, new_cfg.monitor_gain);
        save_config(&new_cfg)?;
        let _ = self.events.send(EngineEvent::ConfigUpdated);
        Ok(())
    }

    pub fn save_current_config(&self) -> Result<()> {
        let cfg = self.get_config();
        save_config(&cfg)?;
        let _ = self.events.send(EngineEvent::ConfigUpdated);
        Ok(())
    }

    pub fn is_muted(&self) -> bool {
        self.muted.load(Ordering::Relaxed)
    }

    pub fn set_muted(&self, m: bool) {
        self.muted.store(m, Ordering::Relaxed);
        self.vmic.set_muted(m);
    }

    pub fn is_ptt_active(&self) -> bool {
        self.ptt_active.load(Ordering::Relaxed)
    }

    pub fn is_vad_active(&self) -> bool {
        self.vad_active.load(Ordering::Relaxed)
    }

    pub fn is_wivrn_active(&self) -> bool {
        self.wivrn_active.load(Ordering::Relaxed)
    }

    pub fn interrupt(&self) {
        self.cancel_speak.store(true, Ordering::Relaxed);
        self.cancel_preview.store(true, Ordering::Relaxed);
        self.vmic.clear();
        let _ = self.events.send(EngineEvent::Status {
            text: "就绪".into(),
        });
    }

    pub fn stop_preview(&self) {
        self.preview_gen.fetch_add(1, Ordering::Relaxed);
        self.cancel_preview.store(true, Ordering::Relaxed);
        self.vmic.clear_monitor();
        let _ = self.events.send(EngineEvent::Preview { model_id: None });
    }

    pub fn play_test_tone(&self, duration_s: f64, wait_drain: bool) {
        let rate = self.vmic.sample_rate;
        let total = ((rate as f64) * duration_s).max(1.0) as usize;
        let half = total / 2;
        let fade = ((rate as f64) * 0.02).max(1.0) as usize;
        let mut raw = Vec::with_capacity(total * 2);

        for i in 0..total {
            let freq = if i < half { 523.25 } else { 659.25 };
            let local_i = if i < half { i } else { i - half };
            let seg_len = if i < half { half } else { total - half };
            let env = if local_i < fade {
                local_i as f64 / fade as f64
            } else if local_i > seg_len.saturating_sub(fade) {
                (seg_len.saturating_sub(local_i)) as f64 / fade as f64
            } else {
                1.0
            };
            let v = (2.0 * std::f64::consts::PI * freq * (i as f64) / (rate as f64)).sin()
                * 0.35
                * env
                * 32767.0;
            let s = v.clamp(-32768.0, 32767.0) as i16;
            raw.extend_from_slice(&s.to_le_bytes());
        }
        self.vmic.write_pcm_s16(&raw, rate, 1);
        if wait_drain {
            self.vmic.wait_until_drained(duration_s + 5.0);
        }
    }

    pub fn build_tts_params(
        &self,
        text: &str,
        model_override: Option<&str>,
        ref_override: Option<&str>,
    ) -> TTSRequestParams {
        let cfg = self.config.read().unwrap();
        TTSRequestParams {
            text: text.to_string(),
            model: model_override
                .map(String::from)
                .unwrap_or_else(|| cfg.tts_model.clone()),
            reference_id: ref_override
                .map(String::from)
                .unwrap_or_else(|| cfg.reference_id.clone()),
            sample_rate: cfg.sample_rate,
            latency: cfg.latency.clone(),
            speed: cfg.speed,
            volume: cfg.volume,
            temperature: cfg.temperature,
            top_p: cfg.top_p,
            chunk_length: cfg.chunk_length,
            normalize: cfg.normalize,
            language: cfg.language.clone(),
            repetition_penalty: cfg.repetition_penalty,
            condition_on_previous_chunks: cfg.condition_on_previous_chunks,
            quality_guard: cfg.quality_guard,
        }
    }

    /// Wait `send_delay_ms` (if configured > 0) before speaking/playing, checking `cancel_speak` every 50ms.
    /// Returns `true` if cancelled during the countdown.
    async fn wait_send_delay(&self) -> bool {
        let delay_ms = self.config.read().unwrap().send_delay_ms.min(30_000);
        if delay_ms == 0 {
            return false;
        }
        let secs = delay_ms as f32 / 1000.0;
        let _ = self.events.send(EngineEvent::Status {
            text: format!("⏳ 延迟 {:.1}s 后播放（可打断）...", secs),
        });
        let mut waited = 0u32;
        while waited < delay_ms {
            if self.cancel_speak.load(Ordering::Relaxed) {
                let _ = self.events.send(EngineEvent::Status { text: "已取消延迟发送".into() });
                return true;
            }
            let step = (delay_ms - waited).min(50);
            tokio::time::sleep(Duration::from_millis(step as u64)).await;
            waited += step;
        }
        if self.cancel_speak.load(Ordering::Relaxed) {
            let _ = self.events.send(EngineEvent::Status { text: "已取消延迟发送".into() });
            return true;
        }
        false
    }

    pub async fn speak(
        &self,
        text: &str,
        source: &str,
        interrupt_previous: bool,
        wait_drain: bool,
    ) -> Result<SpeechRecord> {
        let expanded = expand_inline_phonemes(text.trim());
        let clean = expanded.as_str();
        if clean.is_empty() {
            return Err(anyhow!("输入文本为空"));
        }
        let used_tags = extract_emotion_tags(clean);
        if !used_tags.is_empty() {
            let mut cfg = self.config.write().unwrap();
            for tag in used_tags {
                *cfg.emotion_usage.entry(tag).or_insert(0) += 1;
            }
            let _ = save_config(&cfg);
        }
        if interrupt_previous {
            self.interrupt();
        }

        let _guard = self.speak_lock.lock().await;
        self.cancel_speak.store(false, Ordering::Relaxed);
        if self.wait_send_delay().await {
            return Err(anyhow!("已取消延迟发送"));
        }
        let t0 = Instant::now();

        let (transport, voice_name) = {
            let cfg = self.config.read().unwrap();
            let vn = if !cfg.reference_name.is_empty() {
                cfg.reference_name.clone()
            } else if !cfg.reference_id.is_empty() {
                cfg.reference_id.clone()
            } else {
                "默认音色".into()
            };
            (cfg.tts_transport.clone(), vn)
        };
        let params = self.build_tts_params(clean, None, None);
        let pcm_rate = params.resolved_pcm_rate();
        let client = self.make_client();

        let mode_label = if transport == "ws" { "WS" } else { "HTTP" };
        let _ = self.events.send(EngineEvent::Status {
            text: format!("合成中 ({} / {})...", params.model, mode_label),
        });

        let (tx, mut rx) = mpsc::channel::<Vec<u8>>(32);
        let params_clone = params.clone();
        let transport_clone = transport.clone();
        let stream_task = tokio::spawn(async move {
            if transport_clone == "ws" {
                client.stream_tts_ws(&params_clone, tx).await
            } else {
                client.stream_tts_http(&params_clone, tx).await
            }
        });

        let mut leftover: Vec<u8> = Vec::new();
        let mut recorded_pcm: Vec<u8> = Vec::new();
        let mut first_logged = false;

        while let Some(chunk) = rx.recv().await {
            if self.cancel_speak.load(Ordering::Relaxed) {
                self.vmic.clear();
                break;
            }
            let mut data = if leftover.is_empty() {
                chunk
            } else {
                let mut combined = std::mem::take(&mut leftover);
                combined.extend_from_slice(&chunk);
                combined
            };
            if data.len() % 2 == 1 {
                leftover.push(data.pop().unwrap());
            }
            if !data.is_empty() {
                if !first_logged {
                    first_logged = true;
                    let ttfa = t0.elapsed().as_millis();
                    let _ = self.events.send(EngineEvent::Status {
                        text: format!("正在发送到虚拟麦克风 (首包 {ttfa}ms)..."),
                    });
                }
                recorded_pcm.extend_from_slice(&data);
                let vmic = Arc::clone(&self.vmic);
                tokio::task::spawn_blocking(move || {
                    vmic.write_pcm_s16(&data, pcm_rate, 1);
                })
                .await?;
            }
        }

        // Propagate API errors if any
        match stream_task.await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                let _ = self.events.send(EngineEvent::Status { text: "就绪".into() });
                return Err(e);
            }
            Err(e) => {
                let _ = self.events.send(EngineEvent::Status { text: "就绪".into() });
                return Err(anyhow!("TTS 任务异常: {e}"));
            }
        }

        if wait_drain && !self.cancel_speak.load(Ordering::Relaxed) {
            let vmic = Arc::clone(&self.vmic);
            tokio::task::spawn_blocking(move || vmic.wait_until_drained(60.0)).await?;
        }

        let rec_id = self.history_seq.fetch_add(1, Ordering::Relaxed) + 1;
        let has_audio = !self.cancel_speak.load(Ordering::Relaxed) && !recorded_pcm.is_empty();
        if has_audio {
            if let Ok(mut cache) = self.history_audio.lock() {
                if cache.len() >= 30 {
                    if let Some(&oldest_id) = cache.keys().min() {
                        cache.remove(&oldest_id);
                    }
                }
                cache.insert(rec_id, (recorded_pcm, pcm_rate));
            }
        }

        let rec = SpeechRecord {
            id: rec_id,
            timestamp: Local::now().format("%H:%M:%S").to_string(),
            text: clean.to_string(),
            source: source.to_string(),
            model: params.model,
            voice_name,
            elapsed_ms: t0.elapsed().as_millis() as u64,
            has_audio,
        };
        {
            let mut hist = self.history.write().unwrap();
            hist.push(rec.clone());
            if hist.len() > 200 {
                hist.remove(0);
            }
        }
        let _ = self.events.send(EngineEvent::History {
            record: rec.clone(),
        });
        let _ = self.events.send(EngineEvent::Status { text: "就绪".into() });
        Ok(rec)
    }

    /// Replay a previously generated speech clip directly from RAM (zero API credit, exact same audio).
    /// Falls back to re-synthesizing via `speak()` only if the clip was evicted from the cache.
    pub async fn replay_history(&self, id: u64, interrupt_previous: bool) -> Result<()> {
        let cached = self
            .history_audio
            .lock()
            .ok()
            .and_then(|c| c.get(&id).cloned());

        if let Some((pcm, pcm_rate)) = cached {
            if interrupt_previous {
                self.interrupt();
            }
            let _guard = self.speak_lock.lock().await;
            self.cancel_speak.store(false, Ordering::Relaxed);
            if self.wait_send_delay().await {
                return Ok(());
            }
            let _ = self.events.send(EngineEvent::Status {
                text: "正在重播已生成音频...".into(),
            });

            for chunk in pcm.chunks(8192) {
                if self.cancel_speak.load(Ordering::Relaxed) {
                    self.vmic.clear();
                    break;
                }
                let data = chunk.to_vec();
                let vmic = Arc::clone(&self.vmic);
                tokio::task::spawn_blocking(move || {
                    vmic.write_pcm_s16(&data, pcm_rate, 1);
                })
                .await?;
            }

            let _ = self.events.send(EngineEvent::Status { text: "就绪".into() });
            return Ok(());
        }

        // Fallback if evicted from the 30-clip RAM cache
        let fallback_text = {
            let hist = self.history.read().unwrap();
            hist.iter().find(|r| r.id == id).map(|r| r.text.clone())
        };
        if let Some(txt) = fallback_text {
            self.speak(&txt, "replay", interrupt_previous, false).await?;
            Ok(())
        } else {
            Err(anyhow!("未找到对应的历史音频记录"))
        }
    }

    /// Save an already-generated history clip's PCM audio into the persistent Favorites folder.
    pub fn add_favorite_from_history(&self, history_id: u64) -> Result<FavoriteClip> {
        let (pcm, pcm_rate) = self
            .history_audio
            .lock()
            .ok()
            .and_then(|c| c.get(&history_id).cloned())
            .ok_or_else(|| anyhow!("该条历史音频缓存已过期，请重新生成后再收藏"))?;

        let rec = {
            let hist = self.history.read().unwrap();
            hist.iter()
                .find(|r| r.id == history_id)
                .cloned()
                .ok_or_else(|| anyhow!("未找到对应的历史记录"))?
        };

        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let fav_id = format!("fav_{}_{}", now_ms, history_id);
        let duration_ms = ((pcm.len() as u64 / 2) * 1000) / (pcm_rate.max(1) as u64);

        let dir = favorites_dir();
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join(format!("{fav_id}.pcm")), &pcm)?;

        let clip = FavoriteClip {
            id: fav_id,
            text: rec.text,
            voice_name: rec.voice_name,
            model: rec.model,
            sample_rate: pcm_rate,
            duration_ms,
            created_at: Local::now().format("%m-%d %H:%M").to_string(),
        };

        {
            let mut favs = self.favorites.write().unwrap();
            favs.insert(0, clip.clone());
            save_favorites_index(&favs)?;
        }
        let _ = self.events.send(EngineEvent::FavoritesUpdated);
        Ok(clip)
    }

    /// Play a saved favorite audio clip directly from disk (zero API call, exact original audio).
    pub async fn play_favorite(&self, fav_id: &str, interrupt_previous: bool) -> Result<()> {
        let clip = {
            let favs = self.favorites.read().unwrap();
            favs.iter()
                .find(|f| f.id == fav_id)
                .cloned()
                .ok_or_else(|| anyhow!("未找到该收藏音频"))?
        };

        let pcm_path = favorites_dir().join(format!("{}.pcm", clip.id));
        let pcm = tokio::fs::read(&pcm_path)
            .await
            .map_err(|_| anyhow!("收藏音频文件不存在或已被移除"))?;

        if interrupt_previous {
            self.interrupt();
        }
        let _guard = self.speak_lock.lock().await;
        self.cancel_speak.store(false, Ordering::Relaxed);
        if self.wait_send_delay().await {
            return Ok(());
        }
        let _ = self.events.send(EngineEvent::Status {
            text: "正在播放收藏音频...".into(),
        });

        for chunk in pcm.chunks(8192) {
            if self.cancel_speak.load(Ordering::Relaxed) {
                self.vmic.clear();
                break;
            }
            let data = chunk.to_vec();
            let vmic = Arc::clone(&self.vmic);
            let sr = clip.sample_rate;
            tokio::task::spawn_blocking(move || {
                vmic.write_pcm_s16(&data, sr, 1);
            })
            .await?;
        }

        let _ = self.events.send(EngineEvent::Status { text: "就绪".into() });
        Ok(())
    }

    /// Delete a saved favorite clip and its PCM file from disk.
    pub fn delete_favorite(&self, fav_id: &str) -> Result<()> {
        let removed = {
            let mut favs = self.favorites.write().unwrap();
            let before = favs.len();
            favs.retain(|f| f.id != fav_id);
            let changed = favs.len() != before;
            if changed {
                save_favorites_index(&favs)?;
            }
            changed
        };
        if removed {
            let _ = std::fs::remove_file(favorites_dir().join(format!("{fav_id}.pcm")));
            let _ = self.events.send(EngineEvent::FavoritesUpdated);
        }
        Ok(())
    }

    /// Free headphone-only preview (never leaks into virtual microphone).
    pub async fn preview_model(&self, model: &VoiceModelInfo, wait_drain: bool) -> Result<String> {
        let my_gen = self.preview_gen.fetch_add(1, Ordering::Relaxed) + 1;
        self.cancel_preview.store(false, Ordering::Relaxed);
        self.vmic.clear_monitor();
        let client = self.make_client();

        let target = if !model.has_preview && !model.id.is_empty() {
            client.get_model(&model.id).await.unwrap_or_else(|_| model.clone())
        } else {
            model.clone()
        };

        if self.preview_gen.load(Ordering::Relaxed) != my_gen {
            return Ok("已切换试听".into());
        }

        let _ = self.events.send(EngineEvent::Preview {
            model_id: Some(target.id.clone()),
        });

        let rate = self.vmic.sample_rate;
        let ch = self.vmic.channels;

        // Try official sample audio URLs first (zero API credit, cached in RAM for instant replay)
        for sample in target.samples.iter().filter(|s| !s.audio.is_empty()) {
            if self.preview_gen.load(Ordering::Relaxed) != my_gen || self.cancel_preview.load(Ordering::Relaxed) {
                return Ok("已取消试听".into());
            }

            let cache_key = format!("{}@{}:{}", sample.audio, rate, ch);
            let cached_pcm = self.preview_cache.lock().unwrap().get(&cache_key).cloned();

            let pcm_opt = if let Some(pcm) = cached_pcm {
                Some(pcm)
            } else if let Ok(audio_bytes) = client.download_sample_audio(&sample.audio).await {
                if self.preview_gen.load(Ordering::Relaxed) != my_gen || self.cancel_preview.load(Ordering::Relaxed) {
                    return Ok("已取消试听".into());
                }
                match tokio::task::spawn_blocking(move || decode_audio_to_pcm_s16(&audio_bytes, rate, ch)).await {
                    Ok(Ok(pcm)) if !pcm.is_empty() => {
                        let mut cache = self.preview_cache.lock().unwrap();
                        if cache.len() >= 24 {
                            if let Some(k) = cache.keys().next().cloned() {
                                cache.remove(&k);
                            }
                        }
                        cache.insert(cache_key, pcm.clone());
                        Some(pcm)
                    }
                    _ => None,
                }
            } else {
                None
            };

            if let Some(pcm) = pcm_opt {
                if self.preview_gen.load(Ordering::Relaxed) != my_gen || self.cancel_preview.load(Ordering::Relaxed) {
                    return Ok("已取消试听".into());
                }
                let vmic = Arc::clone(&self.vmic);
                let _ = tokio::task::spawn_blocking(move || {
                    vmic.write_monitor_only_pcm_s16(&pcm, rate, ch);
                    if wait_drain {
                        vmic.wait_until_monitor_drained(45.0);
                    }
                })
                .await;
                if self.preview_gen.load(Ordering::Relaxed) == my_gen {
                    let _ = self.events.send(EngineEvent::Preview { model_id: None });
                }
                return Ok(if sample.text.is_empty() {
                    target.title
                } else {
                    sample.text.clone()
                });
            }
        }

        // Fallback: s3-pro-free -> monitor only
        let test_text = if !target.default_text.trim().is_empty() {
            target.default_text.trim().to_string()
        } else {
            format!("你好，这是 {} 的免费试听效果。", target.title)
        };
        let params = self.build_tts_params(&test_text, Some("s3-pro-free"), Some(&target.id));
        let pcm_rate = params.resolved_pcm_rate();
        let (tx, mut rx) = mpsc::channel::<Vec<u8>>(32);
        let p_clone = params.clone();
        let t = tokio::spawn(async move { client.stream_tts_http(&p_clone, tx).await });

        let mut leftover = Vec::new();
        while let Some(chunk) = rx.recv().await {
            if self.cancel_preview.load(Ordering::Relaxed) {
                self.vmic.clear_monitor();
                break;
            }
            let mut data = if leftover.is_empty() {
                chunk
            } else {
                let mut c = std::mem::take(&mut leftover);
                c.extend_from_slice(&chunk);
                c
            };
            if data.len() % 2 == 1 {
                leftover.push(data.pop().unwrap());
            }
            if !data.is_empty() {
                let vmic = Arc::clone(&self.vmic);
                tokio::task::spawn_blocking(move || {
                    vmic.write_monitor_only_pcm_s16(&data, pcm_rate, 1);
                })
                .await?;
            }
        }
        t.await??;
        if wait_drain && !self.cancel_preview.load(Ordering::Relaxed) {
            let vmic = Arc::clone(&self.vmic);
            tokio::task::spawn_blocking(move || vmic.wait_until_monitor_drained(45.0)).await?;
        }
        if self.preview_gen.load(Ordering::Relaxed) == my_gen {
            let _ = self.events.send(EngineEvent::Preview { model_id: None });
        }
        Ok(test_text)
    }

    // -------- Built-in STT (PTT & VAD) --------

    pub fn start_ptt(self: &Arc<Self>) -> bool {
        self.stop_vad();
        let target = self.config.read().unwrap().stt_source_target.clone();
        if !self.vmic.capture_start(16000, &target) {
            return false;
        }
        self.ptt_samples.lock().unwrap().clear();
        self.ptt_active.store(true, Ordering::Relaxed);

        let eng = Arc::clone(self);
        tokio::spawn(async move {
            while eng.ptt_active.load(Ordering::Relaxed) {
                let chunk = eng.vmic.capture_read_s16(4096);
                if !chunk.is_empty() {
                    eng.ptt_samples.lock().unwrap().extend_from_slice(&chunk);
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        });
        true
    }

    pub async fn stop_ptt_and_transcribe(self: &Arc<Self>) -> Result<ASRResult> {
        self.ptt_active.store(false, Ordering::Relaxed);
        tokio::time::sleep(Duration::from_millis(40)).await;
        let tail = self.vmic.capture_read_s16(16000);
        self.vmic.capture_stop();

        let mut samples = {
            let mut guard = self.ptt_samples.lock().unwrap();
            std::mem::take(&mut *guard)
        };
        samples.extend_from_slice(&tail);
        if samples.len() < 1600 {
            return Ok(ASRResult {
                text: String::new(),
                duration_ms: 0.0,
            });
        }

        let res = self.transcribe_samples(&samples).await?;
        let auto_send = self.config.read().unwrap().stt_auto_send;
        let _ = self.events.send(EngineEvent::Stt {
            text: res.text.clone(),
            auto_sent: auto_send && !res.text.is_empty(),
        });
        if auto_send && !res.text.is_empty() {
            let eng = Arc::clone(self);
            let txt = res.text.clone();
            tokio::spawn(async move {
                if let Err(e) = eng.speak(&txt, "stt", false, false).await {
                    let _ = eng.events.send(EngineEvent::Toast {
                        message: format!("TTS 失败: {e}"),
                        kind: "error".into(),
                    });
                }
            });
        }
        Ok(res)
    }

    pub fn start_vad(self: &Arc<Self>) -> bool {
        if self.vad_active.load(Ordering::Relaxed) {
            return true;
        }
        let target = self.config.read().unwrap().stt_source_target.clone();
        if !self.vmic.capture_start(16000, &target) {
            return false;
        }
        self.vad_active.store(true, Ordering::Relaxed);
        let eng = Arc::clone(self);

        tokio::spawn(async move {
            let mut in_speech = false;
            let mut speech_buf: Vec<i16> = Vec::new();
            let mut last_voice = Instant::now();

            while eng.vad_active.load(Ordering::Relaxed) {
                let chunk = eng.vmic.capture_read_s16(1600);
                if chunk.is_empty() {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    continue;
                }
                let rms = {
                    let sum: f64 = chunk
                        .iter()
                        .map(|&s| {
                            let n = (s as f64) / 32768.0;
                            n * n
                        })
                        .sum();
                    (sum / chunk.len() as f64).sqrt() as f32
                };
                let (thresh, silence_ms, min_ms, auto_send) = {
                    let c = eng.config.read().unwrap();
                    (c.vad_threshold, c.vad_silence_ms, c.vad_min_speech_ms, c.stt_auto_send)
                };

                if rms >= thresh {
                    if !in_speech {
                        in_speech = true;
                        speech_buf.clear();
                        let _ = eng.events.send(EngineEvent::Status {
                            text: "VAD 检测到人声，正在聆听...".into(),
                        });
                    }
                    last_voice = Instant::now();
                    speech_buf.extend_from_slice(&chunk);
                } else if in_speech {
                    speech_buf.extend_from_slice(&chunk);
                    if last_voice.elapsed().as_millis() >= silence_ms as u128 {
                        in_speech = false;
                        let captured = std::mem::take(&mut speech_buf);
                        let min_samples = (16000 * min_ms / 1000) as usize;
                        if captured.len() >= min_samples {
                            let eng2 = Arc::clone(&eng);
                            tokio::spawn(async move {
                                match eng2.transcribe_samples(&captured).await {
                                    Ok(res) if !res.text.is_empty() => {
                                        let _ = eng2.events.send(EngineEvent::Stt {
                                            text: res.text.clone(),
                                            auto_sent: auto_send,
                                        });
                                        if auto_send {
                                            let _ = eng2.speak(&res.text, "stt", false, false).await;
                                        }
                                    }
                                    Err(e) => {
                                        let _ = eng2.events.send(EngineEvent::Toast {
                                            message: format!("VAD ASR 失败: {e}"),
                                            kind: "error".into(),
                                        });
                                    }
                                    _ => {}
                                }
                            });
                        }
                    }
                }
            }
            eng.vmic.capture_stop();
        });
        true
    }

    pub fn stop_vad(&self) {
        if self.vad_active.swap(false, Ordering::Relaxed) {
            self.vmic.capture_stop();
        }
    }

    async fn transcribe_samples(&self, samples: &[i16]) -> Result<ASRResult> {
        let wav = encode_wav_s16(samples, 16000, 1);
        let (model, lang, diarize, events, fmt, keyterms) = {
            let c = self.config.read().unwrap();
            (
                c.asr_model.clone(),
                c.asr_language.clone(),
                c.asr_diarize,
                c.asr_tag_audio_events,
                c.asr_text_format.clone(),
                c.asr_keyterms.clone(),
            )
        };
        let client = self.make_client();
        client
            .transcribe_asr(wav, &model, &lang, diarize, events, &fmt, &keyterms)
            .await
    }

    // -------- WiVRn Integration --------

    pub fn wivrn_status(&self) -> WiVRnStatus {
        let nname = self.config.read().unwrap().node_name.clone();
        inspect_wivrn_status(&nname)
    }

    pub fn enable_wivrn_mode(&self) -> Vec<String> {
        let mut logs = Vec::new();
        let status = self.wivrn_status();

        {
            let mut cfg = self.config.write().unwrap();
            if let Some(src) = &status.wivrn_source {
                cfg.stt_source_target = src.name.clone();
                logs.push(format!("STT 输入已绑定至 WiVRn 头显麦: {}", src.name));
            } else {
                logs.push("未检测到 wivrn.source，STT 继续使用当前默认麦".into());
            }
            if cfg.wivrn_route_monitor_to_headset {
                if let Some(sink) = &status.wivrn_sink {
                    cfg.monitor_target = sink.name.clone();
                    self.vmic.set_monitor_target(&sink.name);
                    logs.push(format!("本地返听已路由至 WiVRn 头显耳机: {}", sink.name));
                }
            }
        }

        let auto_def = self.config.read().unwrap().wivrn_auto_default_mic;
        let vmic_name = self.config.read().unwrap().node_name.clone();
        if auto_def {
            let cur = get_default_source_id();
            let vmic_id = status
                .vmic_node
                .as_ref()
                .map(|n| n.id)
                .unwrap_or_else(|| self.vmic.node_id());
            if let Some(cid) = cur {
                if cid != vmic_id {
                    let mut prev = self.prev_default_source.lock().unwrap();
                    if prev.is_none() {
                        *prev = Some(cid);
                    }
                }
            }
            if vmic_id > 0 {
                let (_, msg) = set_default_source(vmic_id);
                logs.push(msg);
            }
        }

        for cap in &status.capture_streams {
            if cap.is_vr_app {
                let (_, msg) = link_vmic_to_capture_node(&vmic_name, &cap.name);
                logs.push(msg);
            }
        }

        self.wivrn_active.store(true, Ordering::Relaxed);
        logs
    }

    pub fn disable_wivrn_mode(&self) -> Vec<String> {
        let mut logs = Vec::new();
        if let Some(prev) = self.prev_default_source.lock().unwrap().take() {
            let (_, msg) = set_default_source(prev);
            logs.push(format!("恢复原默认麦: {msg}"));
        }
        {
            let mut cfg = self.config.write().unwrap();
            cfg.monitor_target.clear();
            cfg.stt_source_target.clear();
        }
        self.vmic.set_monitor_target("");
        self.wivrn_active.store(false, Ordering::Relaxed);
        logs.push("已退出 WiVRn 模式".into());
        logs
    }
}
