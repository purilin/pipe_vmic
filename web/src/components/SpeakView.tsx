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
  Sliders,
  Languages,
  Plus,
  CornerDownLeft,
  Activity,
  Smile,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import {
  EMOTION_CATEGORY_LABELS,
  EMOTION_TAGS,
  TTS_MODELS,
  type EmotionCategory,
  type AppConfig,
  type SpeechRecord,
  type TelemetryState,
  type VoicePreset,
} from '../types';
import {
  cn,
  SPRING_SNAPPY,
  SegmentedControl,
  SliderRow,
  SpringSwitch,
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

const EMOTION_LABEL_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const e of EMOTION_TAGS) {
    m[e.tag] = e.label;
    if (e.aliases) {
      for (const a of e.aliases) {
        m[`[${a}]`] = e.label;
      }
    }
  }
  return m;
})();

const TOKEN_REGEX = /(<\|phoneme_start\|>.*?<\|phoneme_end\|>|@[a-zA-Z]{1,6}[1-5]\b|\[[a-zA-Z0-9_\- ]+\])/g;

function expandInlinePhonemes(raw: string): string {
  return raw.replace(
    /@([a-zA-Z]{1,6}[1-5])\b/g,
    (_, p: string) => `<|phoneme_start|>${p.toLowerCase()}<|phoneme_end|>`
  );
}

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

/**
 * 60fps Generative Acoustic Resonance Sculpture
 * Precision studio orbital rings + 64-bar radial harmonic spectrum + subtle typing pulse
 */
