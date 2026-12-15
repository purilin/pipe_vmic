import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Mic,
  Send,
  Square,
  Sparkles,
  Radio,
  Volume2,
  Headphones,
  Sliders,
  Languages,
  Plus,
  CornerDownLeft,
  Activity,
  Smile,
  Search,
  History,
  Pencil,
  Star,
  Trash2,
  Wand2,
  RefreshCw,
  Check,
  Clock,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import {
  EMOTION_CATEGORY_LABELS,
  EMOTION_TAGS,
  STAGE_VISUALS,
  TTS_MODELS,
  type EmotionCategory,
  type StageVisualId,
  type AppConfig,
  type FavoriteClip,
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
import { StageVisualizer } from './StageVisualizer';
import { audioLevels } from '../audioLevels';

interface SpeakViewProps {
  config: AppConfig;
  telemetry: TelemetryState;
  history: SpeechRecord[];
  favorites: FavoriteClip[];
  onFavoritesChange: React.Dispatch<React.SetStateAction<FavoriteClip[]>>;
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


/**
 * Zero-rerender 30fps OUT/IN meter bars (mutates DOM refs directly via audioLevels subscription).
 */
function LiveLevelMeters() {
  const outBarRef = useRef<HTMLDivElement | null>(null);
  const outPctRef = useRef<HTMLSpanElement | null>(null);
  const inBarRef = useRef<HTMLDivElement | null>(null);
  const inPctRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    return audioLevels.subscribe((out, inp) => {
      if (outBarRef.current) {
        outBarRef.current.style.width = `${Math.min(100, Math.round(out * 140))}%`;
      }
      if (outPctRef.current) {
        outPctRef.current.textContent = `${Math.round(out * 100)}%`;
      }
      if (inBarRef.current) {
        inBarRef.current.style.width = `${Math.min(100, Math.round(inp * 140))}%`;
      }
      if (inPctRef.current) {
        inPctRef.current.textContent = `${Math.round(inp * 100)}%`;
      }
    });
  }, []);

  return (
    <div className="space-y-2 rounded-xl border border-white/[0.06] bg-zinc-950/60 p-3">
      <div className="space-y-1">
        <div className="flex justify-between font-mono text-[10px] text-zinc-500">
          <span>OUT 虚拟麦</span>
          <span ref={outPctRef}>0%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
          <div
            ref={outBarRef}
            className="h-full rounded-full bg-emerald-400 transition-[width] duration-75"
            style={{ width: '0%' }}
          />
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex justify-between font-mono text-[10px] text-zinc-500">
          <span>IN 物理麦</span>
          <span ref={inPctRef}>0%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-900">
          <div
            ref={inBarRef}
            className="h-full rounded-full bg-amber-400 transition-[width] duration-75"
            style={{ width: '0%' }}
          />
        </div>
      </div>
    </div>
  );
}

