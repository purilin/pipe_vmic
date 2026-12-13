use anyhow::Result;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Multipart, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse, Json};
use axum::routing::{delete, get, post};
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::CorsLayer;

use crate::config::AppConfig;
use crate::engine::{EngineEvent, FishVMicEngine};
use crate::fish_api::{ModelListFilter, VoiceModelInfo};
use crate::wivrn::{disconnect_all_mixer_links, inspect_mixer_status, link_vmic_to_capture_node, set_default_source, set_mixer_link};

const INDEX_HTML: &str = include_str!("../web/dist/index.html");

#[derive(Deserialize)]
struct SpeakReq {
    text: String,
    #[serde(default = "default_kb")]
    source: String,
    #[serde(default)]
    interrupt: bool,
}
fn default_kb() -> String { "keyboard".into() }

#[derive(Deserialize)]
struct ToggleReq {
    enabled: bool,
}

#[derive(Deserialize)]
struct ModelsQuery {
    #[serde(default)]
    title: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    self_only: bool,
    #[serde(default)]
    language: String,
    #[serde(default)]
    title_language: String,
    #[serde(default)]
    visibility: String,
    #[serde(default)]
    licensed: bool,
    #[serde(default)]
    author_id: String,
    #[serde(default = "default_sort")]
    sort_by: String,
    #[serde(default = "default_page")]
    page: u32,
}
fn default_sort() -> String { "task_count".into() }
fn default_page() -> u32 { 1 }

#[derive(Deserialize)]
struct ImportReq {
    target: String,
}

#[derive(Deserialize)]
struct LinkReq {
    capture_name: String,
}

#[derive(Deserialize)]
struct MixerLinkReq {
    node_id: u32,
    #[serde(default)]
    category: String,
    connect: bool,
}

#[derive(Serialize)]
struct ApiErr {
    error: String,
}

fn err_resp(e: impl ToString) -> (StatusCode, Json<ApiErr>) {
    (
        StatusCode::BAD_REQUEST,
        Json(ApiErr {
            error: e.to_string(),
        }),
    )
}

#[derive(Deserialize)]
struct IndexQuery {
    #[serde(default)]
    mode: String,
}

pub async fn run_web_server(
    engine: Arc<FishVMicEngine>,
    port: u16,
    open_browser: bool,
    overlay_only: bool,
) -> Result<()> {
    let app = Router::new()
        .route("/", get(move |q: Query<IndexQuery>| serve_index(q, overlay_only)))
        .route("/ws", get(ws_handler))
        .route("/api/config", get(get_config).post(post_config))
        .route("/api/history", get(get_history))
        .route("/api/history/replay", post(post_replay_history))
        .route("/api/favorites", get(get_favorites).post(post_add_favorite))
        .route("/api/favorites/play", post(post_play_favorite))
        .route("/api/favorites/:id", delete(delete_favorite))
        .route("/api/ai/generate", post(post_ai_generate))
        .route("/api/speak", post(post_speak))
        .route("/api/interrupt", post(post_interrupt))
        .route("/api/test-mic", post(post_test_mic))
        .route("/api/mute", post(post_mute))
        .route("/api/ptt/start", post(post_ptt_start))
        .route("/api/ptt/stop", post(post_ptt_stop))
        .route("/api/vad", post(post_vad))
        .route("/api/credit", get(get_credit))
        .route("/api/models", get(get_models))
        .route("/api/models/import", post(post_import_model))
        .route("/api/models/preview", post(post_preview_model))
        .route("/api/models/preview/stop", post(post_stop_preview))
        .route("/api/models/clone", post(post_clone_model))
        .route("/api/models/:id", delete(delete_model))
        .route("/api/wivrn/status", get(get_wivrn_status))
        .route("/api/wivrn/toggle", post(post_wivrn_toggle))
        .route("/api/wivrn/default-mic", post(post_default_mic))
        .route("/api/wivrn/link", post(post_wivrn_link))
        .route("/api/mixer/status", get(get_mixer_status))
        .route("/api/mixer/link", post(post_mixer_link))
        .route("/api/mixer/disconnect-all", post(post_mixer_disconnect_all))
        .layer(CorsLayer::permissive())
        .with_state(engine);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let url = format!("http://{addr}");
    if overlay_only {
        println!("◆ FishAudio PipeWire Virtual Mic 本地 API（仅 Overlay 模式）已启动: {url}");
    } else {
        println!("◆ FishAudio PipeWire Virtual Mic Web UI 已启动: {url}");
    }
    println!("  虚拟麦克风节点已开启持久化（服务重启不断线），按 Ctrl+C 退出。");

    if open_browser {
        let u = url.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            let _ = std::process::Command::new("xdg-open").arg(&u).spawn();
        });
    }

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn serve_index(Query(q): Query<IndexQuery>, overlay_only: bool) -> impl IntoResponse {
    if overlay_only && q.mode != "overlay" {
        return (
            StatusCode::FORBIDDEN,
            Html(
                "<!doctype html><html><body style='background:#09090b;color:#e4e4e7;font-family:sans-serif;padding:32px'>                 <h3>pipe-vmic Web UI 未启用</h3>                 <p>当前服务以 <code>--overlay-only</code> 模式运行，仅提供本地 API 与 Wayland Overlay。</p>                 <p>如需完整 Web UI，请在 Nix 中设置 <code>services.pipe-vmic.webUi.enable = true;</code> 或手动运行 <code>pipe-vmic web</code>。</p>                 </body></html>",
            ),
        );
    }
    (StatusCode::OK, Html(INDEX_HTML))
}