function StudioResonanceOrb({
  outLevel,
  inLevel,
  muted,
  ptt,
  vad,
  pulseSeq,
  size = 220,
}: {
  outLevel: number;
  inLevel: number;
  muted: boolean;
  ptt: boolean;
  vad: boolean;
  pulseSeq: number;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stRef = useRef({
    out: 0,
    inp: 0,
    smoothOut: 0,
    smoothIn: 0,
    keyImpulse: 0,
    muted,
    ptt,
    vad,
  });

  stRef.current.out = outLevel;
  stRef.current.inp = inLevel;
  stRef.current.muted = muted;
  stRef.current.ptt = ptt;
  stRef.current.vad = vad;

  useEffect(() => {
    if (pulseSeq > 0) {
      stRef.current.keyImpulse = Math.min(1, stRef.current.keyImpulse + 0.35);
    }
  }, [pulseSeq]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = size;
      const h = size;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const s = stRef.current;
      s.smoothOut += (s.out - s.smoothOut) * 0.18;
      s.smoothIn += (s.inp - s.smoothIn) * 0.18;
      s.keyImpulse *= 0.88;
      t += 0.018;

      const cx = w / 2;
      const cy = h / 2;
      const baseR = w * 0.27;
      const energy = s.muted
        ? 0.02
        : Math.min(
            1,
            0.06 + s.smoothOut * 3.2 + (s.ptt || s.vad ? s.smoothIn * 2.2 : 0) + s.keyImpulse * 0.25
          );

      const accent = s.ptt
        ? [251, 191, 36]
        : s.muted
          ? [113, 113, 122]
          : [52, 211, 153];

      // Ambient studio radial halo
      const grad = ctx.createRadialGradient(cx, cy, baseR * 0.2, cx, cy, baseR * 1.65);
      grad.addColorStop(0, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.14 * energy + 0.03})`);
      grad.addColorStop(0.6, `rgba(255, 255, 255, ${0.03 * energy})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * 1.65, 0, Math.PI * 2);
      ctx.fill();

      // Precision dashed outer dial ring (Braun / Teenage Engineering vibe)
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * 0.12);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.48, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 64 radial harmonic spectrum bars
      const bars = 64;
      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const harmonic =
          Math.sin(i * 0.35 + t * 2.4) * 0.5 +
          Math.cos(i * 0.7 - t * 1.7) * 0.35 +
          Math.sin(i * 0.15 + t * 0.9) * 0.15;
        const barLen = 4 + Math.abs(harmonic) * (baseR * 0.48) * energy;
        const r0 = baseR * 0.98;
        const r1 = r0 + barLen;

        ctx.strokeStyle =
          i % 8 === 0
            ? `rgba(250, 250, 250, ${0.32 + energy * 0.45})`
            : `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.22 + energy * 0.58})`;
        ctx.lineWidth = i % 8 === 0 ? 1.6 : 1.15;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
        ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
        ctx.stroke();
      }

      // Organic breathing inner contour ring
      ctx.beginPath();
      const steps = 96;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wobble =
          (Math.sin(a * 3 + t * 2.1) * 3.5 + Math.cos(a * 5 - t * 1.6) * 2.2) * energy;
        const r = baseR * 0.78 + wobble;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(250, 250, 250, ${0.45 + energy * 0.4})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Core studio center dot
      ctx.fillStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.7 + energy * 0.3})`;
      ctx.beginPath();
      ctx.arc(cx, cy, 3 + energy * 3.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className="block select-none"
    />
  );
}

/** Serialize contentEditable rich-chip editor back to raw Fish Audio string */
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
  const [pulseSeq, setPulseSeq] = useState(0);

  // Inline `/` slash palette
  const [activeSlash, setActiveSlash] = useState<ActiveSlashInfo | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);

  // Phoneme drawer (Alt+P / Ctrl+;)
  const [phonemeOpen, setPhonemeOpen] = useState(false);
  const [pinyinInput, setPinyinInput] = useState('');
  const [selectedTone, setSelectedTone] = useState<string>('2');

  // Full Fish Audio Emotion / Expression drawer (71 tags)
  const [emotionOpen, setEmotionOpen] = useState(false);
  const [emotionTab, setEmotionTab] = useState<'popular' | EmotionCategory>('popular');
  const [emotionQuery, setEmotionQuery] = useState('');
  const emotionSearchRef = useRef<HTMLInputElement | null>(null);

  const editorRef = useRef<HTMLDivElement | null>(null);
  const pinyinInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const savedRangeRef = useRef<Range | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [history.length]);

  const slashOptions = useMemo<SlashOption[]>(() => {
    if (!activeSlash) return [];
    const q = activeSlash.query.trim().toLowerCase();
    const opts: SlashOption[] = [];

    // 1. Explicit pinyin with tone digit (e.g. /hang2) always goes first
    if (/^[a-z]{1,6}[1-5]$/.test(q)) {
      opts.push({
        id: `ph-exact-${q}`,
        kind: 'phoneme',
        label: q,
        chipLabel: q,
        hint: `注音 ‹${q}›`,
        rawToken: `<|phoneme_start|>${q}<|phoneme_end|>`,
      });
    }

    // 2. Fish Audio Emotions / Tones / Audio Effects ALWAYS outrank untoned pinyin (e.g. /l -> [laughing] first!)
    const scoredEmotions: { score: number; opt: SlashOption }[] = [];
    for (const item of EMOTION_TAGS) {
      const name = item.tag.slice(1, -1).toLowerCase();
      const aliases = item.aliases ?? [];
      let score = 999;

      if (!q) {
        if (item.popular) score = 10;
        else continue;
      } else if (name === q || aliases.includes(q)) {
        score = 0;
      } else if (name.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
        score = item.popular ? 1 : 2;
      } else if (item.label === q) {
        score = 1;
      } else if (item.label.includes(q)) {
        score = item.popular ? 3 : 4;
      } else if (name.includes(q) || aliases.some((a) => a.includes(q))) {
        score = 5;
      }

      if (score < 999) {
        scoredEmotions.push({
          score,
          opt: {
            id: `emo-${name}`,
            kind: 'emotion',
            label: `${item.label} · ${EMOTION_CATEGORY_LABELS[item.category]}`,
            chipLabel: item.label,
            hint: item.tag,
            rawToken: `${item.tag} `,
          },
        });
      }
    }
    scoredEmotions.sort((a, b) => a.score - b.score || a.opt.hint.length - b.opt.hint.length);
    for (const s of scoredEmotions.slice(0, 8)) {
      opts.push(s.opt);
    }

    // 3. Untoned pinyin candidates (e.g. /hang -> hang1..hang4) appear AFTER matching emotions
    if (/^[a-z]{1,6}$/.test(q)) {
      const exactEmotion = EMOTION_TAGS.some(
        (e) => e.tag.slice(1, -1).toLowerCase() === q || (e.aliases ?? []).includes(q)
      );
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

    // 4. Common polyphones fallback
    if (opts.length < 10) {
      for (const poly of COMMON_POLYPHONES) {
        for (const r of poly.readings) {
          if (!q || r.pinyin.startsWith(q) || poly.char === q) {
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

    return opts.slice(0, 10);
  }, [activeSlash]);

  const filteredDrawerEmotions = useMemo(() => {
    const q = emotionQuery.trim().toLowerCase();
    return EMOTION_TAGS.filter((item) => {
      if (q) {
        const name = item.tag.slice(1, -1).toLowerCase();
        return (
          name.includes(q) ||
          item.label.includes(q) ||
          (item.aliases ?? []).some((a) => a.includes(q))
        );
      }
      if (emotionTab === 'popular') return Boolean(item.popular);
      return item.category === emotionTab;
    });
  }, [emotionTab, emotionQuery]);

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

  /**
   * Robust slash detection: handles BOTH TextNode & ElementNode caret positions
   * (after chips/newlines) AND both half-width `/` & full-width Chinese `／`.
   */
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

    let textNode: Text | null = null;
    let offset = 0;

    if (range.startContainer.nodeType === Node.TEXT_NODE) {
      textNode = range.startContainer as Text;
      offset = range.startOffset;
    } else if (range.startContainer.nodeType === Node.ELEMENT_NODE && range.startOffset > 0) {
      let prev: Node | null = range.startContainer.childNodes[range.startOffset - 1] ?? null;
      while (prev && prev.nodeType === Node.ELEMENT_NODE && !(prev as HTMLElement).dataset?.token) {
        prev = prev.lastChild;
      }
      if (prev && prev.nodeType === Node.TEXT_NODE) {
        textNode = prev as Text;
        offset = textNode.textContent?.length ?? 0;
      }
    }

    if (!textNode) {
      setActiveSlash(null);
      return;
    }

    const before = (textNode.textContent || '').slice(0, offset);
    const match = before.match(/[\/／]([a-zA-Z0-9\-\u4e00-\u9fa5]*)$/);
    if (!match) {
      setActiveSlash(null);
      return;
    }
    setActiveSlash({
      node: textNode,
      startOffset: offset - match[0].length,
      endOffset: offset,
      query: match[1].toLowerCase(),
    });
  };

  const syncEditorState = () => {
    const raw = serializeEditor(editorRef.current).trim();
    setHasContent(raw.length > 0);
    setPulseSeq((n) => n + 1);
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

    const after = document.createRange();
    after.setStartAfter(spacer);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    savedRangeRef.current = after.cloneRange();

    setActiveSlash(null);
    setHasContent(true);
    setPulseSeq((n) => n + 1);
  };

  // Global type-to-focus + Alt+P / Ctrl+; shortcut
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
      if (active?.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;

      if (e.key.length === 1 || e.key === 'Process' || e.isComposing || e.key === 'Backspace') {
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
    <div className="flex h-[calc(100vh-3.5rem)] w-full overflow-hidden">
      {/* LEFT SIDEBAR: Presets & Quick Phrases */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-white/[0.06] bg-[#0b0b0e]/75 backdrop-blur-md lg:flex">
        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {/* Presets */}
          <div>
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-400">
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
                        ? 'border-zinc-200/35 bg-white/[0.08] text-white'
                        : 'border-white/[0.05] bg-white/[0.02] text-zinc-300 hover:border-white/15 hover:bg-white/[0.05]'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium">{p.name}</div>
                      <div className="truncate font-mono text-[10px] text-zinc-500">
                        {p.model} · {Number(p.speed).toFixed(2)}x
                      </div>
                    </div>
                    {active && <Volume2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
                  </motion.button>
                );
              })}
            </div>
          </div>

          {/* Quick Phrases */}
          <div className="border-t border-white/[0.06] pt-4">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-400">
                <Zap className="h-3.5 w-3.5 text-zinc-500" />
                快捷短语
              </span>
              <span className="text-[10px] text-zinc-600">点击即播</span>
            </div>
            <div className="space-y-1.5">
              {config.quick_phrases.map((phrase, idx) => (
                <motion.button
                  key={`${phrase}-${idx}`}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() => handleSend(true, phrase)}
                  className="block w-full rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-left text-xs text-zinc-300 transition-colors hover:border-white/15 hover:bg-white/[0.06] hover:text-white"
                >
                  <RichSpeechText text={phrase} />
                </motion.button>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* CENTER STAGE: Generative Acoustic Sculpture + Transcript + Bottom Docked Composer */}
      <section className="flex min-w-0 flex-1 flex-col">
        {/* Scrollable Stage & Transcript */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto flex min-h-full max-w-2xl flex-col">
            {history.length === 0 ? (
              /* Empty State: Full Generative Studio Resonance Sculpture */
              <div className="my-auto flex flex-col items-center justify-center py-6 text-center">
                <motion.div
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  className="relative flex items-center justify-center"
                >
                  <StudioResonanceOrb
                    outLevel={telemetry.out}
                    inLevel={telemetry.in}
                    muted={telemetry.muted}
                    ptt={telemetry.ptt}
                    vad={telemetry.vad}
                    pulseSeq={pulseSeq}
                    size={228}
                  />
                </motion.div>

                <div className="mt-3 space-y-1.5">
                  <div className="flex items-center justify-center gap-2">
                    <h2 className="text-base font-medium tracking-tight text-zinc-100">
                      {config.reference_name || '默认音色'}
                    </h2>
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                      {config.tts_model} · {config.tts_transport.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500">
                    {statusText || '虚拟麦克风已就绪 · 直接打字即可实时合成播报'}
                  </p>
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-2 font-mono text-[10px] text-zinc-500">
                  <span className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1">
                    / 呼出注音与语气
                  </span>
                  <span className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1">
                    Tab 切换 · Enter 插入
                  </span>
                  <span className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-1">
                    Alt+P 注音抽屉
                  </span>
                </div>
              </div>
            ) : (
              /* Active Conversation Stream with Compact Live Resonance Header */
              <div className="flex flex-1 flex-col">
                <div className="mb-5 flex items-center justify-between rounded-2xl border border-white/[0.06] bg-[#111114]/70 px-4 py-2 backdrop-blur-md">
                  <div className="flex items-center gap-3">
                    <StudioResonanceOrb
                      outLevel={telemetry.out}
                      inLevel={telemetry.in}
                      muted={telemetry.muted}
                      ptt={telemetry.ptt}
                      vad={telemetry.vad}
                      pulseSeq={pulseSeq}
                      size={48}
                    />
                    <div className="leading-tight">
                      <div className="text-xs font-medium text-zinc-100">
                        {config.reference_name || '默认音色'}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-500">
                        {config.tts_model} · {statusText || '就绪'}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-500">
                    {history.length} 条播报
                  </span>
                </div>

                <div className="space-y-3 pb-4">
                  {history.map((item, idx) => (
                    <motion.div
                      key={`${item.timestamp}-${idx}`}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={SPRING_SNAPPY}
                      onClick={() => handleSend(false, item.text)}
                      title="点击重播"
                      className="group ml-auto max-w-[88%] cursor-pointer rounded-2xl border border-white/[0.07] bg-[#141418]/90 px-4 py-3 transition-colors hover:border-white/20 hover:bg-[#18181d]"
                    >
                      <div className="text-[14px] leading-relaxed text-zinc-100">
                        <RichSpeechText text={item.text} />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-3 font-mono text-[10px] text-zinc-500">
                        <span>
                          {item.timestamp} · {item.voice_name} · {item.elapsed_ms}ms
                        </span>
                        <span className="text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100">
                          重播 ↵
                        </span>
                      </div>
                    </motion.div>
                  ))}
                  <div ref={transcriptEndRef} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* BOTTOM DOCKED COMPOSER (LLM Client Style) */}
        <div className="shrink-0 px-4 pb-4 pt-2 sm:px-8">
          <div className="relative mx-auto max-w-2xl">
            {/* Upward Floating Inline Slash Palette */}
            <AnimatePresence>
              {activeSlash && slashOptions.length > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  className="absolute bottom-full left-0 right-0 z-30 mb-2 rounded-2xl border border-white/15 bg-[#141419]/98 p-2 shadow-2xl backdrop-blur-xl"
                >
                  <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-zinc-500">
                    <span>Tab / Shift+Tab 切换 · Enter 插入胶囊 · Esc 关闭</span>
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
                          <div className="flex min-w-0 items-center gap-2">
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

            {/* Upward Floating Full Fish Audio Emotion Drawer (71 Tags) */}
            <AnimatePresence>
              {emotionOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={SPRING_SNAPPY}
                  className="absolute bottom-full left-0 right-0 z-20 mb-2 rounded-2xl border border-emerald-400/25 bg-[#121216]/98 p-3 shadow-2xl backdrop-blur-xl space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { key: 'popular', label: '常用' },
                          { key: 'basic', label: '基础情绪 (24)' },
                          { key: 'advanced', label: '进阶情绪 (25)' },
                          { key: 'tone', label: '语气 (6)' },
                          { key: 'effect', label: '人声音效 (11)' },
                          { key: 'special', label: '特效 (5)' },
                        ] as { key: 'popular' | EmotionCategory; label: string }[]
                      ).map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => {
                            setEmotionTab(t.key);
                            setEmotionQuery('');
                          }}
                          className={cn(
                            'rounded-lg px-2 py-1 text-[11px] font-medium transition-colors',
                            emotionTab === t.key && !emotionQuery
                              ? 'bg-emerald-400/20 text-emerald-200'
                              : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                          )}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative w-44">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                      <input
                        ref={emotionSearchRef}
                        type="text"
                        value={emotionQuery}
                        onChange={(e) => setEmotionQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setEmotionOpen(false);
                            editorRef.current?.focus();
                          }
                        }}
                        placeholder="搜索中/英文语气..."
                        className="w-full rounded-lg border border-white/[0.08] bg-zinc-950 py-1 pl-7 pr-2 text-[11px] text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-400/50"
                      />
                    </div>
                  </div>

                  <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {filteredDrawerEmotions.map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          insertChipAtRange('emotion', item.label, `${item.tag} `);
                        }}
                        title={item.tag}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.06] px-2 py-1 text-[11px] text-emerald-200 transition-colors hover:border-emerald-400/45 hover:bg-emerald-400/15"
                      >
                        <span>{item.label}</span>
                        <span className="font-mono text-[9px] text-emerald-300/60">
                          {item.tag.slice(1, -1)}
                        </span>
                      </button>
                    ))}
                    {filteredDrawerEmotions.length === 0 && (
                      <span className="py-2 text-[11px] text-zinc-500">没有匹配的语气标签</span>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Upward Floating Chinese Phoneme Drawer */}
            <AnimatePresence>
              {phonemeOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={SPRING_SNAPPY}
                  className="absolute bottom-full left-0 right-0 z-20 mb-2 rounded-2xl border border-amber-400/25 bg-[#121216]/98 p-3 shadow-2xl backdrop-blur-xl space-y-2.5"
                >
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
                      className="min-w-[160px] flex-1 rounded-lg border border-white/[0.09] bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-amber-400/50"
                    />
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.07] bg-zinc-950 p-0.5">
                      {TONES.map((t) => (
                        <button
                          key={t.num}
                          type="button"
                          title={t.label}
                          onClick={() => setSelectedTone(t.num)}
                          className={cn(
                            'rounded-md px-2 py-1 font-mono text-[11px] transition-colors',
                            selectedTone === t.num
                              ? 'bg-amber-400/20 font-semibold text-amber-200'
                              : 'text-zinc-500 hover:text-zinc-200'
                          )}
                        >
                          {t.num}
                          <span className="ml-0.5 text-[10px] opacity-75">{t.mark}</span>
                        </button>
                      ))}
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

                  <div className="flex flex-wrap items-center gap-1.5">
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
                </motion.div>
              )}
            </AnimatePresence>

            {/* Composer Dock Card */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#111114]/95 p-3.5 shadow-2xl shadow-black/60 backdrop-blur-xl">
              <div className="relative min-h-[54px] max-h-40 overflow-y-auto px-1">
                {!hasContent && (
                  <div className="pointer-events-none absolute inset-0 px-1 text-[15px] leading-relaxed text-zinc-600 select-none">
                    直接打字说话 · 敲 <span className="font-mono text-zinc-400">/</span> 插入语气或注音 · Enter 发送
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

                    if (activeSlash && slashOptions.length > 0) {
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        setSlashIdx((i) =>
                          e.shiftKey
                            ? (i - 1 + slashOptions.length) % slashOptions.length
                            : (i + 1) % slashOptions.length
                        );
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

                    // Clean 1-keystroke Backspace for inline chips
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
                  className="min-h-[54px] w-full whitespace-pre-wrap break-words bg-transparent text-[15px] leading-relaxed text-zinc-100 outline-none"
                />
              </div>

              {/* Compact Bottom Action Bar */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* PTT */}
                  <div className="relative">
                    {telemetry.ptt && (
                      <motion.span
                        initial={{ scale: 0.9, opacity: 0.7 }}
                        animate={{ scale: 1.45, opacity: 0 }}
                        transition={{ duration: 1.1, repeat: Infinity }}
                        className="pointer-events-none absolute inset-0 rounded-lg border border-amber-400/70"
                      />
                    )}
                    <motion.button
                      whileTap={{ scale: 0.95 }}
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
                        'relative inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors select-none',
                        telemetry.ptt
                          ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                          : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                      )}
                    >
                      <Mic className="h-3.5 w-3.5" />
                      {telemetry.ptt ? '松开识别' : 'PTT'}
                    </motion.button>
                  </div>

                  {/* VAD */}
                  <button
                    type="button"
                    onClick={() => toggleVad(!telemetry.vad)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      telemetry.vad
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    VAD
                  </button>

                  {/* Full Fish Audio Emotion Drawer Toggle */}
                  <button
                    type="button"
                    title="全部 71 种 Fish Audio 情绪与语气标签（也可直接打 / 搜索）"
                    onClick={() => {
                      const next = !emotionOpen;
                      setEmotionOpen(next);
                      if (next) {
                        setPhonemeOpen(false);
                        requestAnimationFrame(() => emotionSearchRef.current?.focus());
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      emotionOpen
                        ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200'
                        : 'border-emerald-400/20 bg-emerald-400/[0.05] text-emerald-300/90 hover:bg-emerald-400/15'
                    )}
                  >
                    <Smile className="h-3.5 w-3.5" />
                    语气
                  </button>

                  {/* Chinese Phoneme Drawer Toggle */}
                  <button
                    type="button"
                    title="快捷键 Alt+P 或 Ctrl+;"
                    onClick={() => {
                      const next = !phonemeOpen;
                      setPhonemeOpen(next);
                      if (next) {
                        setEmotionOpen(false);
                        requestAnimationFrame(() => pinyinInputRef.current?.focus());
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                      phonemeOpen
                        ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                        : 'border-amber-400/20 bg-amber-400/[0.05] text-amber-300/90 hover:bg-amber-400/15'
                    )}
                  >
                    <Languages className="h-3.5 w-3.5" />
                    注音
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <motion.button
                    whileTap={{ scale: 0.94 }}
                    type="button"
                    onClick={() => api.interrupt()}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-zinc-400 transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    打断
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    disabled={sending || !hasContent}
                    onClick={() => handleSend(false)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition-all hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <Send className="h-3.5 w-3.5" />
                    发送
                  </motion.button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* RIGHT INSPECTOR SIDEBAR: Live Studio Telemetry & Real-time Voice Rack */}
      <aside className="hidden w-64 shrink-0 flex-col border-l border-white/[0.06] bg-[#0b0b0e]/75 backdrop-blur-md xl:flex">
        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {/* Live Meters */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <Activity className="h-3.5 w-3.5 text-zinc-500" />
                实时电平
              </span>
              <button
                type="button"
                onClick={() => api.testMic().then(() => toast.success('已发送 440Hz 虚拟麦测试音'))}
                className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.08]"
              >
                测试音
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.06] bg-zinc-950/60 p-3">
              <div className="space-y-1">
                <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                  <span>OUT 虚拟麦</span>
                  <span>{Math.round(telemetry.out * 100)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-75"
                    style={{ width: `${Math.min(100, Math.round(telemetry.out * 140))}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                  <span>IN 物理麦</span>
                  <span>{Math.round(telemetry.in * 100)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
                  <div
                    className="h-full rounded-full bg-amber-400 transition-all duration-75"
                    style={{ width: `${Math.min(100, Math.round(telemetry.in * 140))}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Real-time Voice Rack */}
          <div className="space-y-3.5 border-t border-white/[0.06] pt-4">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <Sliders className="h-3.5 w-3.5 text-zinc-500" />
                实时调音台
              </span>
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

            <div className="space-y-1.5">
              <label className="text-[11px] text-zinc-500">TTS 模型</label>
              <select
                value={config.tts_model}
                onChange={(e) => onSaveConfig({ ...config, tts_model: e.target.value }, true)}
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200 outline-none focus:border-white/25"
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

            <SliderRow
              label="虚拟麦增益"
              value={config.mic_gain}
              min={0.1}
              max={2.0}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onSaveConfig({ ...config, mic_gain: v }, true)}
            />

            <div className="space-y-2.5 border-t border-white/[0.06] pt-3">
              <div className="flex items-center justify-between">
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
        </div>
      </aside>
    </div>
  );
}
