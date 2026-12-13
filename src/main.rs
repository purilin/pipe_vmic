mod ai_director;
mod config;
mod engine;
mod fish_api;
mod pipewire;
mod tui;
mod web_server;
mod wivrn;

use anyhow::Result;
use clap::{Parser, Subcommand};
use std::io::{self, Write};
use std::time::Duration;

use crate::config::{config_path, load_config, mask_secret, save_config, AppConfig};
use crate::engine::FishVMicEngine;
use crate::fish_api::FishAudioClient;
use crate::wivrn::{inspect_wivrn_status, link_vmic_to_capture_node, set_default_source};

#[derive(Parser)]
#[command(
    name = "pipe-vmic",
    version,
    about = "Native libpipewire virtual microphone in Rust · Animated Web UI · Codex-style TUI · Fish Audio TTS/ASR · WiVRn"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// 仅后台运行持久化 PipeWire 虚拟声卡（无 Web UI、无 HTTP 端口、极简模式）
    Daemon {
        /// 启动时自动开启 WiVRn VR 路由模式
        #[arg(long)]
        wivrn: bool,
    },
    /// 启动简约全动效 Web UI（自动开启本地端口并在浏览器打开）
    #[command(alias = "gui")]
    Web {
        /// 监听端口（默认读取配置 web_port，初始 17420）
        #[arg(short, long)]
        port: Option<u16>,
        /// 不自动调用浏览器打开页面
        #[arg(long)]
        no_open: bool,
        /// 仅开放本地 API 与 ?mode=overlay（关闭完整浏览器 Web UI）
        #[arg(long)]
        overlay_only: bool,
        /// 启动时自动开启 WiVRn VR 路由模式
        #[arg(long)]
        wivrn: bool,
    },
    /// 呼出/切换或后台预热 Wayland wlr-layer-shell 浮层输入框（需安装 pipe-vmic-overlay）
    Overlay {
        /// 后台预热常驻（默认隐藏，等待快捷键 0ms 呼出）
        #[arg(long)]
        daemon: bool,
        /// 指定后端本地端口（默认读取配置 web_port）
        #[arg(short, long)]
        port: Option<u16>,
        /// 强制显示浮层
        #[arg(long)]
        show: bool,
        /// 强制隐藏浮层
        #[arg(long)]
        hide: bool,
        /// 退出后台浮层进程
        #[arg(long)]
        quit: bool,
    },
    /// 启动 Codex 风格全屏终端 TUI（支持内联 / 命令面板与实时声波）
    Tui {
        /// 启动时自动开启 WiVRn VR 路由模式
        #[arg(long)]
        wivrn: bool,
    },
    /// 单句合成并发送到虚拟麦克风
    Speak {
        /// 要播报的文本
        text: String,
        #[arg(short, long)]
        model: Option<String>,
        #[arg(short, long)]
        voice: Option<String>,
        #[arg(long)]
        ws: bool,
        #[arg(long)]
        no_monitor: bool,
    },
    /// 向虚拟麦克风发送免费测试提示音（零额度验证外部软件是否收音）
    TestMic {
        #[arg(short, long, default_value_t = 3)]
        repeat: usize,
        #[arg(long)]
        no_monitor: bool,
    },
    /// 查看、修改、初始化或重置本地配置
    Config {
        #[command(subcommand)]
        action: ConfigAction,
    },
    /// 搜索 Fish Audio 音色库
    Models {
        #[arg(short, long, default_value = "")]
        search: String,
        #[arg(long)]
        self_only: bool,
        #[arg(short, long, default_value = "")]
        lang: String,
        #[arg(long, default_value = "task_count")]
        sort: String,
        #[arg(long, default_value_t = 1)]
        page: u32,
    },
    /// 免费试听音色官方样本（仅本地耳机播放，不进虚拟麦）
    Preview {
        target: String,
    },
    /// 导入 Fish Audio 网页链接或模型 ID 并设为当前默认音色
    Import {
        target: String,
    },
    /// 查询 Fish Audio API 余额
    Credit,
    /// 查看或操作 WiVRn + PipeWire 路由
    Wivrn {
        #[arg(default_value = "status")]
        action: String,
        #[arg(long)]
        target: Option<String>,
    },
    /// 列出当前 PipeWire 音频输入输出节点
    Devices,
}

