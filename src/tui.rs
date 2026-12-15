use anyhow::Result;
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use crossterm::terminal::{
    disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen,
};
use crossterm::ExecutableCommand;
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Clear, List, ListItem, ListState, Paragraph, Wrap};
use ratatui::{Frame, Terminal};
use std::io::stdout;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::config::TTS_MODELS;
use crate::engine::{EngineEvent, FishVMicEngine};
use crate::fish_api::VoiceModelInfo;

const SLASH_COMMANDS: &[(&str, &str)] = &[
    ("/voice", "打开音色库弹窗（Space 免费耳机试听 · Enter 切换）"),
    ("/p", "插入中文注音: /p hang2（也可在句中直接写 @hang2）"),
    ("/tag", "插入语气标签: /tag laugh | whisper | sigh | excited | sad | calm"),
    ("/model", "快速切换 Fish Audio TTS 模型"),
    ("/preset", "切换已保存的角色预设"),
    ("/import", "导入 Fish Audio 网页链接或 ID: /import <URL|ID>"),
    ("/rec", "开始 / 停止语音转文字录音 (Ctrl+R)"),
    ("/vad", "开关免提自动语音识别 (VAD)"),
    ("/test", "发送免费测试提示音到虚拟麦"),
    ("/wivrn", "开关 WiVRn VR 路由模式"),
    ("/monitor", "开关本地耳机返听"),
    ("/delay", "设置发送延迟秒数: /delay 1.5（设为 0 关闭）"),
    ("/mute", "开关虚拟麦静音"),
    ("/credit", "查询 Fish Audio API 余额"),
    ("/stop", "打断当前播报与试听 (Esc)"),
    ("/clear", "清空对话记录"),
    ("/quit", "退出 TUI"),
];


fn render_rich_spans(text: &str) -> Vec<Span<'static>> {
    let expanded = crate::engine::expand_inline_phonemes(text);
    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut rest = expanded.as_str();
    while !rest.is_empty() {
        let p_pos = rest.find("<|phoneme_start|>");
        let e_pos = rest.find('[');
        match (p_pos, e_pos) {
            (Some(p), e) if e.map_or(true, |ev| p < ev) => {
                if p > 0 {
                    spans.push(Span::raw(rest[..p].to_string()));
                }
                let after = &rest[p + "<|phoneme_start|>".len()..];
                if let Some(end_p) = after.find("<|phoneme_end|>") {
                    let py = after[..end_p].trim();
                    spans.push(Span::styled(
                        format!(" ‹{py}› "),
                        Style::default().fg(Color::Yellow).add_modifier(Modifier::BOLD),
                    ));
                    rest = &after[end_p + "<|phoneme_end|>".len()..];
                    continue;
                }
                spans.push(Span::raw(rest.to_string()));
                break;
            }
            (_, Some(e)) => {
                if e > 0 {
                    spans.push(Span::raw(rest[..e].to_string()));
                }
                let after = &rest[e + 1..];
                if let Some(end_e) = after.find(']') {
                    let tag = after[..end_e].trim();
                    let cn = match tag {
                        "happy" => "开心",
                        "sad" => "低落",
                        "angry" => "生气",
                        "excited" => "兴奋",
                        "calm" => "平静",
                        "nervous" => "紧张",
                        "confident" => "自信",
                        "surprised" => "惊讶",
                        "satisfied" => "满足",
                        "delighted" => "欣喜",
                        "scared" => "害怕",
                        "worried" => "担心",
                        "upset" => "难过",
                        "frustrated" => "沮丧",
                        "depressed" => "抑郁",
                        "empathetic" => "共情",
                        "embarrassed" => "尴尬",
                        "disgusted" => "厌恶",
                        "moved" => "感动",
                        "proud" => "自豪",
                        "relaxed" => "放松",
                        "grateful" => "感激",
                        "curious" => "好奇",
                        "sarcastic" => "讽刺",
                        "disdainful" => "轻蔑",
                        "unhappy" => "不悦",
                        "anxious" => "焦虑",
                        "hysterical" => "歇斯底里",
                        "indifferent" => "冷漠",
                        "uncertain" => "犹豫",
                        "doubtful" => "怀疑",
                        "confused" => "困惑",
                        "disappointed" => "失望",
                        "regretful" => "遗憾",
                        "guilty" => "愧疚",
                        "ashamed" => "羞愧",
                        "jealous" => "嫉妒",
                        "envious" => "羡慕",
                        "hopeful" => "期待",
                        "optimistic" => "乐观",
                        "pessimistic" => "悲观",
                        "nostalgic" => "怀旧",
                        "lonely" => "孤独",
                        "bored" => "无聊",
                        "contemptuous" => "鄙夷",
                        "sympathetic" => "同情",
                        "compassionate" => "怜悯",
                        "determined" => "坚定",
                        "resigned" => "无奈",
                        "in a hurry tone" => "急促",
                        "shouting" => "大喊",
                        "screaming" => "尖叫",
                        "whispering" | "whisper" => "耳语",
                        "soft tone" => "轻柔",
                        "emphasis" => "重音",
                        "laughing" | "laugh" => "大笑",
                        "chuckling" => "轻笑",
                        "sobbing" => "抽泣",
                        "crying loudly" => "痛哭",
                        "sighing" | "sigh" => "叹气",
                        "panting" => "喘气",
                        "groaning" => "呻吟",
                        "gasping" | "gasp" => "倒吸气",
                        "yawning" => "打哈欠",
                        "snoring" => "打呼噜",
                        "clear throat" => "清嗓",
                        "audience laughing" => "观众笑声",
                        "background laughter" => "背景笑声",
                        "crowd laughing" => "人群大笑",
                        "break" | "pause" => "短停顿",
                        "long-break" => "长停顿",
                        other => other,
                    };
                    spans.push(Span::styled(
                        format!(" 「{cn}」 "),
                        Style::default().fg(Color::Green).add_modifier(Modifier::BOLD),
                    ));
                    rest = &after[end_e + 1..];
                    continue;
                }
                spans.push(Span::raw(rest.to_string()));
                break;
            }
            _ => {
                spans.push(Span::raw(rest.to_string()));
                break;
            }
        }
    }
    spans
}