async fn ws_handler(ws: WebSocketUpgrade, State(engine): State<Arc<FishVMicEngine>>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, engine))
}

async fn handle_ws(socket: WebSocket, engine: Arc<FishVMicEngine>) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = engine.events.subscribe();

    let mut ticker = tokio::time::interval(Duration::from_millis(33)); // 30fps active, 4fps silent idle
    let mut idle_ticks: u32 = 0;
    let mut last_flags: (u32, bool, bool, bool, bool) = (0, false, false, false, false);
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                let out_lvl = engine.vmic.output_level();
                let in_lvl = engine.vmic.capture_level();
                let node_id = engine.vmic.node_id();
                let muted = engine.is_muted();
                let ptt = engine.is_ptt_active();
                let vad = engine.is_vad_active();
                let wivrn = engine.is_wivrn_active();
                let flags = (node_id, muted, ptt, vad, wivrn);

                let active = out_lvl > 0.001 || in_lvl > 0.001 || ptt || vad || flags != last_flags;
                if !active {
                    idle_ticks += 1;
                    if idle_ticks > 3 && idle_ticks % 8 != 0 {
                        continue;
                    }
                } else {
                    idle_ticks = 0;
                    last_flags = flags;
                }

                let payload = serde_json::json!({
                    "type": "meter",
                    "out": out_lvl,
                    "in": in_lvl,
                    "node_id": node_id,
                    "state": engine.vmic.state(),
                    "muted": muted,
                    "ptt": ptt,
                    "vad": vad,
                    "wivrn": wivrn,
                });
                if sender.send(Message::Text(payload.to_string())).await.is_err() {
                    break;
                }
            }
            ev = rx.recv() => {
                if let Ok(event) = ev {
                    if let Ok(txt) = serde_json::to_string(&event) {
                        if sender.send(Message::Text(txt)).await.is_err() {
                            break;
                        }
                    }
                }
            }
            msg = receiver.next() => {
                match msg {
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }
}

