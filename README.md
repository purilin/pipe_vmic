# pipe-vmic (Rust + Web UI + Codex-style TUI + Native libpipewire)

基于原生 **`libpipewire-0.3`** + **Rust 异步后端** 的 Linux / NixOS 虚拟麦克风，完整接入 **Fish Audio TTS / ASR / 音色库 / 免费试听 / 克隆 API**，支持 **简约动效 Web UI**、**Codex 风格全屏 TUI**、**CLI** 与 **WiVRn PCVR / VRChat** 一键音频路由。

## 核心特性
- **原生 PipeWire 虚拟麦（零转圈、零 WirePlumber 抢连）**：`native/pw_vmic.c` 通过 `support.null-audio-sink` (`Audio/Source/Virtual`) + `pw_registry` + `link-factory` 按声道显式建链（`FL↔FL`、`FR↔FR`、`MONO↔MONO`），关闭 feeder `autoconnect` 并从 `node_name` 派生节点名防撞名。
- **简约全动效 Web UI（`pipe-vmic web` / `pipe-vmic gui`）**：本地端口 `http://127.0.0.1:17420`，60fps Canvas 流体声球与正弦波、弹簧胶囊导航、iOS 弹簧开关、非阻塞浮动 Toast、30fps WebSocket 实时电平推流。
- **Codex 风格原生 TUI（`pipe-vmic tui`）**：基于 `ratatui`，顶部 20fps 实时声波，输入 `/` 弹出内联命令面板（`↑/↓` 选、`Tab` 补全、`Enter` 执行），`Ctrl+P` 音色库弹窗支持 `Space` 免费耳机试听。
- **全量 Fish Audio API**：S3 Pro / S3 Pro Free / Drama 3 / S2.1 Pro / S2 Pro / WebSocket Live / 自动 44.1kHz→48kHz 重采样 / Transcribe 2 Pro & 1 Pro（热词表、书面口语、多说话人、事件标注）/ 音色搜索、链接导入、本地克隆、免费官方样本试听、余额查询。
- **NixOS 开箱即用**：`flake.nix` 零 Qt 依赖、全走官方二进制缓存。

## 快速开始（NixOS）
```bash
nix develop

# 启动简约全动效 Web UI（自动在浏览器打开 http://127.0.0.1:17420）
pipe-vmic web

# 启动 Codex 风格全屏终端 TUI
pipe-vmic tui

# 零额度测试虚拟麦克风是否正常出声
pipe-vmic test-mic

# CLI 配置与播报
pipe-vmic config set api_key <你的_FISH_API_KEY>
pipe-vmic speak "你好呀，我是 FishAudio 虚拟麦克风"
```
