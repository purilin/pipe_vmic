import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic,
  Send,
  Square,
  Sparkles,
  Radio,
  Volume2,
  Zap,
  Headphones,
  Clock,
  Sliders,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import {
  EMOTION_TAGS,
  TTS_MODELS,
  type AppConfig,
  type SpeechRecord,
  type TelemetryState,
  type VoicePreset,
} from '../types';
import {
  cn,
  SPRING_GENTLE,
  SPRING_SNAPPY,
  SegmentedControl,
  SliderRow,
  SpringSwitch,
  VoiceWaveCanvas,
} from './ui';

interface SpeakViewProps {
  config: AppConfig;
  telemetry: TelemetryState;
  history: SpeechRecord[];
  statusText: string;
  onSaveConfig: (next: AppConfig, silent?: boolean) => Promise<void>;
}

export function SpeakView({
  config,
  telemetry,
  history,
  statusText,
  onSaveConfig,
}: SpeakViewProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [pttBusy, setPttBusy] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleSend = async (interrupt = false, overrideText?: string) => {
    const content = (overrideText ?? text).trim();
    if (!content) return;
    setSending(true);
    try {
      await api.speak(content, interrupt, 'keyboard');
      if (!overrideText) setText('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const insertTag = (tag: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => `${prev}${prev ? ' ' : ''}${tag} `);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${tag} ${text.slice(end)}`;
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + tag.length + 1;
      el.setSelectionRange(pos, pos);
    });
  };

  const applyPreset = async (preset: VoicePreset) => {
    const next: AppConfig = {
      ...config,
      tts_model: preset.model || config.tts_model,
      reference_id: preset.reference_id,
      reference_name: preset.name,
      speed: preset.speed,
      volume: preset.volume,
      temperature: preset.temperature,
      top_p: preset.top_p,
      latency: preset.latency || config.latency,
      language: preset.language,
    };
    await onSaveConfig(next, true);
    toast.success(`已切换预设：${preset.name}`);
  };

  const startPtt = async () => {
    if (telemetry.ptt || pttBusy) return;
    try {
      await api.pttStart();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const stopPtt = async () => {
    if (!telemetry.ptt || pttBusy) return;
    setPttBusy(true);
    try {
      const res = await api.pttStop();
      if (res.text && !config.stt_auto_send) {
        setText((prev) => (prev ? `${prev} ${res.text}` : res.text));
        toast.success(`识别完成 (${res.duration_ms}ms)`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPttBusy(false);
    }
  };

  const toggleVad = async (enabled: boolean) => {
    try {
      await api.setVad(enabled);
      toast.success(enabled ? '已开启 VAD 自动语音识别' : '已关闭 VAD 自动监听');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Main Left Column */}
      <div className="space-y-5 lg:col-span-8">
        {/* Live Acoustic Visualizer + Composer */}
        <motion.div
          layout
          transition={SPRING_GENTLE}
          className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111114]/95 shadow-2xl shadow-black/40"
        >
          {/* Acoustic Canvas Strip */}
          <div className="relative h-28 border-b border-white/[0.06] bg-gradient-to-b from-zinc-900/60 to-transparent px-5 pt-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full transition-colors',
                    telemetry.ptt
                      ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                      : telemetry.muted
                        ? 'bg-zinc-600'
                        : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                  )}
                />
                <span className="font-medium text-zinc-200">
                  {config.reference_name || '默认音色'}
                </span>
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                  {config.tts_model} · {config.tts_transport.toUpperCase()}
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10px] text-zinc-500">
                <span>OUT {Math.round(telemetry.out * 100)}%</span>
                <span>IN {Math.round(telemetry.in * 100)}%</span>
                {statusText && <span className="text-zinc-300">{statusText}</span>}
              </div>
            </div>

            <div className="h-[74px] w-full">
              <VoiceWaveCanvas
                outLevel={telemetry.out}
                inLevel={telemetry.in}
                muted={telemetry.muted}
                ptt={telemetry.ptt}
                vad={telemetry.vad}
              />
            </div>
          </div>

          {/* Composer Area */}
          <div className="p-4">
            <textarea
              ref={textareaRef}
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend(e.ctrlKey || e.metaKey);
                }
              }}
              placeholder="输入要说的话，Enter 发送到虚拟麦克风 · Ctrl+Enter 打断并插播 · Shift+Enter 换行"
              className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-zinc-100 placeholder-zinc-600 outline-none"
            />

            {/* Emotion Tags */}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-zinc-500">语气标签</span>
              {EMOTION_TAGS.map((item) => (
                <motion.button
                  key={item.tag}
                  whileTap={{ scale: 0.94 }}
                  type="button"
                  onClick={() => insertTag(item.tag)}
                  className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-400 transition-colors hover:border-white/15 hover:bg-white/[0.08] hover:text-zinc-100"
                >
                  <span className="font-mono text-zinc-500">{item.tag}</span> {item.label}
                </motion.button>
              ))}
            </div>

            {/* Action Footer */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3.5">
              <div className="flex items-center gap-2">
                {/* Hold-to-Talk PTT */}
                <div className="relative">
                  {telemetry.ptt && (
                    <motion.span
                      initial={{ scale: 0.9, opacity: 0.7 }}
                      animate={{ scale: 1.5, opacity: 0 }}
                      transition={{ duration: 1.1, repeat: Infinity }}
                      className="pointer-events-none absolute inset-0 rounded-xl border border-amber-400/70"
                    />
                  )}
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onMouseDown={startPtt}
                    onMouseUp={stopPtt}
                    onMouseLeave={() => telemetry.ptt && stopPtt()}
                    onTouchStart={(e) => {
                      e.preventDefault();
                      startPtt();
                    }}
                    onTouchEnd={stopPtt}
                    className={cn(
                      'relative inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors select-none',
                      telemetry.ptt
                        ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                        : 'border-white/[0.09] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                    )}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    {telemetry.ptt ? '松开结束识别' : '按住说话 (PTT)'}
                  </motion.button>
                </div>

                {/* VAD Toggle */}
                <button
                  type="button"
                  onClick={() => toggleVad(!telemetry.vad)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors',
                    telemetry.vad
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                  )}
                >
                  <Radio className="h-3.5 w-3.5" />
                  VAD {telemetry.vad ? '监听中' : '关闭'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  onClick={() => api.interrupt()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs text-zinc-400 transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300"
                >
                  <Square className="h-3 w-3 fill-current" />
                  打断
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  disabled={sending || !text.trim()}
                  onClick={() => handleSend(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition-all hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  发送到虚拟麦
                </motion.button>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Quick Phrases */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Zap className="h-3.5 w-3.5 text-zinc-500" />
              快捷短语（点击即刻播报）
            </span>
            <span className="text-[11px] text-zinc-600">可在「设置」自定义</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {config.quick_phrases.map((phrase, idx) => (
              <motion.button
                key={`${phrase}-${idx}`}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                type="button"
                onClick={() => handleSend(true, phrase)}
                className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-1.5 text-left text-xs text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
              >
                {phrase}
              </motion.button>
            ))}
          </div>
        </div>

        {/* Speech History */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Clock className="h-3.5 w-3.5 text-zinc-500" />
              播报记录
            </span>
            <span className="font-mono text-[11px] text-zinc-600">{history.length} 条</span>
          </div>
          {history.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-600">
              还没有播报记录，输入一句话试试吧。
            </div>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              <AnimatePresence initial={false}>
                {[...history].reverse().map((item, idx) => (
                  <motion.div
                    key={`${item.timestamp}-${idx}`}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => handleSend(false, item.text)}
                    title="点击重播"
                    className="group flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.05] bg-zinc-950/60 px-3.5 py-2.5 transition-colors hover:border-white/15 hover:bg-zinc-900/70"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-zinc-200">{item.text}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-zinc-500">
                        <span>{item.timestamp}</span>
                        <span>·</span>
                        <span>{item.voice_name}</span>
                        <span>·</span>
                        <span>{item.model}</span>
                        <span>·</span>
                        <span>{item.elapsed_ms}ms</span>
                      </div>
                    </div>
                    <span className="mt-0.5 text-[10px] text-zinc-600 opacity-0 transition-opacity group-hover:opacity-100">
                      重播 ↵
                    </span>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>

      {/* Right Control Sidebar */}
      <div className="space-y-5 lg:col-span-4">
        {/* Quick Model & Transport */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/90 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Sliders className="h-3.5 w-3.5 text-zinc-500" />
              实时语音参数
            </span>
            <SegmentedControl
              id="transport"
              value={config.tts_transport as 'http' | 'ws'}
              onChange={(v) => onSaveConfig({ ...config, tts_transport: v }, true)}
              options={[
                { value: 'http', label: 'HTTP' },
                { value: 'ws', label: 'WS Live' },
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] text-zinc-500">Fish Audio TTS 模型</label>
            <select
              value={config.tts_model}
              onChange={(e) => onSaveConfig({ ...config, tts_model: e.target.value }, true)}
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none focus:border-white/25"
            >
              {TTS_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} — {m.note}
                </option>
              ))}
            </select>
          </div>

          <SliderRow
            label="语速"
            value={config.speed}
            min={0.5}
            max={2.0}
            step={0.05}
            format={(v) => `${v.toFixed(2)}x`}
            onChange={(v) => onSaveConfig({ ...config, speed: v }, true)}
          />

          <SliderRow
            label="表现力 (Temperature)"
            value={config.temperature}
            min={0.1}
            max={1.0}
            step={0.05}
            format={(v) => v.toFixed(2)}
            onChange={(v) => onSaveConfig({ ...config, temperature: v }, true)}
          />

          <div className="border-t border-white/[0.06] pt-3 space-y-3">
            <SliderRow
              label="虚拟麦输出增益"
              value={config.mic_gain}
              min={0.1}
              max={2.0}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onSaveConfig({ ...config, mic_gain: v }, true)}
            />

            <div className="flex items-center justify-between pt-1">
              <span className="flex items-center gap-1.5 text-xs text-zinc-300">
                <Headphones className="h-3.5 w-3.5 text-zinc-500" />
                本地耳机监听
              </span>
              <SpringSwitch
                checked={config.monitor_enabled}
                onChange={(v) => onSaveConfig({ ...config, monitor_enabled: v }, true)}
              />
            </div>

            {config.monitor_enabled && (
              <SliderRow
                label="监听音量"
                value={config.monitor_gain}
                min={0.05}
                max={1.5}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => onSaveConfig({ ...config, monitor_gain: v }, true)}
              />
            )}
          </div>
        </div>

        {/* Presets */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/90 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-zinc-500" />
              音色预设
            </span>
            <span className="font-mono text-[10px] text-zinc-600">{config.presets.length}</span>
          </div>
          <div className="space-y-2">
            {config.presets.map((p, i) => {
              const active =
                p.reference_id === config.reference_id && p.name === config.reference_name;
              return (
                <motion.button
                  key={`${p.name}-${i}`}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors',
                    active
                      ? 'border-zinc-200/40 bg-zinc-100/[0.08] text-white'
                      : 'border-white/[0.06] bg-zinc-950/60 text-zinc-300 hover:border-white/15 hover:bg-zinc-900/70'
                  )}
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium">{p.name}</div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
                      {p.model} · {p.speed}x · {p.latency}
                    </div>
                  </div>
                  {active && <Volume2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                </motion.button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