async fn get_config(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let cfg = engine.get_config();
    let has_key = !cfg.resolved_api_key().is_empty();
    let has_ai_key = !cfg.resolved_ai_api_key().is_empty();
    Json(serde_json::json!({
        "config": cfg,
        "has_api_key": has_key,
        "has_ai_key": has_ai_key,
        "config_path": crate::config::config_path(),
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

async fn post_config(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(cfg): Json<AppConfig>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    engine.update_config(cfg).map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
struct ReplayHistoryReq {
    id: u64,
    #[serde(default = "default_replay_interrupt")]
    interrupt: bool,
}

fn default_replay_interrupt() -> bool {
    true
}

async fn get_history(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let items = engine.history.read().unwrap().clone();
    Json(serde_json::json!({ "items": items }))
}

async fn post_replay_history(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<ReplayHistoryReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let eng = Arc::clone(&engine);
    tokio::spawn(async move {
        if let Err(e) = eng.replay_history(req.id, req.interrupt).await {
            let _ = eng.events.send(EngineEvent::Toast {
                message: e.to_string(),
                kind: "error".into(),
            });
        }
    });
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AddFavoriteReq {
    history_id: u64,
}

#[derive(Deserialize)]
struct PlayFavoriteReq {
    id: String,
    #[serde(default = "default_replay_interrupt")]
    interrupt: bool,
}

async fn get_favorites(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let items = engine.favorites.read().unwrap().clone();
    Json(serde_json::json!({ "items": items }))
}

async fn post_add_favorite(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<AddFavoriteReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let item = engine
        .add_favorite_from_history(req.history_id)
        .map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "item": item })))
}

async fn post_play_favorite(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<PlayFavoriteReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let eng = Arc::clone(&engine);
    tokio::spawn(async move {
        if let Err(e) = eng.play_favorite(&req.id, req.interrupt).await {
            let _ = eng.events.send(EngineEvent::Toast {
                message: e.to_string(),
                kind: "error".into(),
            });
        }
    });
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn delete_favorite(
    State(engine): State<Arc<FishVMicEngine>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    engine.delete_favorite(&id).map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
struct AiGenerateReq {
    #[serde(default)]
    instruction: String,
    #[serde(default)]
    current_text: String,
    #[serde(default)]
    style_id: Option<String>,
    #[serde(default = "default_ai_gen_mode")]
    mode: String,
}

fn default_ai_gen_mode() -> String {
    "generate".into()
}

async fn post_ai_generate(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<AiGenerateReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let (text, style_name, model) = engine
        .ai_generate(
            &req.instruction,
            &req.current_text,
            req.style_id.as_deref(),
            &req.mode,
        )
        .await
        .map_err(err_resp)?;
    Ok(Json(serde_json::json!({
        "text": text,
        "style_name": style_name,
        "model": model,
    })))
}

async fn post_speak(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<SpeakReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let eng = Arc::clone(&engine);
    tokio::spawn(async move {
        if let Err(e) = eng.speak(&req.text, &req.source, req.interrupt, false).await {
            let _ = eng.events.send(EngineEvent::Toast {
                message: e.to_string(),
                kind: "error".into(),
            });
        }
    });
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn post_interrupt(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    engine.interrupt();
    Json(serde_json::json!({ "ok": true }))
}

async fn post_test_mic(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    engine.play_test_tone(0.7, false);
    Json(serde_json::json!({ "ok": true }))
}

async fn post_mute(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<ToggleReq>,
) -> Json<serde_json::Value> {
    engine.set_muted(req.enabled);
    Json(serde_json::json!({ "muted": req.enabled }))
}

async fn post_ptt_start(
    State(engine): State<Arc<FishVMicEngine>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    if engine.start_ptt() {
        Ok(Json(serde_json::json!({ "ok": true })))
    } else {
        Err(err_resp("无法打开 PipeWire 录音流，请检查麦克风设备"))
    }
}

async fn post_ptt_stop(
    State(engine): State<Arc<FishVMicEngine>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let res = engine.stop_ptt_and_transcribe().await.map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "text": res.text, "duration_ms": res.duration_ms })))
}

async fn post_vad(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<ToggleReq>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    if req.enabled {
        if !engine.start_vad() {
            return Err(err_resp("无法启动 VAD 录音流"));
        }
    } else {
        engine.stop_vad();
    }
    Ok(Json(serde_json::json!({ "vad": engine.is_vad_active() })))
}

async fn get_credit(
    State(engine): State<Arc<FishVMicEngine>>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let c = engine.make_client().get_api_credit().await.map_err(err_resp)?;
    Ok(Json(serde_json::json!(c)))
}

async fn get_models(
    State(engine): State<Arc<FishVMicEngine>>,
    Query(q): Query<ModelsQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    let tags: Vec<String> = q
        .tag
        .split(',')
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    let filter = ModelListFilter {
        title: q.title,
        tags,
        self_only: q.self_only,
        language: q.language,
        title_language: q.title_language,
        visibility: q.visibility,
        licensed: q.licensed,
        author_id: q.author_id,
        sort_by: q.sort_by,
        page_number: q.page,
        page_size: 24,
    };
    let (total, items) = engine
        .make_client()
        .list_models_filtered(&filter)
        .await
        .map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "total": total, "items": items })))
}

async fn post_import_model(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<ImportReq>,
) -> Result<Json<VoiceModelInfo>, (StatusCode, Json<ApiErr>)> {
    let m = engine.make_client().get_model(&req.target).await.map_err(err_resp)?;
    Ok(Json(m))
}