export function SpeakView({
  config,
  telemetry,
  history,
  favorites,
  onFavoritesChange,
  statusText,
  onSaveConfig,
}: SpeakViewProps) {
  const [favoritedHistoryIds, setFavoritedHistoryIds] = useState<Set<number>>(new Set());

  // AI Director state (Ctrl+A generates preview above composer; Ctrl+Y confirms into composer)
  const [aiBusy, setAiBusy] = useState(false);
  const [aiCandidate, setAiCandidate] = useState<{
    text: string;
    styleName: string;
    seq: number;
  } | null>(null);
  const [confirmFlashSeq, setConfirmFlashSeq] = useState(0);
  const aiGenSeqRef = useRef(0);
  const aiCandidateRef = useRef(aiCandidate);
  aiCandidateRef.current = aiCandidate;
  const triggerAiGenerateRef = useRef<((overrideText?: string) => void) | null>(null);
  const acceptAiCandidateRef = useRef<(() => void) | null>(null);
  const aiStyles = config.ai_styles ?? [];
  const activeStyleId = config.ai_active_style_id || aiStyles[0]?.id || 'cute';
  const activeStyleObj = aiStyles.find((st) => st.id === activeStyleId) ?? aiStyles[0];
  const [hasContent, setHasContent] = useState(false);
  const [sending, setSending] = useState(false);
  const [pttBusy, setPttBusy] = useState(false);
  const [pulseSeq, setPulseSeq] = useState(0);

  // Send delay popover
  const [delayOpen, setDelayOpen] = useState(false);

  // Inline `/` slash palette
  const [activeSlash, setActiveSlash] = useState<ActiveSlashInfo | null>(null);
  const [slashIdx, setSlashIdx] = useState(0);

  // Leading-# audio quick-replay palette (favorites -> recent cached history)
  const [hashQuery, setHashQuery] = useState<string | null>(null);
  const [hashIdx, setHashIdx] = useState(0);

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
  const isComposingRef = useRef(false);
  const savedRangeRef = useRef<Range | null>(null);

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

    // 2. Fish Audio Emotions / Tones / Audio Effects — prioritize most-used emotions (phonemes untouched)
    const usageMap = config.emotion_usage ?? {};
    const getUsage = (tag: string, aliases: string[]) => {
      let total = usageMap[tag.toLowerCase()] ?? 0;
      for (const a of aliases) {
        total += usageMap[`[${a.toLowerCase()}]`] ?? 0;
      }
      return total;
    };
    const scoredEmotions: { score: number; usage: number; popular: number; opt: SlashOption }[] = [];
    for (const item of EMOTION_TAGS) {
      const name = item.tag.slice(1, -1).toLowerCase();
      const aliases = item.aliases ?? [];
      const usage = getUsage(item.tag, aliases);
      let score = 999;

      if (!q) {
        if (usage > 0) score = 0;
        else if (item.popular) score = 10;
        else continue;
      } else if (name === q || aliases.includes(q)) {
        score = 0;
      } else if (name.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
        score = 1;
      } else if (item.label === q) {
        score = 1;
      } else if (item.label.includes(q)) {
        score = 3;
      } else if (name.includes(q) || aliases.some((a) => a.includes(q))) {
        score = 5;
      }

      if (score < 999) {
        scoredEmotions.push({
          score,
          usage,
          popular: item.popular ? 1 : 0,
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
    scoredEmotions.sort(
      (a, b) =>
        a.score - b.score ||
        b.usage - a.usage ||
        b.popular - a.popular ||
        a.opt.hint.length - b.opt.hint.length
    );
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
  }, [activeSlash, config.emotion_usage]);

  const hashOptions = useMemo(() => {
    if (hashQuery === null) return [];
    const q = hashQuery.toLowerCase();
    const list: {
      key: string;
      kind: 'favorite' | 'history';
      favId?: string;
      histId?: number;
      text: string;
      voiceName: string;
      meta: string;
    }[] = [];

    // 1. Favorites first
    for (const fav of favorites) {
      if (!q || fav.text.toLowerCase().includes(q) || fav.voice_name.toLowerCase().includes(q)) {
        list.push({
          key: `fav-${fav.id}`,
          kind: 'favorite',
          favId: fav.id,
          text: fav.text,
          voiceName: fav.voice_name,
          meta: `${(fav.duration_ms / 1000).toFixed(1)}s`,
        });
      }
    }

    // 2. Recent cached history clips (newest first)
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (!h.has_audio || h.id === undefined) continue;
      if (!q || h.text.toLowerCase().includes(q) || h.voice_name.toLowerCase().includes(q)) {
        list.push({
          key: `hist-${h.id}`,
          kind: 'history',
          histId: h.id,
          text: h.text,
          voiceName: h.voice_name,
          meta: h.timestamp,
        });
      }
    }

    return list.slice(0, 12);
  }, [hashQuery, favorites, history]);

  const playHashOption = async (opt: (typeof hashOptions)[number]) => {
    try {
      if (opt.kind === 'favorite' && opt.favId) {
        await api.playFavorite(opt.favId, true);
      } else if (opt.kind === 'history' && opt.histId !== undefined) {
        await api.replayHistory(opt.histId, true);
      }
      if (editorRef.current) {
        editorRef.current.innerHTML = '';
      }
      setHasContent(false);
      setHashQuery(null);
      setHashIdx(0);
      setActiveSlash(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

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
    const fullRaw = serializeEditor(editorRef.current);
    const raw = fullRaw.trim();
    setHasContent(raw.length > 0);
    setPulseSeq((n) => n + 1);
    if (fullRaw.startsWith('#')) {
      setHashQuery(fullRaw.slice(1).trim());
      setHashIdx(0);
      setActiveSlash(null);
    } else {
      setHashQuery(null);
      detectSlashAtCaret();
    }
  };

  const insertChipAtRange = (
    kind: 'phoneme' | 'emotion',
    chipLabel: string,
    rawToken: string,
    replaceSlash?: ActiveSlashInfo
  ) => {
    const root = editorRef.current;
    if (!root) return;
    // Only call focus() if editor is not already focused — redundant focus() on Linux/Fcitx5
    // can briefly reset the IME context and cause the next Chinese keystroke to commit as raw English.
    if (document.activeElement !== root) {
      root.focus();
    }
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

    // Place caret INSIDE the trailing TextNode (offset 1), never on the parent ElementNode boundary,
    // so Chromium/Firefox + Fcitx5/IBus IME immediately attaches Chinese composition on the very first key!
    const after = document.createRange();
    after.setStart(spacer, spacer.length);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    savedRangeRef.current = after.cloneRange();

    isComposingRef.current = false;
    setActiveSlash(null);
    setHasContent(true);
    setPulseSeq((n) => n + 1);
  };

  /**
   * Hydrate composer with a history message (preserving emotion & phoneme tokens as editable rich chips).
   */
  const loadTextIntoEditor = (rawText: string) => {
    const root = editorRef.current;
    if (!root) return;
    root.innerHTML = '';

    const parts = rawText.split(TOKEN_REGEX);
    let lastNode: Node | null = null;
    for (const part of parts) {
      if (!part) continue;
      if (
        (part.startsWith('<|phoneme_start|>') && part.endsWith('<|phoneme_end|>')) ||
        /^@[a-zA-Z]{1,6}[1-5]$/.test(part)
      ) {
        const inner = part.startsWith('@')
          ? part.slice(1).toLowerCase()
          : part.slice('<|phoneme_start|>'.length, -'<|phoneme_end|>'.length).trim();
        const chip = createTokenChip(
          'phoneme',
          inner,
          `<|phoneme_start|>${inner}<|phoneme_end|>`
        );
        const spacer = document.createTextNode('\u200B');
        root.appendChild(chip);
        root.appendChild(spacer);
        lastNode = spacer;
      } else if (part.startsWith('[') && part.endsWith(']')) {
        const cnLabel = EMOTION_LABEL_MAP[part] || part.slice(1, -1);
        const chip = createTokenChip('emotion', cnLabel, `${part} `);
        const spacer = document.createTextNode('\u200B');
        root.appendChild(chip);
        root.appendChild(spacer);
        lastNode = spacer;
      } else {
        const tn = document.createTextNode(part);
        root.appendChild(tn);
        lastNode = tn;
      }
    }

    if (!lastNode || lastNode.nodeType !== Node.TEXT_NODE) {
      const tail = document.createTextNode('\u200B');
      root.appendChild(tail);
      lastNode = tail;
    }

    root.focus();
    const sel = window.getSelection();
    if (sel && lastNode.nodeType === Node.TEXT_NODE) {
      const r = document.createRange();
      r.setStart(lastNode, (lastNode.textContent || '').length);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      savedRangeRef.current = r.cloneRange();
    }
    isComposingRef.current = false;
    setActiveSlash(null);
    setHasContent(rawText.trim().length > 0);
    setPulseSeq((n) => n + 1);
  };

  // Global type-to-focus + Alt+P / Ctrl+; shortcut
  useEffect(() => {
    editorRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      // Ctrl+A -> AI generate/re-roll candidate above composer (keeps your original input intact!)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        const activeEl = document.activeElement as HTMLElement | null;
        const inOtherInput =
          activeEl &&
          activeEl !== editorRef.current &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
        if (!inOtherInput) {
          const currentTxt = serializeEditor(editorRef.current).trim();
          if (currentTxt) {
            e.preventDefault();
            triggerAiGenerateRef.current?.(currentTxt);
            return;
          }
        }
      }
      // Ctrl+Y -> Accept AI candidate into composer with confirm flash animation
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        e.key.toLowerCase() === 'y' &&
        aiCandidateRef.current
      ) {
        e.preventDefault();
        acceptAiCandidateRef.current?.();
        return;
      }
      // Escape dismisses AI candidate preview card
      if (e.key === 'Escape' && aiCandidateRef.current) {
        e.preventDefault();
        setAiCandidate(null);
        return;
      }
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

  const runAiPreview = async (rawInput?: string) => {
    const txt = (rawInput ?? serializeEditor(editorRef.current)).trim();
    if (!txt) {
      toast.message('请先在输入框输入想表达的内容或描述，再按 Ctrl+A 生成');
      return;
    }
    if (aiBusy) return;
    const cleanDesc = txt.replace(/^\/ai\s+/i, '').trim();
    if (!cleanDesc) return;

    setAiBusy(true);
    try {
      const res = await api.aiGenerate({
        instruction: cleanDesc,
        current_text: '',
        style_id: activeStyleId,
        mode: 'generate',
      });
      aiGenSeqRef.current += 1;
      setAiCandidate({
        text: res.text,
        styleName: res.style_name,
        seq: aiGenSeqRef.current,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAiBusy(false);
    }
  };

  const acceptAiCandidate = () => {
    const cand = aiCandidateRef.current;
    if (!cand) return;
    loadTextIntoEditor(cand.text);
    setAiCandidate(null);
    setConfirmFlashSeq((n) => n + 1);
  };

  triggerAiGenerateRef.current = (txt?: string) => {
    runAiPreview(txt);
  };
  acceptAiCandidateRef.current = acceptAiCandidate;

  const handleSend = async (interrupt = false, overrideText?: string) => {
    const rawContent = (overrideText ?? serializeEditor(editorRef.current)).trim();
    if (!rawContent) return;

    // Support `/ai <description>` inline shortcut -> opens floating AI preview card
    if (!overrideText && /^\/ai\s+/i.test(rawContent)) {
      await runAiPreview(rawContent);
      return;
    }

    setAiCandidate(null);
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

          {/* Saved Audio Favorites (Zero-regeneration instant playback) */}
          <div className="border-t border-white/[0.06] pt-4">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-400">
                <Star className="h-3.5 w-3.5 text-amber-400/80" />
                收藏列表
              </span>
              <span className="font-mono text-[10px] text-zinc-600">
                {favorites.length > 0 ? `${favorites.length} · 原声即播` : '暂无'}
              </span>
            </div>
            {favorites.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.06] px-3 py-4 text-center text-[11px] text-zinc-600">
                在下方「最近播报」点星标即可永久收藏已生成的音频
              </div>
            ) : (
              <div className="space-y-1.5">
                {favorites.map((fav) => (
                  <motion.div
                    key={fav.id}
                    whileTap={{ scale: 0.985 }}
                    role="button"
                    tabIndex={0}
                    title="点击直接播放收藏的原声（不消耗额度）"
                    onClick={async () => {
                      setPulseSeq((n) => n + 1);
                      try {
                        await api.playFavorite(fav.id, true);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        (e.currentTarget as HTMLDivElement).click();
                      }
                    }}
                    className="group relative flex w-full cursor-pointer items-start justify-between gap-1.5 rounded-xl border border-amber-500/15 bg-amber-500/[0.04] px-2.5 py-2 text-left transition-colors hover:border-amber-400/30 hover:bg-amber-500/[0.09]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 text-[11px] leading-snug text-zinc-200 group-hover:text-white">
                        <RichSpeechText text={fav.text} />
                      </div>
                      <div className="mt-1 truncate font-mono text-[9px] text-zinc-500">
                        {fav.voice_name} · {(fav.duration_ms / 1000).toFixed(1)}s
                      </div>
                    </div>
                    <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        title="丢入输入框编辑"
                        aria-label="丢入输入框编辑"
                        onClick={(e) => {
                          e.stopPropagation();
                          loadTextIntoEditor(fav.text);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition-colors hover:border-white/15 hover:bg-white/10 hover:text-zinc-100"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="移除收藏"
                        aria-label="移除收藏"
                        onClick={async (e) => {
                          e.stopPropagation();
                          try {
                            await api.deleteFavorite(fav.id);
                            onFavoritesChange((prev) => prev.filter((x) => x.id !== fav.id));
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition-colors hover:border-red-500/25 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </div>
            )}
          </div>

          {/* Recent History (Click card to replay cached audio; top-right Star & Edit) */}
          <div className="border-t border-white/[0.06] pt-4">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-400">
                <History className="h-3.5 w-3.5 text-zinc-500" />
                最近播报
              </span>
              <span className="font-mono text-[10px] text-zinc-600">
                {history.length > 0 ? `${history.length} · 点击重播` : '暂无'}
              </span>
            </div>
            {history.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.06] px-3 py-4 text-center text-[11px] text-zinc-600">
                发送的语音会记在这里，点卡片直接重播音频
              </div>
            ) : (
              <div className="space-y-1.5">
                {[...history]
                  .reverse()
                  .slice(0, 20)
                  .map((item, idx) => {
                    const isStarred = item.id ? favoritedHistoryIds.has(item.id) : false;
                    return (
                      <motion.div
                        key={item.id ?? `${item.timestamp}-${idx}`}
                        whileTap={{ scale: 0.985 }}
                        role="button"
                        tabIndex={0}
                        title="点击直接重播已生成的音频"
                        onClick={async () => {
                          setPulseSeq((n) => n + 1);
                          if (item.id) {
                            try {
                              await api.replayHistory(item.id, true);
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : String(err));
                            }
                          } else {
                            handleSend(true, item.text);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            (e.currentTarget as HTMLDivElement).click();
                          }
                        }}
                        className="group relative flex w-full cursor-pointer items-start justify-between gap-1.5 rounded-xl border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-left transition-colors hover:border-white/15 hover:bg-white/[0.06]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-[11px] leading-snug text-zinc-300 group-hover:text-zinc-100">
                            <RichSpeechText text={item.text} />
                          </div>
                          <div className="mt-1 font-mono text-[9px] text-zinc-600">
                            {item.timestamp} · {item.elapsed_ms}ms
                          </div>
                        </div>
                        <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
                          {item.id && (
                            <button
                              type="button"
                              title={isStarred ? '已收藏到收藏列表' : '收藏这段已生成的音频'}
                              aria-label="收藏音频"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!item.id) return;
                                try {
                                  const res = await api.addFavorite(item.id);
                                  onFavoritesChange((prev) => [
                                    res.item,
                                    ...prev.filter((x) => x.id !== res.item.id),
                                  ]);
                                  setFavoritedHistoryIds((prev) => {
                                    const next = new Set(prev);
                                    next.add(item.id!);
                                    return next;
                                  });
                                  toast.success('已收藏这段音频');
                                } catch (err) {
                                  toast.error(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className={cn(
                                'flex h-6 w-6 items-center justify-center rounded-lg border border-transparent transition-colors hover:border-amber-400/25 hover:bg-amber-500/15',
                                isStarred
                                  ? 'text-amber-400'
                                  : 'text-zinc-500 hover:text-amber-300'
                              )}
                            >
                              <Star className={cn('h-3 w-3', isStarred && 'fill-amber-400')} />
                            </button>
                          )}
                          <button
                            type="button"
                            title="丢入输入框编辑"
                            aria-label="丢入输入框编辑"
                            onClick={(e) => {
                              e.stopPropagation();
                              loadTextIntoEditor(item.text);
                            }}
                            className="flex h-6 w-6 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition-colors hover:border-white/15 hover:bg-white/10 hover:text-zinc-100"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </div>
                      </motion.div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* CENTER STAGE: Full-Bleed Audio-Reactive Visual Stage + Bottom Docked Composer */}
      <section className="relative flex min-w-0 flex-1 flex-col">
        {/* Full-Bleed Visual Stage */}
        <div className="relative flex-1 overflow-hidden">
          <StageVisualizer
            mode={(config.stage_visual || 'resonance') as StageVisualId}
            muted={telemetry.muted}
            ptt={telemetry.ptt}
            vad={telemetry.vad}
            pulseSeq={pulseSeq}
          />

          {/* Subtle Top-Left Voice & Live Status Overlay */}
          <div className="pointer-events-none absolute left-5 top-4 z-10 flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium tracking-tight text-zinc-100">
                {config.reference_name || '默认音色'}
              </span>
              <span className="rounded-md border border-white/10 bg-zinc-950/75 px-2 py-0.5 font-mono text-[10px] text-zinc-400 backdrop-blur-md">
                {config.tts_model} · {config.tts_transport.toUpperCase()}
              </span>
            </div>
            <span className="max-w-md truncate text-[11px] text-zinc-500">
              {statusText ||
                (history.length > 0
                  ? `上次播报：${history[history.length - 1].text}`
                  : '虚拟麦克风已就绪 · 直接打字即可实时合成播报')}
            </span>
          </div>

          {/* Subtle Top-Right Quick Visual Mode Switcher (Synced with Settings) */}
          <div className="absolute right-5 top-4 z-10 hidden items-center gap-1 rounded-xl border border-white/[0.07] bg-zinc-950/75 p-1 backdrop-blur-md sm:flex">
            {STAGE_VISUALS.map((vis) => {
              const active = (config.stage_visual || 'resonance') === vis.id;
              return (
                <button
                  key={vis.id}
                  type="button"
                  title={`${vis.label} — ${vis.desc}`}
                  onClick={() => onSaveConfig({ ...config, stage_visual: vis.id }, true)}
                  className={cn(
                    'rounded-lg px-2 py-1 text-[10px] font-medium transition-colors',
                    active
                      ? 'bg-white/[0.12] text-zinc-100'
                      : 'text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-300'
                  )}
                >
                  {vis.label}
                </button>
              );
            })}
          </div>

          {/* Bottom-Center Subtle Shortcut Hints */}
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 hidden -translate-x-1/2 items-center gap-2 font-mono text-[10px] text-zinc-500/80 md:flex">
            <span className="rounded-lg border border-white/[0.05] bg-zinc-950/60 px-2 py-0.5 backdrop-blur-sm">
              / 呼出 71 种语气与注音
            </span>
            <span className="rounded-lg border border-white/[0.05] bg-zinc-950/60 px-2 py-0.5 backdrop-blur-sm">
              Tab 切换 · Enter 插入
            </span>
            <span className="rounded-lg border border-white/[0.05] bg-zinc-950/60 px-2 py-0.5 backdrop-blur-sm">
              Alt+P 注音抽屉
            </span>
          </div>
        </div>

        {/* BOTTOM DOCKED COMPOSER (LLM Client Style) */}
        <div className="shrink-0 px-4 pb-4 pt-2 sm:px-8">
          <div className="relative mx-auto max-w-2xl">
            {/* Upward Floating Leading-# Audio Quick-Replay Palette (Favorites -> Recent) */}
            <AnimatePresence>
              {hashQuery !== null && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={SPRING_SNAPPY}
                  className="absolute bottom-full left-0 right-0 z-30 mb-2 rounded-2xl border border-white/15 bg-[#141419]/98 p-2 shadow-2xl backdrop-blur-xl"
                >
                  <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-zinc-500">
                    <span># 音频速发（收藏 → 最近） · Tab 切换 · Enter 零额度重播 · Esc 关闭</span>
                    <span className="font-mono">#{hashQuery}</span>
                  </div>
                  {hashOptions.length === 0 ? (
                    <div className="px-2.5 py-2 text-center text-xs text-zinc-500">
                      没有匹配的可重播音频
                    </div>
                  ) : (
                    <div className="max-h-60 space-y-0.5 overflow-y-auto">
                      {hashOptions.map((opt, idx) => {
                        const active = idx === hashIdx;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onMouseEnter={() => setHashIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              playHashOption(opt);
                            }}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                              active ? 'bg-white/[0.11] text-white' : 'text-zinc-300 hover:bg-white/[0.05]'
                            )}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={cn(
                                  'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px]',
                                  opt.kind === 'favorite'
                                    ? 'bg-amber-400/15 text-amber-300'
                                    : 'bg-sky-400/15 text-sky-300'
                                )}
                              >
                                {opt.kind === 'favorite' ? (
                                  <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                                ) : (
                                  <Clock className="h-2.5 w-2.5" />
                                )}
                                {opt.kind === 'favorite' ? '收藏' : '最近'}
                              </span>
                              <span className="truncate font-medium">{opt.text}</span>
                            </div>
                            <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-500">
                              {opt.voiceName} · {opt.meta}
                              {active && <CornerDownLeft className="h-2.5 w-2.5 text-zinc-300" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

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

            {/* Floating AI Preview Card (Ctrl+A generates / re-rolls; Ctrl+Y pulls into composer!) */}
            <AnimatePresence>
              {(aiBusy || aiCandidate) && (
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.96 }}
                  transition={SPRING_SNAPPY}
                  className="mb-2.5 overflow-hidden rounded-2xl border border-violet-400/30 bg-[#13121a]/95 shadow-2xl shadow-black/70 backdrop-blur-xl"
                >
                  {/* Top Progress / Accent Glow Hairline */}
                  <div className={cn('h-[2px] w-full', aiBusy ? 'ai-shimmer-bar' : 'bg-gradient-to-r from-violet-500/40 via-fuchsia-400/50 to-emerald-400/40')} />

                  <div className="p-3">
                    <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 font-medium text-violet-200">
                        <Wand2 className={cn('h-3.5 w-3.5 text-violet-300', aiBusy && 'animate-spin')} />
                        {aiBusy
                          ? `正在按「${activeStyleObj?.name || '软萌可爱'}」构思台词...`
                          : `AI 建议 #${aiCandidate?.seq ?? 1}`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {aiStyles.length > 0 && (
                          <select
                            value={activeStyleId}
                            onChange={(e) =>
                              onSaveConfig({ ...config, ai_active_style_id: e.target.value }, true)
                            }
                            title="切换 AI 风格预设"
                            className="rounded-lg border border-white/[0.08] bg-zinc-950/90 px-2 py-0.5 text-[10px] text-zinc-300 outline-none hover:border-violet-400/35"
                          >
                            {aiStyles.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => setAiCandidate(null)}
                          title="关闭预览 (Esc)"
                          className="rounded-md p-0.5 text-zinc-500 transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {aiBusy && !aiCandidate ? (
                      <div className="space-y-2 py-1">
                        <div className="ai-shimmer-bar h-3.5 w-4/5 rounded-md" />
                        <div className="ai-shimmer-bar h-3.5 w-3/5 rounded-md" />
                      </div>
                    ) : (
                      <AnimatePresence mode="wait">
                        <motion.div
                          key={aiCandidate?.seq ?? 0}
                          initial={{ opacity: 0, y: 4, filter: 'blur(4px)' }}
                          animate={{ opacity: aiBusy ? 0.45 : 1, y: 0, filter: 'blur(0px)' }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                          className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2 text-[13.5px] leading-relaxed text-zinc-100"
                        >
                          {aiCandidate && <RichSpeechText text={aiCandidate.text} />}
                        </motion.div>
                      </AnimatePresence>
                    )}

                    {aiCandidate && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[10px] text-zinc-500">
                          原描述仍保留在输入框，连按 <span className="font-mono text-zinc-300">Ctrl+A</span> 可继续换一句
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <motion.button
                            whileTap={{ scale: 0.95 }}
                            type="button"
                            disabled={aiBusy}
                            onClick={() => runAiPreview()}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 transition-colors hover:bg-white/[0.1] disabled:opacity-40"
                          >
                            <RefreshCw className={cn('h-3 w-3', aiBusy && 'animate-spin')} />
                            再来一条 <span className="font-mono text-[10px] text-zinc-400">Ctrl+A</span>
                          </motion.button>
                          <motion.button
                            whileTap={{ scale: 0.95 }}
                            type="button"
                            onClick={acceptAiCandidate}
                            className="inline-flex items-center gap-1 rounded-lg bg-violet-500 px-3 py-1 text-[11px] font-semibold text-white shadow-md shadow-violet-500/25 transition-colors hover:bg-violet-400"
                          >
                            <Check className="h-3.5 w-3.5" />
                            采用 <span className="font-mono text-[10px] opacity-85">Ctrl+Y</span>
                          </motion.button>
                        </div>
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Composer Dock Card (with non-remounting confirm flash ring when Ctrl+Y accepts AI candidate) */}
            <div className="relative rounded-2xl border border-white/[0.1] bg-[#111114]/95 p-3.5 shadow-2xl shadow-black/60 backdrop-blur-xl transition-colors">
              {confirmFlashSeq > 0 && (
                <div
                  key={`confirm-ring-${confirmFlashSeq}`}
                  className="composer-confirm-flash pointer-events-none absolute inset-0 rounded-2xl border border-transparent"
                />
              )}
              <div className="relative min-h-[54px] max-h-40 overflow-y-auto px-1">
                {!hasContent && (
                  <div className="pointer-events-none absolute inset-0 px-1 text-[15px] leading-relaxed text-zinc-600 select-none">
                    直接打字说话 · <span className="font-mono text-zinc-400">/</span> 语气与注音 · <span className="font-mono text-zinc-400">Ctrl+A</span> AI 生成 · <span className="font-mono text-zinc-400">Ctrl+Y</span> 采用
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
                  onBlur={() => {
                    isComposingRef.current = false;
                  }}
                  onBeforeInput={(e) => {
                    const ie = e.nativeEvent as InputEvent;
                    // Never allow bare Enter to insert a rogue paragraph/newline inside the single-message composer
                    if (ie.inputType === 'insertParagraph' && !ie.isComposing) {
                      e.preventDefault();
                    }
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
                    // Use live browser composing signal (keyCode 229 / nativeEvent.isComposing)
                    // rather than a ref that can get stuck after programmatic DOM chip insertion.
                    const composing = e.nativeEvent.isComposing || e.keyCode === 229;
                    if (composing) return;
                    isComposingRef.current = false;

                    if (hashQuery !== null) {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setHashQuery(null);
                        return;
                      }
                      if (hashOptions.length > 0) {
                        if (e.key === 'Tab') {
                          e.preventDefault();
                          e.stopPropagation();
                          setHashIdx((i) =>
                            e.shiftKey
                              ? (i - 1 + hashOptions.length) % hashOptions.length
                              : (i + 1) % hashOptions.length
                          );
                          return;
                        }
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          setHashIdx((i) => (i + 1) % hashOptions.length);
                          return;
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          setHashIdx((i) => (i - 1 + hashOptions.length) % hashOptions.length);
                          return;
                        }
                        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          const opt = hashOptions[hashIdx] ?? hashOptions[0];
                          if (opt) playHashOption(opt);
                          return;
                        }
                      }
                    }

                    if (activeSlash && slashOptions.length > 0) {
                      if (e.key === 'Tab') {
                        e.preventDefault();
                        e.stopPropagation();
                        setSlashIdx((i) =>
                          e.shiftKey
                            ? (i - 1 + slashOptions.length) % slashOptions.length
                            : (i + 1) % slashOptions.length
                        );
                        return;
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        e.stopPropagation();
                        setSlashIdx((i) => (i + 1) % slashOptions.length);
                        return;
                      }
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        e.stopPropagation();
                        setSlashIdx((i) => (i - 1 + slashOptions.length) % slashOptions.length);
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        const opt = slashOptions[slashIdx] ?? slashOptions[0];
                        insertChipAtRange(opt.kind, opt.chipLabel, opt.rawToken, activeSlash);
                        return;
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setActiveSlash(null);
                        return;
                      }
                    }

                    // Clean 1-keystroke Backspace for inline chips (caret inside spacer or right after chip)
                    if (e.key === 'Backspace') {
                      const sel = window.getSelection();
                      if (sel && sel.isCollapsed && sel.rangeCount > 0) {
                        const r = sel.getRangeAt(0);
                        if (
                          r.startContainer.nodeType === Node.TEXT_NODE &&
                          r.startOffset <= 1 &&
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
                        } else if (r.startContainer.nodeType === Node.ELEMENT_NODE && r.startOffset > 0) {
                          const prev = r.startContainer.childNodes[r.startOffset - 1] as HTMLElement | null;
                          if (prev?.dataset?.token) {
                            e.preventDefault();
                            prev.remove();
                            syncEditorState();
                            return;
                          }
                        }
                      }
                    }

                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSend(e.ctrlKey || e.metaKey);
                    }
                  }}
                  className="min-h-[54px] w-full whitespace-pre-wrap break-words bg-transparent text-[15px] leading-relaxed text-zinc-100 outline-none"
                />
              </div>

              {/* Compact Single-Row Bottom Action Bar */}
              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar">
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
                        'relative inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors select-none',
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
                      'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors',
                      telemetry.vad
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                    )}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    VAD
                  </button>

                  <span className="mx-0.5 h-3.5 w-px shrink-0 bg-white/[0.08]" />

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
                      'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors',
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
                      'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors',
                      phonemeOpen
                        ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                        : 'border-amber-400/20 bg-amber-400/[0.05] text-amber-300/90 hover:bg-amber-400/15'
                    )}
                  >
                    <Languages className="h-3.5 w-3.5" />
                    注音
                  </button>

                  <span className="mx-0.5 h-3.5 w-px shrink-0 bg-white/[0.08]" />

                  {/* AI Director Instant Preview Button (Ctrl+A) */}
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    disabled={aiBusy}
                    title={`AI 生成预览 (Ctrl+A) · 当前风格：${activeStyleObj?.name || '软萌可爱'} · Ctrl+Y 采用`}
                    onClick={() => runAiPreview()}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50',
                      aiCandidate || aiBusy
                        ? 'border-violet-400/55 bg-violet-500/20 text-violet-200'
                        : 'border-violet-400/20 bg-violet-500/[0.06] text-violet-300/90 hover:bg-violet-500/15'
                    )}
                  >
                    <Wand2 className={cn('h-3.5 w-3.5', aiBusy && 'animate-spin')} />
                    {aiBusy ? '生成中...' : 'AI 生成'}
                  </motion.button>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {/* Send Delay Popover */}
                  <div className="relative">
                    <motion.button
                      whileTap={{ scale: 0.94 }}
                      type="button"
                      onClick={() => setDelayOpen((v) => !v)}
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11px] whitespace-nowrap transition-colors',
                        (config.send_delay_ms ?? 0) > 0
                          ? 'border-amber-400/45 bg-amber-400/15 text-amber-200'
                          : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                      )}
                      title="设置发送延迟时间（发送/速发前倒计时，可随时打断）"
                    >
                      <Clock className="h-3 w-3" />
                      {(config.send_delay_ms ?? 0) > 0
                        ? `${((config.send_delay_ms ?? 0) / 1000).toFixed(
                            (config.send_delay_ms ?? 0) % 1000 === 0 ? 0 : 1
                          )}s`
                        : '延迟'}
                    </motion.button>
                    {delayOpen && (
                      <div className="absolute right-0 bottom-10 z-40 w-52 rounded-xl border border-white/15 bg-[#141419]/98 p-2 shadow-2xl backdrop-blur-xl">
                        <div className="mb-1.5 flex items-center justify-between px-1 text-[10px] text-zinc-400">
                          <span>发送延迟</span>
                          <span className="font-mono text-zinc-500">
                            {((config.send_delay_ms ?? 0) / 1000).toFixed(1)}s
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {[0, 500, 1000, 2000, 3000, 5000].map((ms) => {
                            const active = (config.send_delay_ms ?? 0) === ms;
                            return (
                              <button
                                key={ms}
                                type="button"
                                onClick={() => {
                                  onSaveConfig({ ...config, send_delay_ms: ms }, true);
                                  setDelayOpen(false);
                                }}
                                className={cn(
                                  'rounded-lg px-2 py-1 font-mono text-[11px] transition-colors',
                                  active
                                    ? 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-400/50'
                                    : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1]'
                                )}
                              >
                                {ms === 0 ? '关闭' : `${ms / 1000}s`}
                              </button>
                            );
                          })}
                        </div>
                        <div className="mt-2 flex items-center gap-1.5 border-t border-white/[0.07] pt-2">
                          <span className="text-[10px] text-zinc-500">自定义(秒)</span>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            step={0.5}
                            value={Number(((config.send_delay_ms ?? 0) / 1000).toFixed(1))}
                            onChange={(e) => {
                              const sec = Math.min(30, Math.max(0, Number(e.target.value) || 0));
                              onSaveConfig(
                                { ...config, send_delay_ms: Math.round(sec * 1000) },
                                true
                              );
                            }}
                            className="w-16 rounded-md border border-white/10 bg-zinc-950 px-1.5 py-0.5 text-right font-mono text-[11px] text-zinc-100 outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <motion.button
                    whileTap={{ scale: 0.94 }}
                    type="button"
                    onClick={() => api.interrupt()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-zinc-400 whitespace-nowrap transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    打断
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    disabled={sending || !hasContent}
                    onClick={() => handleSend(false)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 whitespace-nowrap transition-all hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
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

            <LiveLevelMeters />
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