const SPINNER: &[&str] = &["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const WAVE_BARS: &[char] = &[' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

enum ModalMode {
    None,
    Models { selected: usize },
    Presets { selected: usize },
    Voices {
        query: String,
        searching: bool,
        models: Vec<VoiceModelInfo>,
        selected: usize,
        status: String,
    },
}

#[derive(Clone)]
enum HashAudioTarget {
    Favorite(String),
    History(u64),
}

#[derive(Clone)]
struct HashAudioEntry {
    target: HashAudioTarget,
    is_favorite: bool,
    text: String,
    meta: String,
}

struct TuiState {
    input: String,
    logs: Vec<Line<'static>>,
    sent_history: Vec<String>,
    hist_idx: Option<usize>,
    slash_selected: usize,
    hash_selected: usize,
    busy_text: String,
    spinner_idx: usize,
    wave: [f32; 10],
    modal: ModalMode,
}

impl TuiState {
    fn new(engine: &FishVMicEngine) -> Self {
        let cfg = engine.get_config();
        let mut logs = vec![
            Line::from(vec![
                Span::styled("◆ pipe-vmic ", Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)),
                Span::styled(
                    format!("v{}  ·  Rust + libpipewire · Codex 风格终端", env!("CARGO_PKG_VERSION")),
                    Style::default().fg(Color::DarkGray),
                ),
            ]),
            Line::from(vec![
                Span::styled("  节点: ", Style::default().fg(Color::DarkGray)),
                Span::styled(format!("{} (#{})  ", cfg.node_name, engine.vmic.node_id()), Style::default().fg(Color::Green)),
                Span::styled("模型: ", Style::default().fg(Color::DarkGray)),
                Span::styled(format!("{}  ", cfg.tts_model), Style::default().fg(Color::Cyan)),
                Span::styled("音色: ", Style::default().fg(Color::DarkGray)),
                Span::styled(cfg.reference_name.clone(), Style::default().fg(Color::White)),
            ]),
            Line::from(Span::styled(
                "  提示: 输入 / 打开命令面板，输入 /test 免费测试虚拟麦，Ctrl+P 打开音色试听",
                Style::default().fg(Color::DarkGray),
            )),
            Line::from(""),
        ];
        if cfg.resolved_api_key().is_empty() {
            logs.push(Line::from(Span::styled(
                "  ! 尚未配置 API Key，请运行 `pipe-vmic config set api_key <KEY>` 或启动 Web UI 设置",
                Style::default().fg(Color::Yellow),
            )));
        }
        Self {
            input: String::new(),
            logs,
            sent_history: Vec::new(),
            hist_idx: None,
            slash_selected: 0,
            hash_selected: 0,
            busy_text: String::new(),
            spinner_idx: 0,
            wave: [0.0; 10],
            modal: ModalMode::None,
        }
    }

    fn filtered_commands(&self) -> Vec<(&'static str, &'static str)> {
        if !self.input.starts_with('/') || self.input.contains(' ') {
            return Vec::new();
        }
        let low = self.input.to_lowercase();
        SLASH_COMMANDS
            .iter()
            .copied()
            .filter(|(c, _)| c.starts_with(&low))
            .collect()
    }

    /// Leading-`#` audio quick-replay list: Favorites first, then recent cached history.
    /// Strictly triggers ONLY when input starts with `#` (ignores `#` in middle of text).
    fn filtered_hash_audio(&self, engine: &FishVMicEngine) -> Vec<HashAudioEntry> {
        if !self.input.starts_with('#') {
            return Vec::new();
        }
        let q = self.input[1..].trim().to_lowercase();
        let mut out = Vec::new();

        if let Ok(favs) = engine.favorites.read() {
            for f in favs.iter() {
                if q.is_empty()
                    || f.text.to_lowercase().contains(&q)
                    || f.voice_name.to_lowercase().contains(&q)
                {
                    out.push(HashAudioEntry {
                        target: HashAudioTarget::Favorite(f.id.clone()),
                        is_favorite: true,
                        text: f.text.clone(),
                        meta: format!("{} · {:.1}s", f.voice_name, f.duration_ms as f32 / 1000.0),
                    });
                }
            }
        }

        if let Ok(hist) = engine.history.read() {
            for h in hist.iter().rev() {
                if !h.has_audio {
                    continue;
                }
                if q.is_empty()
                    || h.text.to_lowercase().contains(&q)
                    || h.voice_name.to_lowercase().contains(&q)
                {
                    out.push(HashAudioEntry {
                        target: HashAudioTarget::History(h.id),
                        is_favorite: false,
                        text: h.text.clone(),
                        meta: format!("{} · {}", h.voice_name, h.timestamp),
                    });
                }
            }
        }

        out.truncate(12);
        out
    }
}

