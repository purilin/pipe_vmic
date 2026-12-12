import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  CornerDownLeft,
  ChevronDown,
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

const EMOTION_LABEL_MAP: Record<string, string> = Object.fromEntries(
  EMOTION_TAGS.map((e) => [e.tag, e.label])
);

const TOKEN_REGEX = /(<\|phoneme_start\|>.*?<\|phoneme_end\|>|@[a-zA-Z]{1,6}[1-5]\b|\[[a-zA-Z0-9_\- ]+\])/g;

function expandInlinePhonemes(raw: string): string {
  return raw.replace(
    /@([a-zA-Z]{1,6}[1-5])\b/g,
    (_, p: string) => `<|phoneme_start|>${p.toLowerCase()}<|phoneme_end|>`
  );
}

/**
 * Renders raw Fish Audio markup cleanly in quick phrases and speech history.
 */
function RichSpeechText({ text }: { text: string }) {
  const parts = text.split(TOKEN_REGEX);
  return (
    <span className="inline leading-relaxed break-words">
      {parts.map((part, i) => {
        if (!part) return null;
        if (
          (part.startsWith('<|phoneme_start|>') && part.endsWith('<|phoneme_end|>')) ||
          /^@[a-zA-Z]{1,6}[1-5]$/.test(part)
        ) {
          const inner = part.startsWith('@')
            ? part.slice(1).toLowerCase()
            : part.slice('<|phoneme_start|>'.length, -'<|phoneme_end|>'.length).trim();
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center rounded-md border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 align-baseline font-mono text-[11px] font-medium text-amber-200"
            >
              {inner}
            </span>
          );
        }
        if (part.startsWith('[') && part.endsWith(']')) {
          const cnLabel = EMOTION_LABEL_MAP[part] || part.slice(1, -1);
          return (
            <span
              key={i}
              className="mx-0.5 inline-flex items-center rounded-md border border-emerald-400/25 bg-emerald-400/10 px-1.5 py-0.5 align-baseline text-[10px] font-medium text-emerald-300"
            >
              {cnLabel}
            </span>
          );
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </span>
  );
}

/** Serialize our contentEditable rich-chip editor back to raw Fish Audio text */
function serializeEditor(root: HTMLElement | null): string {
  if (!root) return '';
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent || '').replace(/\u200B/g, '');
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const token = el.dataset.token;
      if (token) {
        out += token;
        return;
      }
      if (el.tagName === 'BR') {
        out += '\n';
        return;
      }
      if (el.tagName === 'DIV' && out.length > 0 && !out.endsWith('\n')) {
        out += '\n';
      }
      el.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return out;
}

/** Create an atomic visual chip DOM element inserted right inside the composer */
function createTokenChip(kind: 'phoneme' | 'emotion', label: string, rawToken: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.token = rawToken;
  span.className =
    kind === 'phoneme'
      ? 'mx-0.5 inline-flex select-none items-center rounded-md border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 align-baseline font-mono text-[12px] font-medium text-amber-200'
      : 'mx-0.5 inline-flex select-none items-center rounded-md border border-emerald-400/30 bg-emerald-400/15 px-1.5 py-0.5 align-baseline text-[11px] font-medium text-emerald-300';
  span.textContent = label;
  return span;
}

interface SlashOption {
  id: string;
  kind: 'phoneme' | 'emotion';
  label: string;
  chipLabel: string;
  hint: string;
  rawToken: string;
}

interface ActiveSlashInfo {
  node: Text;
  startOffset: number;
  endOffset: number;
  query: string;
}

export function SpeakView({
  config,
  telemetry,
  history,
  statusText,
  onSaveConfig,
}: SpeakViewProps) {
  const [hasContent, setHasContent] = useState(false);
  const [sending, setSending] = useState(false);
  const [pttBusy, setPttBusy] = useState(false);
  const [paramsOpen, setParamsOpen] = useState(false);

  // Keyboard-driven inline slash palette
  const [activeSlash, setActiveSlash] = useState<ActiveSlashInfo | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);

  // Phoneme drawer state (toggleable via Alt+P or Ctrl+;)
  const [phonemeOpen, setPhonemeOpen] = useState(false);
  const [pinyinInput, setPinyinInput] = useState('');
  const [selectedTone, setSelectedTone] = useState<string>('2');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const pinyinInputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);
  const savedRangeRef = useRef<Range | null>(null);

  const slashOptions = useMemo<SlashOption[]>(() => {
    if (!activeSlash) return [];
    const q = activeSlash.query;
    const opts: SlashOption[] = [];

    if (/^[a-z]{1,6}[1-5]$/.test(q)) {
      opts.push({
        id: `ph-exact-${q}`,
        kind: 'phoneme',
        label: q,
        chipLabel: q,
        hint: `注音 ‹${q}›`,
        rawToken: `<|phoneme_start|>${q}<|phoneme_end|>`,
      });
    } else if (/^[a-z]{1,6}$/.test(q)) {
      const exactEmotion = EMOTION_TAGS.some((e) => e.tag.slice(1, -1) === q);
      if (!exactEmotion) {
        for (const t of TONES.slice(0, 4)) {
          opts.push({
            id: `ph-${q}${t.num}`,
            kind: 'phoneme',
            label: `${q}${t.num}`,
            chipLabel: `${q}${t.num}`,
            hint: `${t.label} ${t.mark}`,
            rawToken: `<|phoneme_start|>${q}${t.num}<|phoneme_end|>`,
          });
        }
      }
    }

    for (const item of EMOTION_TAGS) {
      const name = item.tag.slice(1, -1);
      if (!q || name.startsWith(q) || item.label.includes(q)) {
        opts.push({
          id: `emo-${name}`,
          kind: 'emotion',
          label: item.label,
          chipLabel: item.label,
          hint: item.tag,
          rawToken: `${item.tag} `,
        });
      }
    }

    if (opts.length < 8) {
      for (const poly of COMMON_POLYPHONES) {
        for (const r of poly.readings) {
          if (!q || r.pinyin.startsWith(q)) {
            if (!opts.some((o) => o.chipLabel === r.pinyin)) {
              opts.push({
                id: `poly-${r.pinyin}`,
                kind: 'phoneme',
                label: `${poly.char} · ${r.pinyin}`,
                chipLabel: r.pinyin,
                hint: r.hint,
                rawToken: `<|phoneme_start|>${r.pinyin}<|phoneme_end|>`,
              });
            }
          }
        }
      }
    }

    return opts.slice(0, 8);
  }, [activeSlash]);

  useEffect(() => {
    setSlashIdx(0);
  }, [activeSlash?.query]);

  const placeCaretAtEnd = (el: HTMLElement) => {
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  };

  const detectSlashAtCaret = () => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setActiveSlash(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer)) {
      setActiveSlash(null);
      return;
    }
    savedRangeRef.current = range.cloneRange();

    if (range.startContainer.nodeType !== Node.TEXT_NODE) {
      setActiveSlash(null);
      return;
    }
    const textNode = range.startContainer as Text;
    const before = (textNode.textContent || '').slice(0, range.startOffset);
    const match = before.match(/\/([a-zA-Z0-9]*)$/);
    if (!match) {
      setActiveSlash(null);
      return;
    }
    setActiveSlash({
      node: textNode,
      startOffset: range.startOffset - match[0].length,
      endOffset: range.startOffset,
      query: match[1].toLowerCase(),
    });
  };

  const syncEditorState = () => {
    const raw = serializeEditor(editorRef.current).trim();
    setHasContent(raw.length > 0);
    detectSlashAtCaret();
  };

  const insertChipAtRange = (
    kind: 'phoneme' | 'emotion',
    chipLabel: string,
    rawToken: string,
    replaceSlash?: ActiveSlashInfo
  ) => {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    const sel = window.getSelection();
    if (!sel) return;

    let range: Range;
    if (replaceSlash && root.contains(replaceSlash.node)) {
      range = document.createRange();
      range.setStart(replaceSlash.node, replaceSlash.startOffset);
      range.setEnd(replaceSlash.node, replaceSlash.endOffset);
      range.deleteContents();
    } else if (sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).startContainer)) {
      range = sel.getRangeAt(0);
      range.deleteContents();
    } else if (savedRangeRef.current && root.contains(savedRangeRef.current.startContainer)) {
      range = savedRangeRef.current.cloneRange();
      range.deleteContents();
    } else {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }

    const chip = createTokenChip(kind, chipLabel, rawToken);
    const spacer = document.createTextNode('\u200B');
    range.insertNode(spacer);
    range.insertNode(chip);

    // Place caret cleanly right after the chip + zero-width anchor
    const after = document.createRange();
    after.setStartAfter(spacer);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    savedRangeRef.current = after.cloneRange();

    setActiveSlash(null);
    setHasContent(true);
  };

  // ChatGPT-style global type-to-focus + Alt+P / Ctrl+; shortcut
  useEffect(() => {
    editorRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.altKey && e.key.toLowerCase() === 'p') || (e.ctrlKey && e.key === ';')) {
        e.preventDefault();
        setPhonemeOpen((prev) => {
          const next = !prev;
          requestAnimationFrame(() => {
            if (next) pinyinInputRef.current?.focus();
            else editorRef.current?.focus();
          });
          return next;
        });
        return;
      }

      const el = editorRef.current;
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

      const isPaste = (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'v';
      if (isPaste) {
        placeCaretAtEnd(el);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (active?.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) {
        return;
      }

      const isPrintable = e.key.length === 1;
      const isIme = e.key === 'Process' || e.isComposing;
      const isBackspace = e.key === 'Backspace';

      if (isPrintable || isIme || isBackspace) {
        placeCaretAtEnd(el);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSend = async (interrupt = false, overrideText?: string) => {
    const rawContent = (overrideText ?? serializeEditor(editorRef.current)).trim();
    if (!rawContent) return;
    const content = expandInlinePhonemes(rawContent);
    setSending(true);
    try {
      await api.speak(content, interrupt, 'keyboard');
      if (!overrideText && editorRef.current) {
        editorRef.current.innerHTML = '';
        setHasContent(false);
        setActiveSlash(null);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const insertPhoneme = (rawPinyin?: string, closeAfter = false) => {
    const cleaned = (rawPinyin ?? pinyinInput).trim().toLowerCase();
    if (!cleaned) return;
    const finalPhoneme = /[1-5]$/.test(cleaned) ? cleaned : `${cleaned}${selectedTone}`;
    insertChipAtRange('phoneme', finalPhoneme, `<|phoneme_start|>${finalPhoneme}<|phoneme_end|>`);
    if (!rawPinyin) setPinyinInput('');
    if (closeAfter) setPhonemeOpen(false);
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
      if (res.text && !config.stt_auto_send && editorRef.current) {
        editorRef.current.appendChild(document.createTextNode(res.text));
        syncEditorState();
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
    <div className="space-y-5">
      {/* HERO COMPOSER CARD (Input-First Centerpiece) */}
      <motion.div
        layout
        transition={SPRING_GENTLE}
        className="overflow-visible rounded-2xl border border-white/[0.09] bg-[#111114]/95 shadow-2xl shadow-black/50"
      >
        {/* Slim Integrated Acoustic Header */}
        <div className="relative flex h-14 items-center justify-between gap-4 overflow-hidden rounded-t-2xl border-b border-white/[0.06] bg-zinc-950/60 px-5">
          <div className="z-10 flex items-center gap-2.5">
            <span
              className={cn(
                'h-2 w-2 rounded-full transition-colors',
                telemetry.ptt
                  ? 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.95)]'
                  : telemetry.muted
                    ? 'bg-zinc-600'
                    : 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
              )}
            />
            <span className="text-xs font-medium text-zinc-100">
              {config.reference_name || '默认音色'}
            </span>
            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              {config.tts_model} · {config.tts_transport.toUpperCase()}
            </span>
            {statusText && (
              <span className="hidden text-[11px] text-zinc-400 sm:inline">{statusText}</span>
            )}
          </div>

          <div className="pointer-events-none absolute inset-x-0 top-0 h-full opacity-75">
            <VoiceWaveCanvas
              outLevel={telemetry.out}
              inLevel={telemetry.in}
              muted={telemetry.muted}
              ptt={telemetry.ptt}
              vad={telemetry.vad}
            />
          </div>

          <div className="z-10 flex items-center gap-2">
            <span className="hidden font-mono text-[10px] text-zinc-500 sm:inline">
              OUT {Math.round(telemetry.out * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setParamsOpen((v) => !v)}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-colors',
                paramsOpen
                  ? 'border-white/20 bg-white/[0.1] text-white'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-100'
              )}
            >
              <Sliders className="h-3 w-3" />
              调音
              <ChevronDown
                className={cn('h-3 w-3 transition-transform', paramsOpen && 'rotate-180')}
              />
            </button>
          </div>
        </div>

        {/* Collapsible Slim Voice Tuning Drawer */}
        <AnimatePresence>
          {paramsOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING_SNAPPY}
              className="overflow-hidden border-b border-white/[0.06] bg-zinc-950/50"
            >
              <div className="grid grid-cols-1 gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">模型与传输</span>
                    <SegmentedControl
                      id="transport"
                      value={config.tts_transport as 'http' | 'ws'}
                      onChange={(v) => onSaveConfig({ ...config, tts_transport: v }, true)}
                      options={[
                        { value: 'http', label: 'HTTP' },
                        { value: 'ws', label: 'WS' },
                      ]}
                    />
                  </div>
                  <select
                    value={config.tts_model}
                    onChange={(e) => onSaveConfig({ ...config, tts_model: e.target.value }, true)}
                    className="w-full rounded-lg border border-white/[0.08] bg-[#111114] px-2.5 py-1.5 text-xs text-zinc-200 outline-none"
                  >
                    {TTS_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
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
                  label="表现力"
                  value={config.temperature}
                  min={0.1}
                  max={1.0}
                  step={0.05}
                  format={(v) => v.toFixed(2)}
                  onChange={(v) => onSaveConfig({ ...config, temperature: v }, true)}
                />

                <div className="space-y-2">
                  <SliderRow
                    label="虚拟麦增益"
                    value={config.mic_gain}
                    min={0.1}
                    max={2.0}
                    step={0.05}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => onSaveConfig({ ...config, mic_gain: v }, true)}
                  />
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1 text-zinc-400">
                      <Headphones className="h-3 w-3" /> 耳机监听
                    </span>
                    <SpringSwitch
                      checked={config.monitor_enabled}
                      onChange={(v) => onSaveConfig({ ...config, monitor_enabled: v }, true)}
                    />
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Rich Inline Chip Composer */}
        <div className="relative p-5">
          <div className="relative min-h-[112px]">
            {!hasContent && (
              <div className="pointer-events-none absolute inset-0 text-[16px] leading-relaxed text-zinc-600 select-none">
                直接打字说话 · 敲 <span className="font-mono text-zinc-400">/</span> 插入语气或中文注音（Tab 切换 / Enter 渲染为胶囊）· Enter 发送
              </div>
            )}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
                syncEditorState();
              }}
              onInput={syncEditorState}
              onClick={detectSlashAtCaret}
              onKeyUp={detectSlashAtCaret}
              onPaste={(e) => {
                e.preventDefault();
                const plain = e.clipboardData.getData('text/plain');
                document.execCommand('insertText', false, plain);
                syncEditorState();
              }}
              onKeyDown={(e) => {
                if (isComposingRef.current || e.nativeEvent.isComposing) return;

                // Full keyboard control for inline `/` slash command palette
                if (activeSlash && slashOptions.length > 0) {
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    if (e.shiftKey) {
                      setSlashIdx((i) => (i - 1 + slashOptions.length) % slashOptions.length);
                    } else {
                      setSlashIdx((i) => (i + 1) % slashOptions.length);
                    }
                    return;
                  }
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashIdx((i) => (i + 1) % slashOptions.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashIdx((i) => (i - 1 + slashOptions.length) % slashOptions.length);
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    const opt = slashOptions[slashIdx] ?? slashOptions[0];
                    insertChipAtRange(opt.kind, opt.chipLabel, opt.rawToken, activeSlash);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setActiveSlash(null);
                    return;
                  }
                }

                // Clean Backspace over zero-width anchor right after a pill chip
                if (e.key === 'Backspace') {
                  const sel = window.getSelection();
                  if (sel && sel.isCollapsed && sel.rangeCount > 0) {
                    const r = sel.getRangeAt(0);
                    if (
                      r.startContainer.nodeType === Node.TEXT_NODE &&
                      r.startOffset === 1 &&
                      r.startContainer.textContent === '\u200B'
                    ) {
                      const prev = r.startContainer.previousSibling as HTMLElement | null;
                      if (prev?.dataset?.token) {
                        e.preventDefault();
                        const zw = r.startContainer;
                        prev.remove();
                        zw.parentNode?.removeChild(zw);
                        syncEditorState();
                        return;
                      }
                    }
                  }
                }

                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend(e.ctrlKey || e.metaKey);
                }
              }}
              className="min-h-[112px] w-full whitespace-pre-wrap break-words bg-transparent text-[16px] leading-relaxed text-zinc-100 outline-none"
            />
          </div>

          {/* Keyboard-Driven Inline Slash Palette */}
          <AnimatePresence>
            {activeSlash && slashOptions.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={SPRING_SNAPPY}
                className="mt-2 rounded-xl border border-white/15 bg-[#141419]/98 p-1.5 shadow-2xl backdrop-blur-xl"
              >
                <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-zinc-500">
                  <span>键盘快捷插入（Tab / Shift+Tab 切换 · Enter 插入为胶囊 · Esc 关闭）</span>
                  <span className="font-mono">/{activeSlash.query}</span>
                </div>
                <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                  {slashOptions.map((opt, idx) => {
                    const active = idx === slashIdx;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onMouseEnter={() => setSlashIdx(idx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          insertChipAtRange(opt.kind, opt.chipLabel, opt.rawToken, activeSlash);
                        }}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                          active ? 'bg-white/[0.1] text-white' : 'text-zinc-300 hover:bg-white/[0.05]'
                        )}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px]',
                              opt.kind === 'phoneme'
                                ? 'bg-amber-400/15 text-amber-300'
                                : 'bg-emerald-400/15 text-emerald-300'
                            )}
                          >
                            {opt.kind === 'phoneme' ? '注音' : '语气'}
                          </span>
                          <span className="truncate font-medium">{opt.label}</span>
                        </div>
                        <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-500">
                          {opt.hint}
                          {active && <CornerDownLeft className="h-2.5 w-2.5 text-zinc-300" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Tag Pills + Chinese Phoneme Trigger */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <motion.button
              whileTap={{ scale: 0.95 }}
              type="button"
              title="快捷键 Alt+P 或 Ctrl+;"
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
              <span className="font-mono text-[9px] opacity-65">Alt+P</span>
            </motion.button>

            <span className="mx-0.5 h-3 w-px bg-white/10" />

            {EMOTION_TAGS.map((item) => (
              <motion.button
                key={item.tag}
                whileTap={{ scale: 0.94 }}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertChipAtRange('emotion', item.label, `${item.tag} `);
                }}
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
                          insertPhoneme(undefined, true);
                        } else if (e.key === 'Escape') {
                          setPhonemeOpen(false);
                          editorRef.current?.focus();
                        }
                      }}
                      placeholder="输入拼音，如 hang 或 hang2（回车插入胶囊并回到输入框）"
                      className="min-w-[170px] flex-1 rounded-lg border border-white/[0.09] bg-[#111114] px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-amber-400/50"
                    />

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
                      onClick={() => insertPhoneme(undefined, true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-amber-400/90 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      插入
                    </motion.button>
                  </div>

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
                            onClick={() => insertPhoneme(r.pinyin, true)}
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
                disabled={sending || !hasContent}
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

      {/* Secondary Row Below Composer: Quick Phrases & Presets + History */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Speech History */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Clock className="h-3.5 w-3.5 text-zinc-500" />
              播报记录（点击重播）
            </span>
            <span className="font-mono text-[11px] text-zinc-600">{history.length} 条</span>
          </div>
          {history.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-600">
              还没有播报记录，直接打字试试吧。
            </div>
          ) : (
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              <AnimatePresence initial={false}>
                {[...history].reverse().map((item, idx) => (
                  <motion.div
                    key={`${item.timestamp}-${idx}`}
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => handleSend(false, item.text)}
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

        {/* Right: Quick Phrases + Presets */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Zap className="h-3.5 w-3.5 text-zinc-500" />
                快捷短语
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {config.quick_phrases.map((phrase, idx) => (
                <motion.button
                  key={`${phrase}-${idx}`}
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={() => handleSend(true, phrase)}
                  className="rounded-xl border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-left text-xs text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
                >
                  <RichSpeechText text={phrase} />
                </motion.button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <Sparkles className="h-3.5 w-3.5 text-zinc-500" />
                音色预设
              </span>
              <span className="font-mono text-[10px] text-zinc-600">{config.presets.length}</span>
            </div>
            <div className="space-y-1.5">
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
                      'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors',
                      active
                        ? 'border-zinc-200/40 bg-zinc-100/[0.08] text-white'
                        : 'border-white/[0.06] bg-zinc-950/60 text-zinc-300 hover:border-white/15 hover:bg-zinc-900/70'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium">{p.name}</div>
                      <div className="truncate font-mono text-[10px] text-zinc-500">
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
    </div>
  );
}