#[derive(Subcommand)]
enum ConfigAction {
    Show,
    Path,
    Set { key: String, value: String },
    Init,
    Reset,
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();

    match cli.command {
        Commands::Daemon { wivrn } => {
            let cfg = load_config();
            let engine = FishVMicEngine::new(Some(cfg))?;
            if wivrn {
                for line in engine.enable_wivrn_mode() {
                    println!("[WiVRn] {line}");
                }
            }
            println!(
                "◆ pipe-vmic 纯虚拟声卡守护进程已启动: {} (PipeWire Node ID: #{}, 状态: {})",
                engine.get_config().node_name,
                engine.vmic.node_id(),
                engine.vmic.state()
            );
            println!("  未启动 Web UI / HTTP 服务，按 Ctrl+C 退出。");
            tokio::signal::ctrl_c().await?;
        }
        Commands::Web {
            port,
            no_open,
            overlay_only,
            wivrn,
        } => {
            let cfg = load_config();
            let listen_port = port.unwrap_or(cfg.web_port);
            let engine = FishVMicEngine::new(Some(cfg))?;
            if wivrn {
                for line in engine.enable_wivrn_mode() {
                    println!("[WiVRn] {line}");
                }
            }
            web_server::run_web_server(engine, listen_port, !no_open && !overlay_only, overlay_only).await?;
        }
        Commands::Overlay {
            daemon,
            port,
            show,
            hide,
            quit,
        } => {
            let cfg = load_config();
            let target_port = port.unwrap_or(cfg.web_port);
            let mut cmd = std::process::Command::new("pipe-vmic-overlay");
            cmd.arg("--port").arg(target_port.to_string());
            if daemon {
                cmd.arg("--daemon");
            } else if show {
                cmd.arg("--show");
            } else if hide {
                cmd.arg("--hide");
            } else if quit {
                cmd.arg("--quit");
            }
            match cmd.status() {
                Ok(st) if st.success() => {}
                Ok(st) => {
                    anyhow::bail!("pipe-vmic-overlay 退出异常: {st}");
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    anyhow::bail!(
                        "未找到 pipe-vmic-overlay。请在 Nix 配置中启用 services.pipe-vmic.overlay.enable = true; 或安装 pipe-vmic-overlay 包。"
                    );
                }
                Err(e) => return Err(e.into()),
            }
        }
        Commands::Tui { wivrn } => {
            let engine = FishVMicEngine::new(None)?;
            tui::run_tui(engine, wivrn).await?;
        }
        Commands::Speak {
            text,
            model,
            voice,
            ws,
            no_monitor,
        } => {
            let mut cfg = load_config();
            if let Some(m) = model {
                cfg.tts_model = m;
            }
            if let Some(v) = voice {
                cfg.reference_id = v;
            }
            if ws {
                cfg.tts_transport = "ws".into();
            }
            if no_monitor {
                cfg.monitor_enabled = false;
            }
            let engine = FishVMicEngine::new(Some(cfg))?;
            let rec = engine.speak(&text, "cli", false, true).await?;
            println!("✓ 已发送到虚拟麦 ({} · {}ms)", rec.model, rec.elapsed_ms);
        }
        Commands::TestMic { repeat, no_monitor } => {
            let mut cfg = load_config();
            if no_monitor {
                cfg.monitor_enabled = false;
            }
            let engine = FishVMicEngine::new(Some(cfg))?;
            println!(
                "✓ 虚拟麦已就绪: {} (PipeWire Node ID: #{}, 状态: {})",
                engine.get_config().node_name,
                engine.vmic.node_id(),
                engine.vmic.state()
            );
            for i in 0..repeat.max(1) {
                println!("▶ 发送测试提示音 ({}/{})...", i + 1, repeat.max(1));
                engine.play_test_tone(0.8, true);
                if i + 1 < repeat {
                    tokio::time::sleep(Duration::from_millis(450)).await;
                }
            }
            println!("✓ 测试完成。");
        }
        Commands::Config { action } => match action {
            ConfigAction::Path => println!("{}", config_path().display()),
            ConfigAction::Show => {
                let cfg = load_config();
                println!("配置文件: {}", config_path().display());
                println!("api_key        = {}", mask_secret(&cfg.resolved_api_key()));
                println!("tts_model      = {}", cfg.tts_model);
                println!("tts_transport  = {}", cfg.tts_transport);
                println!("reference_id   = {}", cfg.reference_id);
                println!("reference_name = {}", cfg.reference_name);
                println!("latency        = {}", cfg.latency);
                println!("speed          = {:.2}", cfg.speed);
                println!("volume         = {:.1} dB", cfg.volume);
                println!("asr_model      = {}", cfg.asr_model);
                println!("node_name      = {}", cfg.node_name);
                println!("channels       = {}", cfg.channels);
                println!("monitor_enabled= {}", cfg.monitor_enabled);
                println!("web_port       = {}", cfg.web_port);
            }
            ConfigAction::Set { key, value } => {
                let mut cfg = load_config();
                let res = cfg.set_key(&key, &value)?;
                save_config(&cfg)?;
                println!("✓ 已更新配置: {key} = {res}");
            }
            ConfigAction::Reset => {
                let cfg = AppConfig::default();
                save_config(&cfg)?;
                println!("✓ 已恢复默认配置: {}", config_path().display());
            }
            ConfigAction::Init => {
                let mut cfg = load_config();
                let ask = |prompt: &str| -> String {
                    print!("{prompt}");
                    let _ = io::stdout().flush();
                    let mut buf = String::new();
                    let _ = io::stdin().read_line(&mut buf);
                    buf.trim().to_string()
                };
                let k = ask(&format!("Fish Audio API Key [{}]: ", mask_secret(&cfg.resolved_api_key())));
                if !k.is_empty() { cfg.api_key = k; }
                let m = ask(&format!("默认 TTS 模型 [{}]: ", cfg.tts_model));
                if !m.is_empty() { cfg.tts_model = m; }
                let p = ask(&format!("Web UI 端口 [{}]: ", cfg.web_port));
                if let Ok(port) = p.parse::<u16>() { cfg.web_port = port; }
                save_config(&cfg)?;
                println!("✓ 配置已保存至 {}", config_path().display());
            }
        },
        Commands::Models {
            search,
            self_only,
            lang,
            sort,
            page,
        } => {
            let cfg = load_config();
            let client = FishAudioClient::new(cfg.resolved_api_key(), cfg.resolved_api_base());
            let (total, items) = client.list_models(&search, self_only, &lang, &sort, page, 20).await?;
            println!("共找到 {total} 个音色 (第 {page} 页):");
            for m in items {
                let mark = if m.has_preview { "▶" } else { "○" };
                println!("  {mark} {} | id={} | {} | {}次", m.title, m.id, m.author, m.task_count);
            }
        }
        Commands::Preview { target } => {
            let engine = FishVMicEngine::new(None)?;
            let m = engine.make_client().get_model(&target).await?;
            println!("▶ 正在本地耳机免费试听: {} (不进虚拟麦)...", m.title);
            let txt = engine.preview_model(&m, true).await?;
            println!("✓ 试听完成: {txt}");
        }
        Commands::Import { target } => {
            let mut cfg = load_config();
            let client = FishAudioClient::new(cfg.resolved_api_key(), cfg.resolved_api_base());
            let m = client.get_model(&target).await?;
            cfg.reference_id = m.id.clone();
            cfg.reference_name = m.title.clone();
            save_config(&cfg)?;
            println!("✓ 已导入并设为当前默认音色: {} ({})", m.title, m.id);
        }
        Commands::Credit => {
            let cfg = load_config();
            let client = FishAudioClient::new(cfg.resolved_api_key(), cfg.resolved_api_base());
            let c = client.get_api_credit().await?;
            println!("Fish Audio API 余额: {}", c.credit);
        }
        Commands::Wivrn { action, target } => {
            let cfg = load_config();
            let st = inspect_wivrn_status(&cfg.node_name);
            match action.as_str() {
                "set-default" => {
                    if let Some(n) = st.vmic_node {
                        let (_, msg) = set_default_source(n.id);
                        println!("{msg}");
                    } else {
                        println!("未检测到运行中的虚拟麦节点 {}", cfg.node_name);
                    }
                }
                "link" => {
                    if let Some(t) = target {
                        let (_, msg) = link_vmic_to_capture_node(&cfg.node_name, &t);
                        println!("{msg}");
                    } else {
                        println!("请通过 --target 指定目标录音流节点名");
                    }
                }
                _ => {
                    println!("WiVRn 头显麦:   {:?}", st.wivrn_source.map(|n| n.name));
                    println!("WiVRn 头显耳机: {:?}", st.wivrn_sink.map(|n| n.name));
                    println!("虚拟麦节点:     {:?}", st.vmic_node.map(|n| format!("{} (#{})", n.name, n.id)));
                    println!("活跃录音流 ({}):", st.capture_streams.len());
                    for c in st.capture_streams {
                        println!("  - {} ({})", c.description, c.name);
                    }
                }
            }
        }
        Commands::Devices => {
            let cfg = load_config();
            let st = inspect_wivrn_status(&cfg.node_name);
            println!("=== PipeWire 输入源 (Sources) ===");
            for s in st.all_sources {
                let mark = if Some(s.id) == st.default_source_id { " ★默认" } else { "" };
                println!("  #{}  {}  [{}]{}", s.id, s.name, s.description, mark);
            }
            println!("=== PipeWire 输出设备 (Sinks) ===");
            for s in st.all_sinks {
                println!("  #{}  {}  [{}]", s.id, s.name, s.description);
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fish_api::{extract_model_id, resolve_fish_pcm_rate};
    use crate::pipewire::{convert_pcm_s16, encode_wav_s16};

    #[test]
    fn test_fish_pcm_rate_snapping() {
        assert_eq!(resolve_fish_pcm_rate(48000), 44100);
        assert_eq!(resolve_fish_pcm_rate(44100), 44100);
        assert_eq!(resolve_fish_pcm_rate(24000), 24000);
    }

    #[test]
    fn test_extract_model_id() {
        assert_eq!(
            extract_model_id("https://fish.audio/m/7f92f8afb8ec43bf81429cc1c9199cb1/"),
            "7f92f8afb8ec43bf81429cc1c9199cb1"
        );
    }

    #[test]
    fn test_pcm_resample_and_wav() {
        let mono_44k: Vec<u8> = (0..4410i16).flat_map(|s| s.to_le_bytes()).collect();
        let stereo_48k = convert_pcm_s16(&mono_44k, 44100, 1, 48000, 2);
        assert!((stereo_48k.len() as i64 - 9600).abs() <= 4);
        let wav = encode_wav_s16(&[0, 1000, -1000], 16000, 1);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
    }

    #[test]
    fn test_config_set_key() {
        let mut cfg = AppConfig::default();
        assert_eq!(cfg.channels, 2);
        assert_eq!(cfg.set_key("speed", "1.25").unwrap(), "1.25");
        assert_eq!(cfg.set_key("monitor_enabled", "false").unwrap(), "false");
        assert!(!cfg.monitor_enabled);
    }
}