pub async fn run_tui(engine: Arc<FishVMicEngine>, enable_wivrn: bool) -> Result<()> {
    enable_raw_mode()?;
    stdout().execute(EnterAlternateScreen)?;
    let backend = CrosstermBackend::new(stdout());
    let mut terminal = Terminal::new(backend)?;

    let mut state = TuiState::new(&engine);
    if enable_wivrn {
        for line in engine.enable_wivrn_mode() {
            state.logs.push(Line::from(Span::styled(
                format!("  [WiVRn] {line}"),
                Style::default().fg(Color::Green),
            )));
        }
    }

    let mut ev_rx = engine.events.subscribe();
    let (voice_tx, mut voice_rx) = tokio::sync::mpsc::channel::<Result<Vec<VoiceModelInfo>, String>>(4);
    let mut last_tick = Instant::now();

    let res = loop {
        // Drain engine events
        while let Ok(ev) = ev_rx.try_recv() {
            match ev {
                EngineEvent::Status { text } => {
                    state.busy_text = if text == "就绪" { String::new() } else { text };
                }
                EngineEvent::History { record } => {
                    state.busy_text.clear();
                    state.logs.push(Line::from(vec![
                        Span::styled("  ✓ ", Style::default().fg(Color::Green)),
                        Span::styled(
                            format!("{} · {} · {}ms", record.model, record.voice_name, record.elapsed_ms),
                            Style::default().fg(Color::DarkGray),
                        ),
                    ]));
                }
                EngineEvent::Toast { message, kind } => {
                    let color = match kind.as_str() {
                        "error" => Color::Red,
                        "warning" => Color::Yellow,
                        "success" => Color::Green,
                        _ => Color::Cyan,
                    };
                    state.logs.push(Line::from(Span::styled(
                        format!("  • {message}"),
                        Style::default().fg(color),
                    )));
                }
                EngineEvent::Stt { text, auto_sent } => {
                    if !text.is_empty() {
                        if auto_sent {
                            state.logs.push(Line::from(vec![
                                Span::styled("🎙 ", Style::default().fg(Color::LightRed)),
                                Span::raw(text),
                            ]));
                        } else {
                            state.input = text;
                        }
                    }
                }
                EngineEvent::ConfigUpdated | EngineEvent::FavoritesUpdated => {}
                EngineEvent::Preview { model_id } => {
                    if model_id.is_none() && state.busy_text.contains("试听") {
                        state.busy_text.clear();
                    }
                }
            }
        }

        // Drain async voice search results
        while let Ok(vr) = voice_rx.try_recv() {
            if let ModalMode::Voices {
                searching,
                models,
                selected,
                status,
                ..
            } = &mut state.modal
            {
                *searching = false;
                match vr {
                    Ok(items) => {
                        *status = format!("已加载 {} 个音色（↑/↓ 选择 · Space 免费耳机试听 · Enter 应用）", items.len());
                        *models = items;
                        *selected = 0;
                    }
                    Err(e) => {
                        *status = format!("加载失败: {e}");
                    }
                }
            }
        }

        // 20fps wave & spinner update
        if last_tick.elapsed() >= Duration::from_millis(50) {
            last_tick = Instant::now();
            state.spinner_idx = (state.spinner_idx + 1) % SPINNER.len();
            let lvl = if engine.is_ptt_active() {
                engine.vmic.capture_level()
            } else {
                engine.vmic.output_level()
            };
            state.wave.rotate_left(1);
            state.wave[9] = (lvl * 3.5).clamp(0.0, 1.0);
        }

        terminal.draw(|f| draw_ui(f, &engine, &state))?;

        if event::poll(Duration::from_millis(25))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press {
                    continue;
                }
                if key.modifiers.contains(KeyModifiers::CONTROL)
                    && matches!(key.code, KeyCode::Char('c') | KeyCode::Char('q'))
                {
                    break Ok(());
                }

                // Modal input handling
                match &mut state.modal {
                    ModalMode::Models { selected } => {
                        match key.code {
                            KeyCode::Esc => state.modal = ModalMode::None,
                            KeyCode::Up => *selected = selected.saturating_sub(1),
                            KeyCode::Down => *selected = (*selected + 1).min(TTS_MODELS.len() - 1),
                            KeyCode::Enter => {
                                let mid = TTS_MODELS[*selected].0.to_string();
                                {
                                    let mut cfg = engine.config.write().unwrap();
                                    cfg.tts_model = mid.clone();
                                }
                                let _ = engine.save_current_config();
                                state.logs.push(Line::from(Span::styled(
                                    format!("  ✓ 已切换模型: {mid}"),
                                    Style::default().fg(Color::Green),
                                )));
                                state.modal = ModalMode::None;
                            }
                            _ => {}
                        }
                        continue;
                    }
                    ModalMode::Presets { selected } => {
                        let presets = engine.get_config().presets;
                        match key.code {
                            KeyCode::Esc => state.modal = ModalMode::None,
                            KeyCode::Up => *selected = selected.saturating_sub(1),
                            KeyCode::Down => {
                                if !presets.is_empty() {
                                    *selected = (*selected + 1).min(presets.len() - 1);
                                }
                            }
                            KeyCode::Enter => {
                                if let Some(p) = presets.get(*selected) {
                                    {
                                        let mut cfg = engine.config.write().unwrap();
                                        cfg.apply_preset(p);
                                    }
                                    let _ = engine.save_current_config();
                                    state.logs.push(Line::from(Span::styled(
                                        format!("  ★ 已切换预设: {}", p.name),
                                        Style::default().fg(Color::Green),
                                    )));
                                }
                                state.modal = ModalMode::None;
                            }
                            _ => {}
                        }
                        continue;
                    }
                    ModalMode::Voices {
                        query,
                        searching,
                        models,
                        selected,
                        status,
                    } => {
                        match key.code {
                            KeyCode::Esc => {
                                engine.stop_preview();
                                state.modal = ModalMode::None;
                            }
                            KeyCode::Up => *selected = selected.saturating_sub(1),
                            KeyCode::Down => {
                                if !models.is_empty() {
                                    *selected = (*selected + 1).min(models.len() - 1);
                                }
                            }
                            KeyCode::Char(' ') => {
                                if let Some(m) = models.get(*selected).cloned() {
                                    *status = format!("▶ 正在耳机免费试听: {}...", m.title);
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.preview_model(&m, false).await;
                                    });
                                }
                            }
                            KeyCode::Enter => {
                                if let Some(m) = models.get(*selected).cloned() {
                                    engine.stop_preview();
                                    {
                                        let mut cfg = engine.config.write().unwrap();
                                        cfg.reference_id = m.id.clone();
                                        cfg.reference_name = m.title.clone();
                                    }
                                    let _ = engine.save_current_config();
                                    state.logs.push(Line::from(Span::styled(
                                        format!("  ✓ 已切换音色: {} ({})", m.title, m.id),
                                        Style::default().fg(Color::Green),
                                    )));
                                    state.modal = ModalMode::None;
                                }
                            }
                            KeyCode::Backspace => {
                                query.pop();
                            }
                            KeyCode::Tab => {
                                *searching = true;
                                *status = "正在搜索...".into();
                                let q = query.clone();
                                let eng = Arc::clone(&engine);
                                let tx = voice_tx.clone();
                                tokio::spawn(async move {
                                    let r = eng
                                        .make_client()
                                        .list_models(&q, false, "", "task_count", 1, 20)
                                        .await
                                        .map(|(_, items)| items)
                                        .map_err(|e| e.to_string());
                                    let _ = tx.send(r).await;
                                });
                            }
                            KeyCode::Char(c) => {
                                query.push(c);
                            }
                            _ => {}
                        }
                        continue;
                    }
                    ModalMode::None => {}
                }

                // Global shortcuts
                if key.modifiers.contains(KeyModifiers::CONTROL) {
                    match key.code {
                        KeyCode::Char('r') => {
                            toggle_ptt(&engine, &mut state);
                            continue;
                        }
                        KeyCode::Char('m') => {
                            state.modal = ModalMode::Models { selected: 0 };
                            continue;
                        }
                        KeyCode::Char('p') => {
                            open_voices_modal(&engine, &mut state, &voice_tx);
                            continue;
                        }
                        _ => {}
                    }
                }

                let cmds = state.filtered_commands();
                let hash_items = state.filtered_hash_audio(&engine);
                match key.code {
                    KeyCode::Esc => {
                        if !cmds.is_empty() || state.input.starts_with('#') {
                            state.input.clear();
                            state.slash_selected = 0;
                            state.hash_selected = 0;
                        } else {
                            engine.interrupt();
                            state.busy_text.clear();
                            state.logs.push(Line::from(Span::styled(
                                "  ■ 已打断播报",
                                Style::default().fg(Color::Yellow),
                            )));
                        }
                    }
                    KeyCode::Up => {
                        if !hash_items.is_empty() {
                            state.hash_selected = state.hash_selected.saturating_sub(1);
                        } else if !cmds.is_empty() {
                            state.slash_selected = state.slash_selected.saturating_sub(1);
                        } else if !state.sent_history.is_empty() {
                            let next = match state.hist_idx {
                                None => 0,
                                Some(i) => (i + 1).min(state.sent_history.len() - 1),
                            };
                            state.hist_idx = Some(next);
                            state.input = state.sent_history[state.sent_history.len() - 1 - next].clone();
                        }
                    }
                    KeyCode::Down => {
                        if !hash_items.is_empty() {
                            state.hash_selected = (state.hash_selected + 1).min(hash_items.len() - 1);
                        } else if !cmds.is_empty() {
                            state.slash_selected = (state.slash_selected + 1).min(cmds.len() - 1);
                        } else if let Some(i) = state.hist_idx {
                            if i == 0 {
                                state.hist_idx = None;
                                state.input.clear();
                            } else {
                                state.hist_idx = Some(i - 1);
                                state.input = state.sent_history[state.sent_history.len() - i].clone();
                            }
                        }
                    }
                    KeyCode::Tab => {
                        if !hash_items.is_empty() {
                            state.hash_selected = (state.hash_selected + 1) % hash_items.len();
                        } else if !cmds.is_empty() {
                            state.slash_selected = (state.slash_selected + 1) % cmds.len();
                        }
                    }
                    KeyCode::BackTab => {
                        if !hash_items.is_empty() {
                            state.hash_selected = (state.hash_selected + hash_items.len() - 1) % hash_items.len();
                        } else if !cmds.is_empty() {
                            state.slash_selected = (state.slash_selected + cmds.len() - 1) % cmds.len();
                        }
                    }
                    KeyCode::Backspace => {
                        state.input.pop();
                        state.slash_selected = 0;
                        state.hash_selected = 0;
                    }
                    KeyCode::Enter => {
                        if state.input.starts_with('#') {
                            if let Some(item) = hash_items.get(state.hash_selected).or_else(|| hash_items.first()) {
                                let target = item.target.clone();
                                let label = if item.is_favorite { "★ 收藏速发" } else { "↺ 最近重播" };
                                state.logs.push(Line::from(vec![
                                    Span::styled(
                                        format!("{label}: "),
                                        Style::default()
                                            .fg(if item.is_favorite { Color::Yellow } else { Color::Cyan })
                                            .add_modifier(Modifier::BOLD),
                                    ),
                                    Span::raw(item.text.clone()),
                                ]));
                                let eng = Arc::clone(&engine);
                                tokio::spawn(async move {
                                    let res = match target {
                                        HashAudioTarget::Favorite(id) => eng.play_favorite(&id, true).await,
                                        HashAudioTarget::History(id) => eng.replay_history(id, true).await,
                                    };
                                    if let Err(e) = res {
                                        let _ = eng.events.send(EngineEvent::Toast {
                                            message: e.to_string(),
                                            kind: "error".into(),
                                        });
                                    }
                                });
                            }
                            state.input.clear();
                            state.hash_selected = 0;
                            state.slash_selected = 0;
                            continue;
                        }
                        let mut raw = state.input.trim().to_string();
                        if !cmds.is_empty() && !raw.contains(' ') {
                            if let Some((cmd, _)) = cmds.get(state.slash_selected) {
                                raw = cmd.to_string();
                            }
                        }
                        state.input.clear();
                        state.slash_selected = 0;
                        state.hist_idx = None;
                        if raw.is_empty() {
                            continue;
                        }
                        if raw == "/quit" || raw == "/exit" {
                            break Ok(());
                        }
                        if raw.starts_with('/') {
                            handle_slash(&raw, &engine, &mut state, &voice_tx);
                        } else {
                            state.sent_history.push(raw.clone());
                            let mut line_spans = vec![
                                Span::styled("› ", Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)),
                            ];
                            line_spans.extend(render_rich_spans(&raw));
                            state.logs.push(Line::from(line_spans));
                            let eng = Arc::clone(&engine);
                            tokio::spawn(async move {
                                if let Err(e) = eng.speak(&raw, "keyboard", false, false).await {
                                    let _ = eng.events.send(EngineEvent::Toast {
                                        message: e.to_string(),
                                        kind: "error".into(),
                                    });
                                }
                            });
                        }
                    }
                    KeyCode::Char(c) => {
                        state.input.push(c);
                        state.slash_selected = 0;
                        state.hash_selected = 0;
                    }
                    _ => {}
                }
            }
        }
    };

    disable_raw_mode()?;
    stdout().execute(LeaveAlternateScreen)?;
    res
}

