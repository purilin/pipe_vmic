import React, { useEffect, useRef, useState } from 'react';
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
  Languages,
  Plus,
  X,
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

const COMMON_POLYPHONES: { char: string; readings: { pinyin: string; hint: string }[] }[] = [
  { char: '行', readings: [{ pinyin: 'hang2', hint: '银行' }, { pinyin: 'xing2', hint: '行走' }] },
  { char: '乐', readings: [{ pinyin: 'yue4', hint: '音乐' }, { pinyin: 'le4', hint: '快乐' }] },
  { char: '重', readings: [{ pinyin: 'chong2', hint: '重新' }, { pinyin: 'zhong4', hint: '重要' }] },
  { char: '长', readings: [{ pinyin: 'chang2', hint: '长短' }, { pinyin: 'zhang3', hint: '成长' }] },
  { char: '还', readings: [{ pinyin: 'hai2', hint: '还有' }, { pinyin: 'huan2', hint: '归还' }] },
  { char: '觉', readings: [{ pinyin: 'jue2', hint: '觉得' }, { pinyin: 'jiao4', hint: '睡觉' }] },
  { char: '调', readings: [{ pinyin: 'tiao2', hint: '调整' }, { pinyin: 'diao4', hint: '声调' }] },
  { char: '数', readings: [{ pinyin: 'shu4', hint: '数字' }, { pinyin: 'shu3', hint: '数数' }] },
];

const TONES = [
  { num: '1', mark: 'ˉ', label: '一声' },
  { num: '2', mark: 'ˊ', label: '二声' },
  { num: '3', mark: 'ˇ', label: '三声' },
  { num: '4', mark: 'ˋ', label: '四声' },
  { num: '5', mark: '·', label: '轻声' },
] as const;

const TOKEN_REGEX = /(<\|phoneme_start\|>.*?<\|phoneme_end\|>|\[[a-zA-Z0-9_\- ]+\])/g;

function hasSpecialTokens(raw: string): boolean {
  return raw.includes('<|phoneme_start|>') || /\[[a-zA-Z0-9_\- ]+\]/.test(raw);
}

/**
 * Renders raw Fish Audio markup cleanly:
 * `<|phoneme_start|>hang2<|phoneme_end|>` -> sleek inline phonetic badge `hang2`
 * `[laugh]` -> subtle emotion tag chip
 */