async fn post_preview_model(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(model): Json<VoiceModelInfo>,
) -> Json<serde_json::Value> {
    let eng = Arc::clone(&engine);
    tokio::spawn(async move {
        if let Err(e) = eng.preview_model(&model, true).await {
            let _ = eng.events.send(EngineEvent::Preview { model_id: None });
            let _ = eng.events.send(EngineEvent::Toast {
                message: format!("试听失败: {e}"),
                kind: "error".into(),
            });
        }
    });
    Json(serde_json::json!({ "ok": true }))
}

async fn post_stop_preview(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    engine.stop_preview();
    Json(serde_json::json!({ "ok": true }))
}

async fn post_clone_model(
    State(engine): State<Arc<FishVMicEngine>>,
    mut multipart: Multipart,
) -> Result<Json<VoiceModelInfo>, (StatusCode, Json<ApiErr>)> {
    let mut title = String::new();
    let mut description = String::new();
    let mut visibility = "private".to_string();
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();

    while let Some(field) = multipart.next_field().await.map_err(err_resp)? {
        let name = field.name().unwrap_or("").to_string();
        match name.as_str() {
            "title" => title = field.text().await.map_err(err_resp)?,
            "description" => description = field.text().await.map_err(err_resp)?,
            "visibility" => visibility = field.text().await.map_err(err_resp)?,
            "voices" => {
                let fname = field.file_name().unwrap_or("sample.wav").to_string();
                let bytes = field.bytes().await.map_err(err_resp)?.to_vec();
                if !bytes.is_empty() {
                    files.push((fname, bytes));
                }
            }
            _ => {}
        }
    }
    if title.trim().is_empty() || files.is_empty() {
        return Err(err_resp("请填写音色名称并上传至少一个参考音频文件"));
    }
    let m = engine
        .make_client()
        .create_voice_model(title.trim(), description.trim(), &visibility, files)
        .await
        .map_err(err_resp)?;
    Ok(Json(m))
}

async fn delete_model(
    State(engine): State<Arc<FishVMicEngine>>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<ApiErr>)> {
    engine
        .make_client()
        .delete_voice_model(&id)
        .await
        .map_err(err_resp)?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn get_wivrn_status(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let st = engine.wivrn_status();
    Json(serde_json::json!({
        "active": engine.is_wivrn_active(),
        "status": st,
    }))
}

async fn post_wivrn_toggle(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<ToggleReq>,
) -> Json<serde_json::Value> {
    let logs = if req.enabled {
        engine.enable_wivrn_mode()
    } else {
        engine.disable_wivrn_mode()
    };
    Json(serde_json::json!({ "active": engine.is_wivrn_active(), "logs": logs }))
}

async fn post_default_mic(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let nid = engine.vmic.node_id();
    let (ok, msg) = if nid > 0 {
        set_default_source(nid)
    } else {
        (false, "虚拟麦节点尚未就绪".into())
    };
    Json(serde_json::json!({ "ok": ok, "message": msg }))
}

async fn post_wivrn_link(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<LinkReq>,
) -> Json<serde_json::Value> {
    let nname = engine.get_config().node_name;
    let (ok, msg) = link_vmic_to_capture_node(&nname, &req.capture_name);
    Json(serde_json::json!({ "ok": ok, "message": msg }))
}

async fn get_mixer_status(State(engine): State<Arc<FishVMicEngine>>) -> Json<serde_json::Value> {
    let nname = engine.get_config().node_name;
    let st = inspect_mixer_status(&nname);
    Json(serde_json::json!(st))
}

async fn post_mixer_link(
    State(engine): State<Arc<FishVMicEngine>>,
    Json(req): Json<MixerLinkReq>,
) -> Json<serde_json::Value> {
    let nname = engine.get_config().node_name;
    let (ok, msg) = set_mixer_link(&nname, req.node_id, &req.category, req.connect);
    let st = inspect_mixer_status(&nname);
    Json(serde_json::json!({ "ok": ok, "message": msg, "status": st }))
}

async fn post_mixer_disconnect_all(
    State(engine): State<Arc<FishVMicEngine>>,
) -> Json<serde_json::Value> {
    let nname = engine.get_config().node_name;
    let (ok, msg) = disconnect_all_mixer_links(&nname);
    let st = inspect_mixer_status(&nname);
    Json(serde_json::json!({ "ok": ok, "message": msg, "status": st }))
}