fn toggle_ptt(engine: &Arc<FishVMicEngine>, state: &mut TuiState) {
    if !engine.is_ptt_active() {
        if !engine.start_ptt() {
            state.logs.push(Line::from(Span::styled(
                "  ✕ 无法打开 PipeWire 录音流",
                Style::default().fg(Color::Red),
            )));
        }
    } else {
        state.busy_text = "正在调用 Fish Audio ASR 识别...".into();
        let eng = Arc::clone(engine);
        tokio::spawn(async move {
            if let Err(e) = eng.stop_ptt_and_transcribe().await {
                let _ = eng.events.send(EngineEvent::Toast {
                    message: format!("ASR 失败: {e}"),
                    kind: "error".into(),
                });
            }
        });
    }
}

fn open_voices_modal(
    engine: &Arc<FishVMicEngine>,
    state: &mut TuiState,
    voice_tx: &tokio::sync::mpsc::Sender<Result<Vec<VoiceModelInfo>, String>>,
) {
    state.modal = ModalMode::Voices {
        query: String::new(),
        searching: true,
        models: Vec::new(),
        selected: 0,
        status: "正在加载 Fish Audio 热门音色...".into(),
    };
    let eng = Arc::clone(engine);
    let tx = voice_tx.clone();
    tokio::spawn(async move {
        let r = eng
            .make_client()
            .list_models("", false, "", "task_count", 1, 20)
            .await
            .map(|(_, items)| items)
            .map_err(|e| e.to_string());
        let _ = tx.send(r).await;
    });
}

