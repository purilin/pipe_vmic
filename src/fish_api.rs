use anyhow::{anyhow, Result};
use futures_util::{SinkExt, StreamExt};
use reqwest::multipart::{Form, Part};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const SUPPORTED_PCM_RATES: &[u32] = &[8000, 16000, 24000, 32000, 44100];

/// Legacy Fish Audio S1 uses `(tag)` syntax whereas S2/S3/Drama-3 use `[tag]`.
fn convert_brackets_to_s1_parens(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'[' {
            if let Some(rel_end) = text[i + 1..].find(']') {
                let inner = &text[i + 1..i + 1 + rel_end];
                if !inner.is_empty()
                    && inner.len() <= 32
                    && inner
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b' ' || b == b'-' || b == b'_')
                {
                    out.push('(');
                    out.push_str(inner);
                    out.push(')');
                    i = i + 1 + rel_end + 1;
                    continue;
                }
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

pub fn build_shared_http_client() -> Client {
    Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(90))
        .pool_idle_timeout(std::time::Duration::from_secs(90))
        .tcp_keepalive(std::time::Duration::from_secs(30))
        .tcp_nodelay(true)
        .build()
        .unwrap_or_else(|_| Client::new())
}

pub fn resolve_fish_pcm_rate(requested: u32) -> u32 {
    if SUPPORTED_PCM_RATES.contains(&requested) {
        requested
    } else {
        44100
    }
}

pub fn extract_model_id(raw: &str) -> String {
    let s = raw.trim().trim_end_matches('/');
    if let Some(pos) = s.find("/m/") {
        let rest = &s[pos + 3..];
        return rest.split(['/', '?', '#']).next().unwrap_or(s).to_string();
    }
    if let Some(pos) = s.find("/model/") {
        let rest = &s[pos + 7..];
        return rest.split(['/', '?', '#']).next().unwrap_or(s).to_string();
    }
    s.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceSample {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub task_id: String,
    #[serde(default)]
    pub audio: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceModelInfo {
    pub id: String,
    pub title: String,
    pub description: String,
    pub author: String,
    #[serde(default)]
    pub author_id: String,
    #[serde(default)]
    pub licensed: bool,
    pub languages: Vec<String>,
    pub tags: Vec<String>,
    pub task_count: u64,
    pub like_count: u64,
    pub mark_count: u64,
    pub visibility: String,
    pub cover_image: String,
    pub default_text: String,
    pub samples: Vec<VoiceSample>,
    pub has_preview: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ModelListFilter {
    pub title: String,
    pub tags: Vec<String>,
    pub self_only: bool,
    pub language: String,
    pub title_language: String,
    pub visibility: String,
    pub licensed: bool,
    pub author_id: String,
    pub sort_by: String,
    pub page_number: u32,
    pub page_size: u32,
}

impl VoiceModelInfo {
    fn from_json(v: &serde_json::Value) -> Self {
        let id = v.get("_id").or_else(|| v.get("id")).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let title = v.get("title").and_then(|x| x.as_str()).unwrap_or(&id).to_string();
        let description = v.get("description").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let author = v
            .get("author")
            .and_then(|a| a.get("nickname").or_else(|| a.get("name")))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let author_id = v
            .get("author")
            .and_then(|a| a.get("_id").or_else(|| a.get("id")))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let licensed = v.get("licensed").and_then(|x| x.as_bool()).unwrap_or(false);
        let languages = v
            .get("languages")
            .and_then(|x| x.as_array())
            .map(|arr| arr.iter().filter_map(|s| s.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let tags = v
            .get("tags")
            .and_then(|x| x.as_array())
            .map(|arr| arr.iter().filter_map(|s| s.as_str().map(String::from)).collect())
            .unwrap_or_default();
        let samples: Vec<VoiceSample> = v
            .get("samples")
            .and_then(|x| x.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| serde_json::from_value::<VoiceSample>(item.clone()).ok())
                    .collect()
            })
            .unwrap_or_default();
        let has_preview = samples.iter().any(|s| !s.audio.is_empty());

        Self {
            id,
            title,
            description,
            author,
            author_id,
            licensed,
            languages,
            tags,
            task_count: v.get("task_count").and_then(|x| x.as_u64()).unwrap_or(0),
            like_count: v.get("like_count").and_then(|x| x.as_u64()).unwrap_or(0),
            mark_count: v.get("mark_count").and_then(|x| x.as_u64()).unwrap_or(0),
            visibility: v.get("visibility").and_then(|x| x.as_str()).unwrap_or("public").to_string(),
            cover_image: v.get("cover_image").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            default_text: v.get("default_text").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            samples,
            has_preview,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TTSRequestParams {
    pub text: String,
    pub model: String,
    pub reference_id: String,
    pub sample_rate: u32,
    pub latency: String,
    pub speed: f32,
    pub volume: f32,
    pub temperature: f32,
    pub top_p: f32,
    pub chunk_length: u32,
    pub normalize: bool,
    pub language: String,
    pub repetition_penalty: f32,
    pub condition_on_previous_chunks: bool,
    pub quality_guard: bool,
}

impl TTSRequestParams {
    pub fn resolved_pcm_rate(&self) -> u32 {
        resolve_fish_pcm_rate(self.sample_rate)
    }

    pub fn to_json_payload(&self) -> serde_json::Value {
        let mut map = serde_json::Map::new();
        let effective_text = if self.model == "s1" {
            convert_brackets_to_s1_parens(&self.text)
        } else {
            self.text.clone()
        };
        map.insert("text".into(), serde_json::json!(effective_text));
        map.insert("format".into(), serde_json::json!("pcm"));
        map.insert("sample_rate".into(), serde_json::json!(self.resolved_pcm_rate()));
        map.insert("latency".into(), serde_json::json!(self.latency));
        map.insert("chunk_length".into(), serde_json::json!(self.chunk_length.clamp(100, 300)));
        map.insert("normalize".into(), serde_json::json!(self.normalize));
        map.insert("temperature".into(), serde_json::json!(self.temperature.clamp(0.1, 1.0)));
        map.insert("top_p".into(), serde_json::json!(self.top_p.clamp(0.1, 1.0)));
        map.insert(
            "prosody".into(),
            serde_json::json!({
                "speed": self.speed.clamp(0.5, 2.0),
                "volume": self.volume.clamp(-20.0, 20.0)
            }),
        );
        if !self.reference_id.trim().is_empty() {
            map.insert("reference_id".into(), serde_json::json!(self.reference_id.trim()));
        }
        if !self.language.trim().is_empty() {
            map.insert("language".into(), serde_json::json!(self.language.trim()));
        }
        if matches!(self.model.as_str(), "s3-pro" | "s3-pro-free" | "drama-3") {
            map.insert("repetition_penalty".into(), serde_json::json!(self.repetition_penalty));
            map.insert(
                "condition_on_previous_chunks".into(),
                serde_json::json!(self.condition_on_previous_chunks),
            );
            map.insert("quality_guard".into(), serde_json::json!(self.quality_guard));
        }
        serde_json::Value::Object(map)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ASRResult {
    pub text: String,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreditInfo {
    pub credit: String,
    pub user_id: String,
}

#[derive(Clone)]
pub struct FishAudioClient {
    api_key: String,
    api_base: String,
    http: Client,
}

impl FishAudioClient {
    pub fn new(api_key: String, api_base: String) -> Self {
        Self::with_http(api_key, api_base, build_shared_http_client())
    }

    pub fn with_http(api_key: String, api_base: String, http: Client) -> Self {
        Self {
            api_key,
            api_base: api_base.trim_end_matches('/').to_string(),
            http,
        }
    }

    fn require_key(&self) -> Result<&str> {
        if self.api_key.trim().is_empty() {
            return Err(anyhow!(
                "尚未配置 Fish Audio API Key，请在「设置」页或 `pipe-vmic config set api_key <KEY>` 中填写。"
            ));
        }
        Ok(self.api_key.trim())
    }

    pub async fn stream_tts_http(&self, params: &TTSRequestParams, tx: mpsc::Sender<Vec<u8>>) -> Result<()> {
        let key = self.require_key()?;
        let url = format!("{}/v1/tts", self.api_base);
        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Bearer {key}"))
            .header("model", &params.model)
            .header("Content-Type", "application/json")
            .json(&params.to_json_payload())
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("Fish Audio TTS 请求失败 (HTTP {}): {}", status.as_u16(), body));
        }

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk?;
            if !bytes.is_empty() && tx.send(bytes.to_vec()).await.is_err() {
                break;
            }
        }
        Ok(())
    }

    pub async fn stream_tts_ws(&self, params: &TTSRequestParams, tx: mpsc::Sender<Vec<u8>>) -> Result<()> {
        let key = self.require_key()?;
        let ws_base = self
            .api_base
            .replace("https://", "wss://")
            .replace("http://", "ws://");
        let ws_url = format!("{ws_base}/v1/tts/live");

        let mut req = ws_url.into_client_request()?;
        req.headers_mut()
            .insert("Authorization", format!("Bearer {key}").parse()?);
        req.headers_mut().insert("model", params.model.parse()?);

        let (mut ws, _) = tokio_tungstenite::connect_async(req).await?;

        let mut start_req = params.to_json_payload();
        if let Some(obj) = start_req.as_object_mut() {
            obj.insert("text".into(), serde_json::json!(""));
        }
        let start_msg = serde_json::json!({ "event": "start", "request": start_req });
        let text_msg = serde_json::json!({ "event": "text", "text": format!("{} ", params.text) });
        let flush_msg = serde_json::json!({ "event": "flush" });
        let stop_msg = serde_json::json!({ "event": "stop" });

        for msg in [start_msg, text_msg, flush_msg, stop_msg] {
            let packed = rmp_serde::to_vec_named(&msg)?;
            ws.send(Message::Binary(packed)).await?;
        }

        while let Some(frame) = ws.next().await {
            match frame? {
                Message::Binary(bin) => {
                    let val: rmpv::Value = rmpv::decode::read_value(&mut std::io::Cursor::new(&bin))?;
                    if let Some(entries) = val.as_map() {
                        let mut ev = "";
                        let mut audio_bytes: Option<&[u8]> = None;
                        let mut err_msg = String::new();
                        for (k, v) in entries {
                            if let Some(ks) = k.as_str() {
                                match ks {
                                    "event" => ev = v.as_str().unwrap_or(""),
                                    "audio" => audio_bytes = v.as_slice(),
                                    "message" | "error" => {
                                        if let Some(s) = v.as_str() {
                                            err_msg = s.to_string();
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                        if ev == "audio" {
                            if let Some(ab) = audio_bytes {
                                if !ab.is_empty() && tx.send(ab.to_vec()).await.is_err() {
                                    break;
                                }
                            }
                        } else if ev == "finish" {
                            break;
                        } else if ev == "error" {
                            return Err(anyhow!("Fish Audio WS TTS 错误: {err_msg}"));
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn transcribe_asr(
        &self,
        wav_bytes: Vec<u8>,
        model: &str,
        language: &str,
        diarize: bool,
        tag_audio_events: bool,
        text_format: &str,
        keyterms: &[String],
    ) -> Result<ASRResult> {
        let key = self.require_key()?;
        let url = format!("{}/v1/asr", self.api_base);

        let part = Part::bytes(wav_bytes)
            .file_name("speech.wav")
            .mime_str("audio/wav")?;
        let mut form = Form::new()
            .part("audio", part)
            .text("ignore_timestamps", "true")
            .text("diarize", if diarize { "true" } else { "false" })
            .text("tag_audio_events", if tag_audio_events { "true" } else { "false" })
            .text("text_format", text_format.to_string());

        if !language.trim().is_empty() {
            form = form.text("language", language.trim().to_string());
        }
        for kt in keyterms {
            if !kt.trim().is_empty() {
                form = form.text("keyterms", kt.trim().to_string());
            }
        }

        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Bearer {key}"))
            .header("model", model.to_lowercase())
            .multipart(form)
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("Fish Audio ASR 失败 (HTTP {}): {}", status.as_u16(), body));
        }

        let v: serde_json::Value = resp.json().await?;
        Ok(ASRResult {
            text: v.get("text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string(),
            duration_ms: v.get("duration").and_then(|x| x.as_f64()).unwrap_or(0.0),
        })
    }

    pub async fn list_models(
        &self,
        title: &str,
        self_only: bool,
        language: &str,
        sort_by: &str,
        page_number: u32,
        page_size: u32,
    ) -> Result<(u64, Vec<VoiceModelInfo>)> {
        self.list_models_filtered(&ModelListFilter {
            title: title.to_string(),
            self_only,
            language: language.to_string(),
            sort_by: sort_by.to_string(),
            page_number,
            page_size,
            ..Default::default()
        })
        .await
    }

    pub async fn list_models_filtered(
        &self,
        filter: &ModelListFilter,
    ) -> Result<(u64, Vec<VoiceModelInfo>)> {
        let key = self.require_key()?;
        let sort = if filter.sort_by.trim().is_empty() {
            "score"
        } else {
            filter.sort_by.trim()
        };
        let mut qs: Vec<(&str, String)> = vec![
            ("page_number", filter.page_number.max(1).to_string()),
            ("page_size", filter.page_size.clamp(1, 100).to_string()),
            ("sort_by", sort.to_string()),
        ];
        if !filter.title.trim().is_empty() {
            qs.push(("title", filter.title.trim().to_string()));
        }
        for t in &filter.tags {
            let clean = t.trim();
            if !clean.is_empty() {
                qs.push(("tag", clean.to_string()));
            }
        }
        if filter.self_only {
            qs.push(("self", "true".into()));
            if !filter.visibility.trim().is_empty() {
                qs.push(("visibility", filter.visibility.trim().to_string()));
            }
        } else {
            if filter.licensed {
                qs.push(("licensed", "true".into()));
            }
            if !filter.author_id.trim().is_empty() {
                qs.push(("author_id", filter.author_id.trim().to_string()));
            }
        }
        if !filter.language.trim().is_empty() {
            for lang in filter.language.split(',') {
                let clean = lang.trim();
                if !clean.is_empty() {
                    qs.push(("language", clean.to_string()));
                }
            }
        }
        if !filter.title_language.trim().is_empty() {
            for lang in filter.title_language.split(',') {
                let clean = lang.trim();
                if !clean.is_empty() {
                    qs.push(("title_language", clean.to_string()));
                }
            }
        }

        let url = format!("{}/model", self.api_base);
        let resp = self
            .http
            .get(&url)
            .header("Authorization", format!("Bearer {key}"))
            .query(&qs)
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("查询音色库失败 (HTTP {}): {}", status.as_u16(), body));
        }

        let v: serde_json::Value = resp.json().await?;
        let total = v.get("total").and_then(|x| x.as_u64()).unwrap_or(0);
        let items = v
            .get("items")
            .and_then(|x| x.as_array())
            .map(|arr| arr.iter().map(VoiceModelInfo::from_json).collect())
            .unwrap_or_default();
        Ok((total, items))
    }

    pub async fn get_model(&self, model_id: &str) -> Result<VoiceModelInfo> {
        let key = self.require_key()?;
        let mid = extract_model_id(model_id);
        let url = format!("{}/model/{}", self.api_base, urlencoding::encode(&mid));
        let resp = self
            .http
            .get(&url)
            .header("Authorization", format!("Bearer {key}"))
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("获取音色详情失败 (HTTP {}): {}", status.as_u16(), body));
        }
        let v: serde_json::Value = resp.json().await?;
        Ok(VoiceModelInfo::from_json(&v))
    }

    pub async fn create_voice_model(
        &self,
        title: &str,
        description: &str,
        visibility: &str,
        files: Vec<(String, Vec<u8>)>,
    ) -> Result<VoiceModelInfo> {
        let key = self.require_key()?;
        let url = format!("{}/model", self.api_base);
        let mut form = Form::new()
            .text("type", "tts")
            .text("train_mode", "fast")
            .text("title", title.to_string())
            .text("description", description.to_string())
            .text("visibility", visibility.to_string())
            .text("enhance_audio_quality", "true");

        for (fname, bytes) in files {
            let p = Part::bytes(bytes).file_name(fname);
            form = form.part("voices", p);
        }

        let resp = self
            .http
            .post(&url)
            .header("Authorization", format!("Bearer {key}"))
            .multipart(form)
            .send()
            .await?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("创建克隆音色失败 (HTTP {}): {}", status.as_u16(), body));
        }
        let v: serde_json::Value = resp.json().await?;
        Ok(VoiceModelInfo::from_json(&v))
    }

    pub async fn delete_voice_model(&self, model_id: &str) -> Result<()> {
        let key = self.require_key()?;
        let url = format!("{}/model/{}", self.api_base, urlencoding::encode(model_id));
        let resp = self
            .http
            .delete(&url)
            .header("Authorization", format!("Bearer {key}"))
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("删除音色失败 (HTTP {}): {}", status.as_u16(), body));
        }
        Ok(())
    }

    pub async fn download_sample_audio(&self, audio_url: &str) -> Result<Vec<u8>> {
        let url = if audio_url.starts_with("http://") || audio_url.starts_with("https://") {
            audio_url.to_string()
        } else {
            format!("https://public-platform.r2.fish.audio/{}", audio_url.trim_start_matches('/'))
        };
        let resp = self.http.get(&url).send().await?;
        if !resp.status().is_success() {
            return Err(anyhow!("下载官方试听样本失败 (HTTP {})", resp.status().as_u16()));
        }
        Ok(resp.bytes().await?.to_vec())
    }

    pub async fn get_api_credit(&self) -> Result<CreditInfo> {
        let key = self.require_key()?;
        let url = format!("{}/wallet/self/api-credit", self.api_base);
        let resp = self
            .http
            .get(&url)
            .header("Authorization", format!("Bearer {key}"))
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(anyhow!("查询 API 余额失败 (HTTP {}): {}", status.as_u16(), body));
        }
        let v: serde_json::Value = resp.json().await?;
        let credit = v
            .get("credit")
            .map(|c| {
                if let Some(s) = c.as_str() {
                    s.to_string()
                } else {
                    c.to_string()
                }
            })
            .unwrap_or_else(|| "0".into());
        let user_id = v.get("user_id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        Ok(CreditInfo { credit, user_id })
    }
}

#[allow(dead_code)]
fn _unused_helpers(_: &HashMap<String, String>, _: &Path) {}