function RichSpeechText({
  text,
  onRemovePhoneme,
}: {
  text: string;
  onRemovePhoneme?: (token: string, occurrenceIdx: number) => void;
}) {
  const parts = text.split(TOKEN_REGEX);
  let phonemeIdx = 0;

  return (
    <span className="inline leading-relaxed break-words">
      {parts.map((part, i) => {
        if (!part) return null;
        if (part.startsWith('<|phoneme_start|>') && part.endsWith('<|phoneme_end|>')) {
          const inner = part.slice('<|phoneme_start|>'.length, -'<|phoneme_end|>'.length).trim();
          const currentIdx = phonemeIdx++;
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 align-baseline font-mono text-[11px] font-medium text-amber-200"
            >
              <span>{inner}</span>
              {onRemovePhoneme && (
                <button
                  type="button"
                  title="移除此注音"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemovePhoneme(part, currentIdx);
                  }}
                  className="text-amber-300/60 hover:text-amber-100"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </span>
          );
        }
        if (part.startsWith('[') && part.endsWith(']')) {
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center rounded-md border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 align-baseline font-mono text-[10px] text-emerald-300"
            >
              {part.slice(1, -1)}
            </span>
          );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </span>
  );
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

  // Phoneme popover state
  const [phonemeOpen, setPhonemeOpen] = useState(false);
  const [pinyinInput, setPinyinInput] = useState('');
  const [selectedTone, setSelectedTone] = useState<string>('2');

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pinyinInputRef = useRef<HTMLInputElement | null>(null);

  // ChatGPT-style global type-to-focus: typing anywhere on the Speak page
  // immediately routes keystrokes, IME composition, and paste into the composer.
  useEffect(() => {
    textareaRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      const el = textareaRef.current;
      if (!el) return;

      const active = document.activeElement as HTMLElement | null;
      if (active === el) return;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)
      ) {
        return;
      }

      // Allow Ctrl/Cmd+V paste straight into the composer when nothing is focused
      const isPaste = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v';
      if (isPaste) {
        el.focus();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Avoid hijacking Space/Enter when a button is explicitly focused
      if (active?.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) {
        return;
      }

      const isPrintable = e.key.length === 1;
      const isIme = e.key === 'Process' || e.isComposing;
      const isBackspace = e.key === 'Backspace';

      if (isPrintable || isIme || isBackspace) {
        el.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => `${prev}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${snippet}${text.slice(end)}`;
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const insertTag = (tag: string) => {
    insertAtCursor(`${tag} `);
  };

  const insertPhoneme = (rawPinyin?: string) => {
    const cleaned = (rawPinyin ?? pinyinInput).trim().toLowerCase();
    if (!cleaned) return;
    // If user didn't already end with a tone digit 1-5, append selectedTone
    const finalPhoneme = /[1-5]$/.test(cleaned) ? cleaned : `${cleaned}${selectedTone}`;
    insertAtCursor(`<|phoneme_start|>${finalPhoneme}<|phoneme_end|>`);
    if (!rawPinyin) {
      setPinyinInput('');
    }
  };

  const removePhonemeOccurrence = (token: string, targetIdx: number) => {
    let seen = 0;
    const next = text.replace(/<\|phoneme_start\|>.*?<\|phoneme_end\|>/g, (match) => {
      if (seen++ === targetIdx && match === token) {
        return '';
      }
      return match;
    });
    setText(next);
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
              placeholder="直接打字即可输入，Enter 发送到虚拟麦 · Ctrl+Enter 打断并插播 · Shift+Enter 换行"
              className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-zinc-100 placeholder-zinc-600 outline-none"
            />

            {/* Clean Rendered Preview Strip (hides raw <|phoneme_start|> tags!) */}
            <AnimatePresence>
              {hasSpecialTokens(text) && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={SPRING_SNAPPY}
                  className="overflow-hidden"
                >
                  <div className="mt-2 rounded-xl border border-white/[0.06] bg-zinc-950/75 px-3 py-2 text-xs text-zinc-200">
                    <span className="mr-2 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                      预览
                    </span>
                    <RichSpeechText text={text} onRemovePhoneme={removePhonemeOccurrence} />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Emotion Tags + Chinese Phoneme Trigger */}
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <motion.button
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={() => {
                  const next = !phonemeOpen;
                  setPhonemeOpen(next);
                  if (next) {
                    requestAnimationFrame(() => pinyinInputRef.current?.focus());
                  }
                }}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
                  phonemeOpen
                    ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                    : 'border-amber-400/25 bg-amber-400/[0.06] text-amber-300/90 hover:border-amber-400/45 hover:bg-amber-400/15'
                )}
              >
                <Languages className="h-3 w-3" />
                中文注音
              </motion.button>

              <span className="mx-0.5 h-3 w-px bg-white/10" />

              {EMOTION_TAGS.map((item) => (
                <motion.button
                  key={item.tag}
                  whileTap={{ scale: 0.94 }}
                  type="button"
                  onClick={() => insertTag(item.tag)}
                  className="rounded-md border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[11px] text-zinc-400 transition-colors hover:border-white/15 hover:bg-white/[0.08] hover:text-zinc-100"
                >
                  {item.label}
                </motion.button>
              ))}
            </div>

            {/* Animated Chinese Phoneme Builder Drawer */}
            <AnimatePresence>
              {phonemeOpen && (
                <motion.div
                  initial={{ opacity: 0, height: 0, y: -4 }}
                  animate={{ opacity: 1, height: 'auto', y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -4 }}
                  transition={SPRING_SNAPPY}
                  className="overflow-hidden"
                >
                  <div className="mt-2.5 rounded-xl border border-amber-400/20 bg-zinc-950/90 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={pinyinInputRef}
                        type="text"
                        value={pinyinInput}
                        onChange={(e) => setPinyinInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            insertPhoneme();
                          } else if (e.key === 'Escape') {
                            setPhonemeOpen(false);
                            textareaRef.current?.focus();
                          }
                        }}
                        placeholder="输入拼音，如 hang 或 hang2（回车插入）"
                        className="min-w-[170px] flex-1 rounded-lg border border-white/[0.09] bg-[#111114] px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-amber-400/50"
                      />

                      {/* 5 Tone Selector Pills */}
                      <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-[#111114] p-0.5">
                        {TONES.map((t) => {
                          const active = selectedTone === t.num;
                          return (
                            <button
                              key={t.num}
                              type="button"
                              title={t.label}
                              onClick={() => setSelectedTone(t.num)}
                              className={cn(
                                'rounded-md px-2 py-1 font-mono text-[11px] transition-colors',
                                active
                                  ? 'bg-amber-400/20 font-semibold text-amber-200'
                                  : 'text-zinc-500 hover:text-zinc-200'
                              )}
                            >
                              {t.num}
                              <span className="ml-0.5 text-[10px] opacity-75">{t.mark}</span>
                            </button>
                          );
                        })}
                      </div>

                      <motion.button
                        whileTap={{ scale: 0.95 }}
                        type="button"
                        disabled={!pinyinInput.trim()}
                        onClick={() => insertPhoneme()}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-400/90 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-35"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        插入
                      </motion.button>
                    </div>

                    {/* Common Polyphone Quick-Picks */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[10px] text-zinc-500">常用多音字</span>
                      {COMMON_POLYPHONES.map((item) => (
                        <div
                          key={item.char}
                          className="inline-flex items-center rounded-lg border border-white/[0.07] bg-white/[0.02] p-0.5 text-[11px]"
                        >
                          <span className="px-1.5 font-medium text-zinc-300">{item.char}</span>
                          {item.readings.map((r) => (
                            <button
                              key={r.pinyin}
                              type="button"
                              title={`插入 ${r.pinyin} (${r.hint})`}
                              onClick={() => insertPhoneme(r.pinyin)}
                              className="rounded px-1.5 py-0.5 font-mono text-[10px] text-amber-300/80 transition-colors hover:bg-amber-400/15 hover:text-amber-200"
                            >
                              {r.pinyin}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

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
                <RichSpeechText text={phrase} />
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
              还没有播报记录，直接打字试试吧。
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
                      <p className="text-sm text-zinc-200">
                        <RichSpeechText text={item.text} />
                      </p>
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
                      {p.model} · {Number(p.speed).toFixed(2)}x · {p.latency}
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