fn handle_slash(
    raw: &str,
    engine: &Arc<FishVMicEngine>,
    state: &mut TuiState,
    voice_tx: &tokio::sync::mpsc::Sender<Result<Vec<VoiceModelInfo>, String>>,
) {
    let mut parts = raw.splitn(2, ' ');
    let cmd = parts.next().unwrap_or("");
    let arg = parts.next().unwrap_or("").trim();

    match cmd {
        "/voice" => open_voices_modal(engine, state, voice_tx),
        "/p" => {
            if arg.is_empty() {
                state.logs.push(Line::from(Span::styled(
                    "  用法: /p hang2（或在任意句子里直接写 银@hang2，发送时自动转为注音）",
                    Style::default().fg(Color::Yellow),
                )));
            } else {
                state.input = format!("<|phoneme_start|>{}<|phoneme_end|>", arg.to_ascii_lowercase());
            }
        }
        "/tag" => {
            if arg.is_empty() {
                state.logs.push(Line::from(Span::styled(
                    "  可用语气: laugh / whisper / sigh / excited / sad / calm（例: /tag laugh）",
                    Style::default().fg(Color::Green),
                )));
            } else {
                state.input = format!("[{}] ", arg.trim_matches(|c| c == '[' || c == ']'));
            }
        }
        "/model" => state.modal = ModalMode::Models { selected: 0 },
        "/preset" => state.modal = ModalMode::Presets { selected: 0 },
        "/rec" => toggle_ptt(engine, state),
        "/vad" => {
            if engine.is_vad_active() {
                engine.stop_vad();
                state.logs.push(Line::from(Span::styled("  免提 VAD 已关闭", Style::default().fg(Color::DarkGray))));
            } else if engine.start_vad() {
                state.logs.push(Line::from(Span::styled("  免提 VAD 已开启", Style::default().fg(Color::Green))));
            }
        }
        "/test" => {
            engine.play_test_tone(0.7, false);
            state.logs.push(Line::from(Span::styled(
                "  🔊 已发送免费测试提示音到虚拟麦",
                Style::default().fg(Color::Cyan),
            )));
        }
        "/wivrn" => {
            let logs = if engine.is_wivrn_active() {
                engine.disable_wivrn_mode()
            } else {
                engine.enable_wivrn_mode()
            };
            for l in logs {
                state.logs.push(Line::from(Span::styled(format!("  [WiVRn] {l}"), Style::default().fg(Color::Green))));
            }
        }
        "/monitor" => {
            let enabled = {
                let mut cfg = engine.config.write().unwrap();
                cfg.monitor_enabled = !cfg.monitor_enabled;
                engine.vmic.set_monitor(cfg.monitor_enabled, cfg.monitor_gain);
                cfg.monitor_enabled
            };
            let _ = engine.save_current_config();
            state.logs.push(Line::from(Span::styled(
                format!("  本地耳机返听: {}", if enabled { "开" } else { "关" }),
                Style::default().fg(Color::Cyan),
            )));
        }
        "/delay" => {
            if arg.is_empty() {
                let ms = engine.get_config().send_delay_ms;
                if ms == 0 {
                    state.logs.push(Line::from(Span::styled(
                        "  当前发送延迟: 关闭 (0s) — 用法: /delay 1.5 或 /delay 0",
                        Style::default().fg(Color::DarkGray),
                    )));
                } else {
                    state.logs.push(Line::from(Span::styled(
                        format!("  当前发送延迟: {:.1}s ({}ms) — 输入 /delay 0 关闭", ms as f32 / 1000.0, ms),
                        Style::default().fg(Color::Yellow),
                    )));
                }
            } else if let Ok(secs) = arg.parse::<f32>() {
                let clamped_ms = ((secs.clamp(0.0, 30.0)) * 1000.0).round() as u32;
                let mut cfg = engine.get_config();
                cfg.send_delay_ms = clamped_ms;
                let _ = engine.update_config(cfg);
                let _ = engine.save_current_config();
                if clamped_ms == 0 {
                    state.logs.push(Line::from(Span::styled(
                        "  ✓ 已关闭发送延迟",
                        Style::default().fg(Color::Green),
                    )));
                } else {
                    state.logs.push(Line::from(Span::styled(
                        format!("  ✓ 发送延迟已设为 {:.1}s", clamped_ms as f32 / 1000.0),
                        Style::default().fg(Color::Yellow),
                    )));
                }
            } else {
                state.logs.push(Line::from(Span::styled(
                    "  用法: /delay <秒数>，例如 /delay 1.5 或 /delay 0（最大 30 秒）",
                    Style::default().fg(Color::Red),
                )));
            }
        }
        "/mute" => {
            let m = !engine.is_muted();
            engine.set_muted(m);
            state.logs.push(Line::from(Span::styled(
                format!("  虚拟麦: {}", if m { "已静音" } else { "已取消静音" }),
                Style::default().fg(Color::Yellow),
            )));
        }
        "/credit" => {
            state.busy_text = "查询余额...".into();
            let eng = Arc::clone(engine);
            tokio::spawn(async move {
                match eng.make_client().get_api_credit().await {
                    Ok(c) => {
                        let _ = eng.events.send(EngineEvent::Toast {
                            message: format!("API 余额: {}", c.credit),
                            kind: "success".into(),
                        });
                    }
                    Err(e) => {
                        let _ = eng.events.send(EngineEvent::Toast {
                            message: format!("查询失败: {e}"),
                            kind: "error".into(),
                        });
                    }
                }
                let _ = eng.events.send(EngineEvent::Status { text: "就绪".into() });
            });
        }
        "/import" => {
            if arg.is_empty() {
                state.logs.push(Line::from(Span::styled("  用法: /import <FishAudio链接或模型ID>", Style::default().fg(Color::Yellow))));
            } else {
                let target = arg.to_string();
                let eng = Arc::clone(engine);
                tokio::spawn(async move {
                    match eng.make_client().get_model(&target).await {
                        Ok(m) => {
                            {
                                let mut cfg = eng.config.write().unwrap();
                                cfg.reference_id = m.id.clone();
                                cfg.reference_name = m.title.clone();
                            }
                            let _ = eng.save_current_config();
                            let _ = eng.events.send(EngineEvent::Toast {
                                message: format!("已导入并切换音色: {}", m.title),
                                kind: "success".into(),
                            });
                        }
                        Err(e) => {
                            let _ = eng.events.send(EngineEvent::Toast {
                                message: format!("导入失败: {e}"),
                                kind: "error".into(),
                            });
                        }
                    }
                });
            }
        }
        "/stop" => {
            engine.interrupt();
            state.busy_text.clear();
        }
        "/clear" => state.logs.clear(),
        _ => state.logs.push(Line::from(Span::styled(
            format!("  未知命令: {cmd}（输入 / 查看列表）"),
            Style::default().fg(Color::Red),
        ))),
    }
}

fn draw_ui(f: &mut Frame, engine: &FishVMicEngine, state: &TuiState) {
    let cmds = state.filtered_commands();
    let hash_items = state.filtered_hash_audio(engine);
    let show_hash = state.input.starts_with('#');
    let slash_h = if show_hash {
        (hash_items.len().max(1) as u16 + 2).min(12)
    } else if cmds.is_empty() {
        0
    } else {
        (cmds.len() as u16 + 2).min(10)
    };

    let chunks = Layout::default()
        .direction(Direction::Vertical)
        .constraints([
            Constraint::Length(1),
            Constraint::Min(5),
            Constraint::Length(slash_h),
            Constraint::Length(1),
            Constraint::Length(3),
            Constraint::Length(1),
        ])
        .split(f.area());

    // 1. Top Header Strip with live 20fps wave
    let cfg = engine.get_config();
    let wave_str: String = state
        .wave
        .iter()
        .map(|&v| WAVE_BARS[((v * (WAVE_BARS.len() - 1) as f32).round() as usize).min(WAVE_BARS.len() - 1)])
        .collect();
    let dot_color = if engine.is_muted() {
        Color::Red
    } else if engine.vmic.state() == "streaming" {
        Color::Green
    } else {
        Color::Yellow
    };
    let mut header_spans = vec![
        Span::styled(" ◆ pipe-vmic ", Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)),
        Span::styled("│ ", Style::default().fg(Color::DarkGray)),
        Span::styled(format!("{} · {} ", cfg.tts_model, cfg.reference_name), Style::default().fg(Color::White)),
        Span::styled("│ ", Style::default().fg(Color::DarkGray)),
        Span::styled("● ", Style::default().fg(dot_color)),
        Span::styled(format!("{}#{} ", cfg.node_name, engine.vmic.node_id()), Style::default().fg(Color::Gray)),
        Span::styled(format!("{wave_str} "), Style::default().fg(Color::Cyan)),
    ];
    if engine.is_wivrn_active() {
        header_spans.push(Span::styled("[WiVRn] ", Style::default().fg(Color::Green)));
    }
    if engine.is_vad_active() {
        header_spans.push(Span::styled("[VAD] ", Style::default().fg(Color::Yellow)));
    }
    if cfg.monitor_enabled {
        header_spans.push(Span::styled("[MON] ", Style::default().fg(Color::Cyan)));
    }
    if cfg.send_delay_ms > 0 {
        let secs = cfg.send_delay_ms as f32 / 1000.0;
        let txt = if cfg.send_delay_ms % 1000 == 0 {
            format!("[DLY {}s] ", cfg.send_delay_ms / 1000)
        } else {
            format!("[DLY {:.1}s] ", secs)
        };
        header_spans.push(Span::styled(txt, Style::default().fg(Color::Yellow)));
    }
    if engine.is_muted() {
        header_spans.push(Span::styled("[MUTE] ", Style::default().fg(Color::Red)));
    }
    f.render_widget(
        Paragraph::new(Line::from(header_spans)).style(Style::default().bg(Color::Rgb(16, 21, 32))),
        chunks[0],
    );

    // 2. Scrollable Transcript
    let log_h = chunks[1].height as usize;
    let skip = state.logs.len().saturating_sub(log_h.saturating_sub(1));
    let visible: Vec<Line> = state.logs.iter().skip(skip).cloned().collect();
    f.render_widget(Paragraph::new(visible).wrap(Wrap { trim: false }), chunks[1]);

    // 3. Inline Codex-style `#` Audio Replay / `/` Slash Command Palette
    if show_hash {
        let items: Vec<ListItem> = if hash_items.is_empty() {
            vec![ListItem::new(Line::from(Span::styled(
                "  没有匹配的可重播音频（先发送台词或收藏历史音频）",
                Style::default().fg(Color::DarkGray),
            )))]
        } else {
            hash_items
                .iter()
                .map(|it| {
                    let badge = if it.is_favorite { " ★ 收藏 " } else { " ↺ 最近 " };
                    let badge_color = if it.is_favorite { Color::Yellow } else { Color::Cyan };
                    ListItem::new(Line::from(vec![
                        Span::styled(badge, Style::default().fg(badge_color).add_modifier(Modifier::BOLD)),
                        Span::styled(format!("{} ", it.text), Style::default().fg(Color::White)),
                        Span::styled(format!("({})", it.meta), Style::default().fg(Color::DarkGray)),
                    ]))
                })
                .collect()
        };
        let mut ls = ListState::default();
        if !hash_items.is_empty() {
            ls.select(Some(state.hash_selected.min(hash_items.len() - 1)));
        }
        let list = List::new(items)
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(Color::Rgb(80, 70, 45)))
                    .title(" # 音频速发（收藏 → 最近 · Tab 切换 · Enter 播放） "),
            )
            .highlight_style(Style::default().bg(Color::Rgb(36, 38, 56)).add_modifier(Modifier::BOLD));
        f.render_stateful_widget(list, chunks[2], &mut ls);
    } else if !cmds.is_empty() {
        let items: Vec<ListItem> = cmds
            .iter()
            .map(|(c, d)| {
                ListItem::new(Line::from(vec![
                    Span::styled(format!(" {c:10}"), Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)),
                    Span::styled(*d, Style::default().fg(Color::Gray)),
                ]))
            })
            .collect();
        let mut ls = ListState::default();
        ls.select(Some(state.slash_selected.min(cmds.len() - 1)));
        let list = List::new(items)
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(Color::Rgb(45, 65, 95)))
                    .title(" 命令菜单 "),
            )
            .highlight_style(Style::default().bg(Color::Rgb(24, 38, 58)).add_modifier(Modifier::BOLD));
        f.render_stateful_widget(list, chunks[2], &mut ls);
    }

    // 4. Status Spinner Line
    let status_line = if engine.is_ptt_active() {
        Line::from(Span::styled(
            format!("  {} 正在录音... 再次按 Ctrl+R 结束并识别", SPINNER[state.spinner_idx]),
            Style::default().fg(Color::LightRed).add_modifier(Modifier::BOLD),
        ))
    } else if !state.busy_text.is_empty() {
        Line::from(Span::styled(
            format!("  {} {}", SPINNER[state.spinner_idx], state.busy_text),
            Style::default().fg(Color::Cyan),
        ))
    } else {
        Line::from("")
    };
    f.render_widget(Paragraph::new(status_line), chunks[3]);

    // 5. Codex Prompt Composer
    let border_col = if engine.is_ptt_active() {
        Color::LightRed
    } else {
        Color::Cyan
    };
    let mut comp_spans = vec![
        Span::styled("› ", Style::default().fg(border_col).add_modifier(Modifier::BOLD)),
    ];
    comp_spans.extend(render_rich_spans(&state.input));
    comp_spans.push(Span::styled("▌", Style::default().fg(Color::DarkGray)));
    let composer = Paragraph::new(Line::from(comp_spans))
    .block(
        Block::default()
            .borders(Borders::ALL)
            .border_style(Style::default().fg(border_col)),
    );
    f.render_widget(composer, chunks[4]);

    // 6. Footer Keybind Hints
    f.render_widget(
        Paragraph::new(" Enter 发送 · / 命令菜单 · Ctrl+R 录音 · Ctrl+P 音色试听 · Ctrl+M 切模型 · Esc 打断 · Ctrl+Q 退出")
            .style(Style::default().fg(Color::DarkGray)),
        chunks[5],
    );

    // Optional Modal Overlay
    match &state.modal {
        ModalMode::Models { selected } => {
            let area = centered_rect(64, 12, f.area());
            f.render_widget(Clear, area);
            let items: Vec<ListItem> = TTS_MODELS
                .iter()
                .map(|(id, desc)| ListItem::new(format!(" {id:12}  {desc}")))
                .collect();
            let mut ls = ListState::default();
            ls.select(Some(*selected));
            let list = List::new(items)
                .block(
                    Block::default()
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(Color::Cyan))
                        .title(" 选择 Fish Audio TTS 模型 (Enter 确认 · Esc 取消) "),
                )
                .highlight_style(Style::default().bg(Color::Rgb(24, 42, 66)).fg(Color::White));
            f.render_stateful_widget(list, area, &mut ls);
        }
        ModalMode::Presets { selected } => {
            let area = centered_rect(68, 14, f.area());
            f.render_widget(Clear, area);
            let presets = engine.get_config().presets;
            let items: Vec<ListItem> = presets
                .iter()
                .map(|p| ListItem::new(format!(" ★ {}  ({} · {:.2}x)", p.name, p.model, p.speed)))
                .collect();
            let mut ls = ListState::default();
            if !items.is_empty() {
                ls.select(Some((*selected).min(items.len() - 1)));
            }
            let list = List::new(items)
                .block(
                    Block::default()
                        .borders(Borders::ALL)
                        .border_style(Style::default().fg(Color::Cyan))
                        .title(" 切换角色预设 (Enter 确认 · Esc 取消) "),
                )
                .highlight_style(Style::default().bg(Color::Rgb(24, 42, 66)).fg(Color::White));
            f.render_stateful_widget(list, area, &mut ls);
        }
        ModalMode::Voices {
            query,
            models,
            selected,
            status,
            ..
        } => {
            let area = centered_rect(84, 22, f.area());
            f.render_widget(Clear, area);
            let inner = Layout::default()
                .direction(Direction::Vertical)
                .constraints([Constraint::Length(3), Constraint::Min(5), Constraint::Length(1)])
                .split(area);
            f.render_widget(
                Paragraph::new(format!(" 搜索词: {query}▌  (按 Tab 执行搜索)"))
                    .block(Block::default().borders(Borders::ALL).border_style(Style::default().fg(Color::Cyan)).title(" Fish Audio 音色库 ")),
                inner[0],
            );
            let items: Vec<ListItem> = models
                .iter()
                .map(|m| {
                    let mark = if m.has_preview { "▶" } else { "○" };
                    let lang = m.languages.first().map(String::as_str).unwrap_or("-");
                    ListItem::new(format!(" {mark} {}  [{lang}] · {} · {}次", m.title, m.author, m.task_count))
                })
                .collect();
            let mut ls = ListState::default();
            if !items.is_empty() {
                ls.select(Some((*selected).min(items.len() - 1)));
            }
            let list = List::new(items)
                .block(Block::default().borders(Borders::ALL).border_style(Style::default().fg(Color::DarkGray)))
                .highlight_style(Style::default().bg(Color::Rgb(24, 42, 66)).fg(Color::White));
            f.render_stateful_widget(list, inner[1], &mut ls);
            f.render_widget(
                Paragraph::new(format!(" {status}")).style(Style::default().fg(Color::Cyan)),
                inner[2],
            );
        }
        ModalMode::None => {}
    }
}

fn centered_rect(width: u16, height: u16, area: Rect) -> Rect {
    let w = width.min(area.width.saturating_sub(4));
    let h = height.min(area.height.saturating_sub(2));
    let x = area.x + (area.width.saturating_sub(w)) / 2;
    let y = area.y + (area.height.saturating_sub(h)) / 2;
    Rect::new(x, y, w, h)
}
