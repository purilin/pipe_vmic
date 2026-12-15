import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  ChevronDown,
  Mic,
  Pin,
  PinOff,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import {
  EMOTION_CATEGORY_LABELS,
  EMOTION_TAGS,
  type AppConfig,
  type FavoriteClip,
  type SpeechRecord,
  type TelemetryState,
} from '../types';
import { cn } from './ui';

interface OverlayViewProps {
  config: AppConfig;
  telemetry: TelemetryState;
  history: SpeechRecord[];
  favorites: FavoriteClip[];
  onSaveConfig: (next: AppConfig, silent?: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  onToggleMute: () => Promise<void>;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        overlay?: {
          postMessage: (msg: string) => void;
        };
      };
    };
    __pipeVmicOverlayShow?: () => void;
  }
}

function hideNativeOverlay() {
  try {
    window.webkit?.messageHandlers?.overlay?.postMessage('hide');
  } catch {
    // Fallback when previewed in a normal browser tab
  }
}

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
] as const;

interface OverlaySlashOption {
  id: string;
  kind: 'phoneme' | 'emotion';
  label: string;
  chipLabel: string;
  hint: string;
  rawToken: string;
}

interface HashAudioOption {
  key: string;
  kind: 'favorite' | 'history';
  favId?: string;
  histId?: number;
  text: string;
  voiceName: string;
  meta: string;
}

const TOKEN_REGEX =
  /(<\|phoneme_start\|>.*?<\|phoneme_end\|>|@[a-zA-Z]{1,6}[1-5]\b|\[[a-zA-Z0-9_\- ]+\])/g;

function expandInlinePhonemes(raw: string): string {
  return raw.replace(
    /@([a-zA-Z]{1,6}[1-5])\b/g,
    (_, p: string) => `<|phoneme_start|>${p.toLowerCase()}<|phoneme_end|>`
  );
}

function createChipElement(
  token: string,
  kind: 'emotion' | 'phoneme',
  label: string
): HTMLSpanElement {
  const span = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.token = token;
  span.dataset.kind = kind;
  span.className =
    kind === 'emotion'
      ? 'mx-0.5 inline-flex select-none items-center rounded-md border border-emerald-400/35 bg-emerald-400/15 px-1.5 py-0.5 align-baseline text-[12px] font-medium text-emerald-200'
      : 'mx-0.5 inline-flex select-none items-center rounded-md border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 align-baseline font-mono text-[11px] font-medium text-amber-200';
  span.textContent = label;
  return span;
}

function serializeComposer(root: HTMLElement | null): string {
  if (!root) return '';
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent || '').replace(/\u200B/g, '');
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      if (el.dataset.token) {
        out += el.dataset.token;
        return;
      }
      if (el.tagName === 'BR') {
        out += '\n';
        return;
      }
      const isBlock = el.tagName === 'DIV' || el.tagName === 'P';
      if (isBlock && out.length > 0 && !out.endsWith('\n')) {
        out += '\n';
      }
      el.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return out;
}

function renderComposerFromText(root: HTMLElement, text: string) {
  root.innerHTML = '';
  if (!text) return;
  const parts = text.split(TOKEN_REGEX);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('<|phoneme_start|>') && part.endsWith('<|phoneme_end|>')) {
      const inner = part.slice('<|phoneme_start|>'.length, -'<|phoneme_end|>'.length).trim();
      root.appendChild(createChipElement(part, 'phoneme', inner));
    } else if (/^@[a-zA-Z]{1,6}[1-5]$/.test(part)) {
      const inner = part.slice(1).toLowerCase();
      root.appendChild(
        createChipElement(`<|phoneme_start|>${inner}<|phoneme_end|>`, 'phoneme', inner)
      );
    } else if (part.startsWith('[') && part.endsWith(']')) {
      const label = EMOTION_LABEL_MAP[part] || part.slice(1, -1);
      root.appendChild(createChipElement(part, 'emotion', label));
    } else {
      root.appendChild(document.createTextNode(part));
    }
  }
  const spacer = document.createTextNode('\u200B');
  root.appendChild(spacer);
  const sel = window.getSelection();
  if (sel) {
    const range = document.createRange();
    range.setStart(spacer, spacer.length);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

type OpenMenu = 'none' | 'voice' | 'style' | 'delay';

export function OverlayView({
  config,
  telemetry,
  history,
  favorites,
  onSaveConfig,
  onRefresh,
  onToggleMute,
}: OverlayViewProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const [hasText, setHasText] = useState(false);
  const [sending, setSending] = useState(false);
  const [repaintPulse, setRepaintPulse] = useState(false);

  // Pin state initialized from !overlay_auto_hide
  const [pinned, setPinned] = useState(!(config.overlay_auto_hide ?? true));
  const [showFavorites, setShowFavorites] = useState(false);
  const [showLayoutSettings, setShowLayoutSettings] = useState(false);
  const [localWidth, setLocalWidth] = useState(config.overlay_width || 660);
  const [localOpacity, setLocalOpacity] = useState(config.overlay_opacity ?? 94);
  const [openMenu, setOpenMenu] = useState<OpenMenu>('none');

  // AI Director preview flow (Ctrl+A generate / Ctrl+Y accept)
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiPreview, setAiPreview] = useState<{ text: string; styleName: string } | null>(null);
  const [confirmFlashSeq, setConfirmFlashSeq] = useState(0);

  // Slash emotion & phoneme completion
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);

  // Leading-# audio quick-replay (favorites -> recent cached history)
  const [hashQuery, setHashQuery] = useState<string | null>(null);
  const [hashIndex, setHashIndex] = useState(0);

  useEffect(() => {
    setPinned(!(config.overlay_auto_hide ?? true));
  }, [config.overlay_auto_hide]);

  useEffect(() => {
    setLocalWidth(config.overlay_width || 660);
  }, [config.overlay_width]);

  useEffect(() => {
    setLocalOpacity(config.overlay_opacity ?? 94);
  }, [config.overlay_opacity]);

  const focusEditor = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }, []);

  // Force repaint & focus whenever the native layer-shell window is shown via IPC
  useEffect(() => {
    focusEditor();
    window.__pipeVmicOverlayShow = () => {
      setOpenMenu('none');
      setRepaintPulse(true);
      void document.documentElement.offsetHeight;
      onRefresh().catch(() => {});
      requestAnimationFrame(() => {
        setRepaintPulse(false);
        focusEditor();
      });
    };
    return () => {
      delete window.__pipeVmicOverlayShow;
    };
  }, [focusEditor, onRefresh]);

  const syncHasText = useCallback(() => {
    const raw = serializeComposer(editorRef.current);
    const trimmed = raw.trim();
    setHasText(trimmed.length > 0);
    if (raw.startsWith('#')) {
      setHashQuery(raw.slice(1).trim());
      setHashIndex(0);
    } else {
      setHashQuery(null);
    }
  }, []);

  const slashCandidates = useMemo<OverlaySlashOption[]>(() => {
    if (slashQuery === null || hashQuery !== null) return [];
    const q = slashQuery.trim().toLowerCase();
    const opts: OverlaySlashOption[] = [];

    // 1. Explicit pinyin with tone digit (e.g. /hang2)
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
    const scoredEmotions: { score: number; usage: number; popular: number; opt: OverlaySlashOption }[] = [];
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

    // 3. Untoned pinyin (e.g. /hang -> hang1..hang4)
    if (/^[a-z]{1,6}$/.test(q)) {
      const exactEmotion = EMOTION_TAGS.some(
        (e) => e.tag.slice(1, -1).toLowerCase() === q || (e.aliases ?? []).includes(q)
      );
      if (!exactEmotion) {
        for (const t of TONES) {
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

    // 4. Common polyphones (e.g. /行 -> hang2, xing2)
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
  }, [slashQuery, hashQuery, config.emotion_usage]);

  const hashCandidates = useMemo<HashAudioOption[]>(() => {
    if (hashQuery === null) return [];
    const q = hashQuery.toLowerCase();
    const list: HashAudioOption[] = [];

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

  const checkSlashTrigger = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) {
      setSlashQuery(null);
      return;
    }
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) {
      setSlashQuery(null);
      return;
    }
    const textBefore = (node.textContent || '').slice(0, sel.anchorOffset);
    const m = textBefore.match(/\/([a-zA-Z0-9_\u4e00-\u9fa5-]*)$/);
    if (m) {
      setSlashQuery(m[1]);
      setSlashIndex(0);
    } else {
      setSlashQuery(null);
    }
  }, []);

  const insertSlashOption = useCallback(
    (opt: OverlaySlashOption) => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || !sel.rangeCount) return;
      const node = sel.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) {
        const offset = sel.anchorOffset;
        const full = node.textContent || '';
        const before = full.slice(0, offset);
        const m = before.match(/\/([a-zA-Z0-9_\u4e00-\u9fa5-]*)$/);
        if (m) {
          const start = offset - m[0].length;
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, offset);
          range.deleteContents();

          const chip = createChipElement(opt.rawToken, opt.kind, opt.chipLabel);
          const spacer = document.createTextNode('\u200B');
          range.insertNode(spacer);
          range.insertNode(chip);

          const nextRange = document.createRange();
          nextRange.setStart(spacer, spacer.length);
          nextRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nextRange);
        }
      }
      setSlashQuery(null);
      syncHasText();
    },
    [syncHasText]
  );

  const handlePlayHashOption = useCallback(
    async (opt: HashAudioOption) => {
      try {
        if (opt.kind === 'favorite' && opt.favId) {
          await api.playFavorite(opt.favId, true);
        } else if (opt.kind === 'history' && opt.histId !== undefined) {
          await api.replayHistory(opt.histId, true);
        }
        if (editorRef.current) {
          editorRef.current.innerHTML = '';
        }
        setHasText(false);
        setHashQuery(null);
        setSlashQuery(null);
        if (!pinned) {
          hideNativeOverlay();
        } else {
          focusEditor();
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
      }
    },
    [pinned, focusEditor]
  );

  const handleSend = useCallback(async () => {
    if (sending) return;
    const raw = serializeComposer(editorRef.current).trim();
    if (!raw) return;
    const expanded = expandInlinePhonemes(raw);
    setSending(true);
    try {
      await api.speak(expanded, false, 'overlay');
      if (editorRef.current) {
        editorRef.current.innerHTML = '';
      }
      setHasText(false);
      setAiPreview(null);
      setSlashQuery(null);
      setOpenMenu('none');
      if (!pinned) {
        hideNativeOverlay();
      } else {
        focusEditor();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }, [sending, pinned, focusEditor]);

  const handleAiGenerate = useCallback(async () => {
    if (aiGenerating) return;
    const raw = serializeComposer(editorRef.current).trim();
    setOpenMenu('none');
    setAiGenerating(true);
    try {
      const res = await api.aiGenerate({
        instruction: raw || undefined,
        current_text: raw || undefined,
        style_id: config.ai_active_style_id || 'cute',
        mode: raw ? 'polish' : 'generate',
      });
      setAiPreview({ text: res.text, styleName: res.style_name });
    } catch (e) {
      toast.error(`AI 生成失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setAiGenerating(false);
    }
  }, [aiGenerating, config.ai_active_style_id]);

  const handleAcceptAiPreview = useCallback(() => {
    if (!aiPreview || !editorRef.current) return;
    renderComposerFromText(editorRef.current, aiPreview.text);
    setAiPreview(null);
    setConfirmFlashSeq((n) => n + 1);
    syncHasText();
    focusEditor();
  }, [aiPreview, syncHasText, focusEditor]);

  const handlePlayFavorite = async (fav: FavoriteClip) => {
    try {
      await api.playFavorite(fav.id, true);
      if (!pinned) {
        hideNativeOverlay();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  // Global keyboard shortcuts inside overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isComposingRef.current || e.isComposing || e.keyCode === 229) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (openMenu !== 'none') {
          setOpenMenu('none');
          focusEditor();
        } else if (hashQuery !== null) {
          setHashQuery(null);
        } else if (slashQuery !== null) {
          setSlashQuery(null);
        } else if (aiPreview) {
          setAiPreview(null);
        } else if (showLayoutSettings) {
          setShowLayoutSettings(false);
          focusEditor();
        } else if (showFavorites) {
          setShowFavorites(false);
          focusEditor();
        } else {
          hideNativeOverlay();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'a') {
          e.preventDefault();
          handleAiGenerate();
          return;
        }
        if (k === 'y' && aiPreview) {
          e.preventDefault();
          handleAcceptAiPreview();
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    openMenu,
    hashQuery,
    slashQuery,
    aiPreview,
    showLayoutSettings,
    showFavorites,
    handleAiGenerate,
    handleAcceptAiPreview,
    focusEditor,
  ]);

  const pos = config.overlay_position || 'center';
  const alignClass =
    pos === 'top'
      ? 'items-start pt-16'
      : pos === 'bottom'
      ? 'items-end pb-16'
      : 'items-center';

  const cardWidth = Math.min(Math.max(localWidth, 500), 920);
  const bgOpacity = Math.min(Math.max(localOpacity, 55), 100);
  const aiStyles = config.ai_styles || [];
  const activeStyle =
    aiStyles.find((s) => s.id === (config.ai_active_style_id || 'cute')) || aiStyles[0];

  // Solid-translucent studio surface (NO backdrop-blur so WebKitGTK never drops the background!)
  const surfaceStyle: React.CSSProperties = {
    opacity: repaintPulse ? 0.996 : 1,
    backgroundColor: `rgba(13, 13, 18, ${(bgOpacity / 100).toFixed(2)})`,
    backgroundImage:
      'radial-gradient(ellipse 85% 65% at 50% 0%, rgba(var(--app-accent-rgb), 0.13), transparent 70%)',
    boxShadow:
      '0 26px 72px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(255, 255, 255, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.09)',
  };

  return (
    <div
      className={cn(
        'fixed inset-0 flex justify-center px-4 select-none bg-transparent',
        alignClass
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          setOpenMenu('none');
          hideNativeOverlay();
        }
      }}
    >
      <div
        style={{ width: '100%', maxWidth: `${cardWidth}px` }}
        className="relative flex flex-col gap-2.5"
        onMouseDown={() => {
          if (openMenu !== 'none') setOpenMenu('none');
        }}
      >
        {/* Floating AI Director Preview Card (above Spotlight shell) */}
        {(aiGenerating || aiPreview) && (
          <div
            style={{
              backgroundColor: 'rgba(17, 15, 26, 0.96)',
              boxShadow:
                '0 18px 48px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(167, 139, 250, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
            }}
            className="rounded-2xl px-4 py-3"
          >
            {aiGenerating ? (
              <div className="flex items-center gap-2.5 text-xs text-violet-200">
                <Sparkles className="h-3.5 w-3.5 animate-spin text-violet-400" />
                <span>AI 台词导演正在构思...</span>
                <div className="ml-auto h-1.5 w-28 overflow-hidden rounded-full bg-white/10">
                  <div className="ai-shimmer-bar h-full w-full" />
                </div>
              </div>
            ) : (
              aiPreview && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-violet-300">
                      <Wand2 className="h-3 w-3" />
                      {aiPreview.styleName}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleAiGenerate}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-200 outline-none hover:bg-white/[0.12]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>换一句</span>
                        <kbd className="font-mono text-[10px] text-zinc-400">^A</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={handleAcceptAiPreview}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-400/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/40 outline-none hover:bg-emerald-400/30"
                      >
                        <Check className="h-3 w-3" />
                        <span>采用</span>
                        <kbd className="font-mono text-[10px] text-emerald-300/80">^Y</kbd>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAiPreview(null)}
                        className="rounded-lg p-1 text-zinc-400 outline-none hover:bg-white/10 hover:text-zinc-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="select-text text-[14px] leading-relaxed text-zinc-100">
                    {aiPreview.text}
                  </div>
                </div>
              )
            )}
          </div>
        )}

        {/* Floating Leading-# Audio Quick-Replay Picker (Favorites -> Recent) */}
        {hashQuery !== null && (
          <div
            style={{
              backgroundColor: 'rgba(14, 14, 20, 0.97)',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(255, 255, 255, 0.13)',
            }}
            className="rounded-xl p-1.5"
          >
            <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-zinc-500">
              <span># 音频速发（收藏 → 最近）</span>
              <span>Tab 切换 · Enter 零额度重播</span>
            </div>
            {hashCandidates.length === 0 ? (
              <div className="px-2.5 py-2 text-center text-xs text-zinc-500">
                没有匹配的可重播音频
              </div>
            ) : (
              <div className="max-h-56 space-y-0.5 overflow-y-auto">
                {hashCandidates.map((item, idx) => {
                  const active = idx === hashIndex;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handlePlayHashOption(item);
                      }}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs outline-none transition-colors',
                        active
                          ? 'bg-white/[0.12] text-zinc-100 ring-1 ring-white/20'
                          : 'text-zinc-300 hover:bg-white/[0.06]'
                      )}
                    >
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium',
                          item.kind === 'favorite'
                            ? 'bg-amber-400/18 text-amber-200'
                            : 'bg-sky-400/15 text-sky-200'
                        )}
                      >
                        {item.kind === 'favorite' ? (
                          <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                        ) : (
                          <Clock className="h-2.5 w-2.5" />
                        )}
                        {item.kind === 'favorite' ? '收藏' : '最近'}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{item.text}</span>
                      <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                        {item.voiceName} · {item.meta}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Floating Slash Emotion & Phoneme Picker */}
        {slashQuery !== null && slashCandidates.length > 0 && (
          <div
            style={{
              backgroundColor: 'rgba(14, 14, 20, 0.97)',
              boxShadow: '0 16px 40px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.12)',
            }}
            className="rounded-xl p-1.5"
          >
            <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-zinc-500">
              <span>/ 语气标签与中文注音</span>
              <span>Tab 切换 · Enter 插入</span>
            </div>
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-2">
              {slashCandidates.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertSlashOption(item);
                  }}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs outline-none transition-colors',
                    idx === slashIndex
                      ? item.kind === 'phoneme'
                        ? 'bg-amber-400/20 text-amber-100 ring-1 ring-amber-400/40'
                        : 'bg-emerald-400/20 text-emerald-100 ring-1 ring-emerald-400/40'
                      : 'text-zinc-300 hover:bg-white/[0.07]'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        'shrink-0 rounded px-1 py-0.5 text-[9px] font-medium',
                        item.kind === 'phoneme'
                          ? 'bg-amber-400/20 text-amber-200'
                          : 'bg-emerald-400/20 text-emerald-200'
                      )}
                    >
                      {item.kind === 'phoneme' ? '注音' : '语气'}
                    </span>
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Unified Studio Spotlight Shell */}
        <div
          style={surfaceStyle}
          className="relative rounded-[20px]"
        >
          {/* Non-remounting confirm flash ring */}
          {confirmFlashSeq > 0 && (
            <div
              key={confirmFlashSeq}
              className="composer-confirm-flash pointer-events-none absolute inset-0 z-20 rounded-[20px]"
            />
          )}

          {/* Zone 1: Hero Input Row (Spotlight-first) */}
          <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
            {/* Live status dot */}
            <div className="mt-2 flex shrink-0 items-center">
              <span
                className={cn(
                  'h-2.5 w-2.5 rounded-full transition-colors',
                  telemetry.ptt
                    ? 'bg-red-400 shadow-[0_0_10px_rgba(248,113,113,0.85)]'
                    : telemetry.muted
                    ? 'bg-zinc-600'
                    : telemetry.connected
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.75)]'
                    : 'bg-amber-400'
                )}
                title={
                  telemetry.ptt
                    ? 'PTT 录音中'
                    : telemetry.muted
                    ? '虚拟麦已静音'
                    : telemetry.connected
                    ? 'PipeWire 虚拟麦已连接'
                    : '连接中...'
                }
              />
            </div>

            {/* ContentEditable Composer */}
            <div className="relative min-w-0 flex-1">
              {!hasText && (
                <div className="pointer-events-none absolute inset-x-0 top-0.5 truncate text-[15px] text-zinc-500">
                  输入台词直接发送…  <span className="text-zinc-600">/ 语气与注音 · # 历史音频 · ^A AI</span>
                </div>
              )}
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                  syncHasText();
                  checkSlashTrigger();
                }}
                onBeforeInput={(e) => {
                  const ie = e.nativeEvent as InputEvent;
                  if (
                    ie.inputType === 'insertParagraph' &&
                    !isComposingRef.current &&
                    !ie.isComposing
                  ) {
                    e.preventDefault();
                  }
                }}
                onInput={() => {
                  syncHasText();
                  if (!isComposingRef.current) {
                    checkSlashTrigger();
                  }
                }}
                onKeyDown={(e) => {
                  if (isComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (hashQuery !== null && hashCandidates.length > 0) {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      setHashIndex((i) =>
                        e.shiftKey
                          ? (i - 1 + hashCandidates.length) % hashCandidates.length
                          : (i + 1) % hashCandidates.length
                      );
                      return;
                    }
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHashIndex((i) => (i + 1) % hashCandidates.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHashIndex(
                        (i) => (i - 1 + hashCandidates.length) % hashCandidates.length
                      );
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      const picked = hashCandidates[hashIndex] ?? hashCandidates[0];
                      if (picked) handlePlayHashOption(picked);
                      return;
                    }
                  }
                  if (slashQuery !== null && slashCandidates.length > 0) {
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      setSlashIndex((i) =>
                        e.shiftKey
                          ? (i - 1 + slashCandidates.length) % slashCandidates.length
                          : (i + 1) % slashCandidates.length
                      );
                      return;
                    }
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSlashIndex((i) => (i + 1) % slashCandidates.length);
                      return;
                    }
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSlashIndex(
                        (i) => (i - 1 + slashCandidates.length) % slashCandidates.length
                      );
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      const picked = slashCandidates[slashIndex] ?? slashCandidates[0];
                      if (picked) insertSlashOption(picked);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                className="min-h-[30px] max-h-[132px] select-text overflow-y-auto whitespace-pre-wrap break-words text-[15px] leading-relaxed text-zinc-100 outline-none"
              />
            </div>

            {/* Inline Primary Send + Close */}
            <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={handleSend}
                disabled={!hasText || sending}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold outline-none transition-all',
                  hasText && !sending
                    ? 'bg-zinc-100 text-zinc-950 shadow-sm hover:bg-white'
                    : 'bg-white/[0.06] text-zinc-500 cursor-not-allowed'
                )}
              >
                <Send className="h-3 w-3" />
                <span>发送</span>
              </button>
              <button
                type="button"
                onClick={hideNativeOverlay}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 outline-none transition-colors hover:bg-white/[0.08] hover:text-zinc-200"
                title="隐藏浮层 (Esc)"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Zone 2: Collapsible Favorites Quick-Play Strip */}
          {showFavorites && (
            <div className="border-t border-white/[0.07] bg-black/25 px-3.5 py-2.5">
              {favorites.length === 0 ? (
                <div className="py-1.5 text-center text-[11px] text-zinc-500">
                  还没有收藏原声，可在 Web UI 历史记录点星标收藏
                </div>
              ) : (
                <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                  {favorites.map((fav) => (
                    <button
                      key={fav.id}
                      type="button"
                      onClick={() => handlePlayFavorite(fav)}
                      className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-2.5 py-1 text-left text-[11px] text-zinc-200 outline-none transition-colors hover:border-amber-400/50 hover:bg-amber-400/18"
                      title={`零额度原声速发 · ${fav.voice_name}`}
                    >
                      <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                      <span className="truncate">{fav.text}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Zone 2.5: Built-in Minimal Layout Settings Drawer */}
          {showLayoutSettings && (
            <div className="border-t border-white/[0.07] bg-black/30 px-4 py-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Position */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">弹出位置</span>
                  <div className="inline-flex rounded-lg border border-white/[0.08] bg-white/[0.03] p-0.5">
                    {(
                      [
                        { id: 'top', label: '顶部' },
                        { id: 'center', label: '居中' },
                        { id: 'bottom', label: '底部' },
                      ] as const
                    ).map((opt) => {
                      const active = pos === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            onSaveConfig({ ...config, overlay_position: opt.id }, true)
                          }
                          className={cn(
                            'rounded-md px-2.5 py-0.5 text-[11px] font-medium outline-none transition-colors',
                            active
                              ? 'bg-zinc-100 text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-200'
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Default Auto-Hide */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-400">默认发完收起</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextAutoHide = !(config.overlay_auto_hide ?? true);
                      setPinned(!nextAutoHide);
                      onSaveConfig({ ...config, overlay_auto_hide: nextAutoHide }, true);
                    }}
                    className={cn(
                      'inline-flex h-6 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium outline-none transition-colors',
                      config.overlay_auto_hide ?? true
                        ? 'border-emerald-400/35 bg-emerald-400/15 text-emerald-200'
                        : 'border-white/[0.08] bg-white/[0.04] text-zinc-400'
                    )}
                  >
                    <span>{config.overlay_auto_hide ?? true ? '开启' : '关闭'}</span>
                  </button>
                </div>

                {/* Width */}
                <div className="flex items-center gap-2.5">
                  <span className="shrink-0 text-[11px] text-zinc-400">宽度</span>
                  <input
                    type="range"
                    min={500}
                    max={900}
                    step={20}
                    value={cardWidth}
                    onChange={(e) => setLocalWidth(Number(e.target.value))}
                    onMouseUp={(e) =>
                      onSaveConfig(
                        { ...config, overlay_width: Number((e.target as HTMLInputElement).value) },
                        true
                      )
                    }
                    onTouchEnd={(e) =>
                      onSaveConfig(
                        { ...config, overlay_width: Number((e.target as HTMLInputElement).value) },
                        true
                      )
                    }
                    className="studio-range flex-1"
                  />
                  <span className="w-11 text-right font-mono text-[10px] text-zinc-400">
                    {cardWidth}px
                  </span>
                </div>

                {/* Background Opacity */}
                <div className="flex items-center gap-2.5">
                  <span className="shrink-0 text-[11px] text-zinc-400">不透明度</span>
                  <input
                    type="range"
                    min={65}
                    max={100}
                    step={1}
                    value={bgOpacity}
                    onChange={(e) => setLocalOpacity(Number(e.target.value))}
                    onMouseUp={(e) =>
                      onSaveConfig(
                        { ...config, overlay_opacity: Number((e.target as HTMLInputElement).value) },
                        true
                      )
                    }
                    onTouchEnd={(e) =>
                      onSaveConfig(
                        { ...config, overlay_opacity: Number((e.target as HTMLInputElement).value) },
                        true
                      )
                    }
                    className="studio-range flex-1"
                  />
                  <span className="w-11 text-right font-mono text-[10px] text-zinc-400">
                    {bgOpacity}%
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Zone 3: Unified Minimal Control Footer (Zero native <select>!) */}
          <div className="flex items-center justify-between gap-2 rounded-b-[20px] border-t border-white/[0.07] bg-white/[0.02] px-3.5 py-2">
            {/* Left Cluster: Voice Preset · AI Director · PTT */}
            <div className="flex min-w-0 items-center gap-1.5">
              {/* Custom Voice Preset Popover */}
              <div
                className="relative"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'voice' ? 'none' : 'voice'))}
                  className={cn(
                    'inline-flex h-7 max-w-[150px] items-center gap-1 rounded-lg border px-2 text-[11px] font-medium outline-none transition-colors',
                    openMenu === 'voice'
                      ? 'border-white/25 bg-white/[0.11] text-zinc-100'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                  )}
                  title="切换音色预设"
                >
                  <span className="truncate">{config.reference_name || '默认音色'}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
                </button>

                {openMenu === 'voice' && (
                  <div
                    style={{
                      backgroundColor: 'rgba(16, 16, 22, 0.98)',
                      boxShadow:
                        '0 14px 36px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.12)',
                    }}
                    className="absolute bottom-9 left-0 z-30 min-w-[190px] max-w-[260px] rounded-xl p-1"
                  >
                    {config.presets.length === 0 ? (
                      <div className="px-2.5 py-2 text-[11px] text-zinc-500">暂无音色预设</div>
                    ) : (
                      config.presets.map((p) => {
                        const active = p.name === config.reference_name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            onClick={() => {
                              setOpenMenu('none');
                              onSaveConfig(
                                {
                                  ...config,
                                  reference_id: p.reference_id,
                                  reference_name: p.name,
                                  tts_model: p.model,
                                  speed: p.speed,
                                  volume: p.volume,
                                  temperature: p.temperature,
                                  top_p: p.top_p,
                                  latency: p.latency,
                                  language: p.language,
                                },
                                true
                              );
                              focusEditor();
                            }}
                            className={cn(
                              'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] outline-none transition-colors',
                              active
                                ? 'bg-white/[0.1] font-medium text-zinc-100'
                                : 'text-zinc-300 hover:bg-white/[0.06]'
                            )}
                          >
                            <span className="truncate">{p.name}</span>
                            {active && <Check className="h-3 w-3 shrink-0 text-emerald-400" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Unified Split AI Pill: [✦ AI ^A | 软萌可爱 ▾] */}
              <div
                className="relative flex items-center"
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={handleAiGenerate}
                  disabled={aiGenerating}
                  className="inline-flex h-7 items-center gap-1 rounded-l-lg border border-r-0 border-violet-400/25 bg-violet-400/[0.12] px-2 text-[11px] font-medium text-violet-200 outline-none transition-colors hover:bg-violet-400/22 disabled:opacity-50"
                  title="AI 润色或生成台词 (Ctrl+A)"
                >
                  <Wand2 className="h-3 w-3" />
                  <span>AI</span>
                  <kbd className="font-mono text-[10px] text-violet-300/75">^A</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'style' ? 'none' : 'style'))}
                  className={cn(
                    'inline-flex h-7 max-w-[110px] items-center gap-1 rounded-r-lg border border-violet-400/25 px-2 text-[11px] outline-none transition-colors',
                    openMenu === 'style'
                      ? 'bg-violet-400/25 text-violet-100'
                      : 'bg-violet-400/[0.07] text-violet-200/85 hover:bg-violet-400/18'
                  )}
                  title="切换 AI 风格"
                >
                  <span className="truncate">{activeStyle?.name || '软萌可爱'}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                </button>

                {openMenu === 'style' && aiStyles.length > 0 && (
                  <div
                    style={{
                      backgroundColor: 'rgba(16, 16, 22, 0.98)',
                      boxShadow:
                        '0 14px 36px rgba(0,0,0,0.8), 0 0 0 1px rgba(167,139,250,0.28)',
                    }}
                    className="absolute bottom-9 left-0 z-30 min-w-[170px] rounded-xl p-1"
                  >
                    {aiStyles.map((st) => {
                      const active = st.id === (config.ai_active_style_id || 'cute');
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => {
                            setOpenMenu('none');
                            onSaveConfig({ ...config, ai_active_style_id: st.id }, true);
                            focusEditor();
                          }}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] outline-none transition-colors',
                            active
                              ? 'bg-violet-400/20 font-medium text-violet-100'
                              : 'text-zinc-300 hover:bg-white/[0.06]'
                          )}
                        >
                          <span className="truncate">{st.name}</span>
                          {active && <Check className="h-3 w-3 shrink-0 text-violet-300" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* PTT Pill */}
              <button
                type="button"
                onMouseDown={() => api.pttStart().catch(() => {})}
                onMouseUp={() => api.pttStop().catch(() => {})}
                onMouseLeave={() => {
                  if (telemetry.ptt) api.pttStop().catch(() => {});
                }}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium outline-none transition-colors',
                  telemetry.ptt
                    ? 'border-red-400/50 bg-red-500/20 text-red-200'
                    : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                )}
                title="按住说话 (PTT)"
              >
                <Mic className="h-3 w-3" />
                <span>PTT</span>
              </button>
            </div>

            {/* Right Cluster: Delay · Favorites · Mute · Pin · Layout · Stop */}
            <div className="flex shrink-0 items-center gap-1">
              <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'delay' ? 'none' : 'delay'))}
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-lg border px-2 font-mono text-[11px] outline-none transition-colors',
                    (config.send_delay_ms ?? 0) > 0
                      ? 'border-amber-400/40 bg-amber-400/18 text-amber-200'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                  )}
                  title="设置发送延迟时间"
                >
                  <Clock className="h-3 w-3" />
                  <span>
                    {(config.send_delay_ms ?? 0) > 0
                      ? `${((config.send_delay_ms ?? 0) / 1000).toFixed(
                          (config.send_delay_ms ?? 0) % 1000 === 0 ? 0 : 1
                        )}s`
                      : '0s'}
                  </span>
                </button>
                {openMenu === 'delay' && (
                  <div
                    style={{
                      backgroundColor: 'rgba(16, 16, 22, 0.98)',
                      boxShadow:
                        '0 14px 36px rgba(0,0,0,0.8), 0 0 0 1px rgba(255,255,255,0.12)',
                    }}
                    className="absolute right-0 bottom-9 z-30 w-48 rounded-xl p-2"
                  >
                    <div className="mb-1.5 flex items-center justify-between px-0.5 text-[10px] text-zinc-400">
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
                              setOpenMenu('none');
                              focusEditor();
                            }}
                            className={cn(
                              'rounded-lg px-2 py-1 font-mono text-[11px] outline-none transition-colors',
                              active
                                ? 'bg-amber-400/25 text-amber-100 ring-1 ring-amber-400/45'
                                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.1]'
                            )}
                          >
                            {ms === 0 ? '关闭' : `${ms / 1000}s`}
                          </button>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-white/[0.07] pt-2">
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
              <button
                type="button"
                onClick={() => { setShowFavorites((v) => !v); setShowLayoutSettings(false); }}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium outline-none transition-colors',
                  showFavorites
                    ? 'border-amber-400/40 bg-amber-400/18 text-amber-200'
                    : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                )}
                title="展开/收起收藏原声速发"
              >
                <Star className="h-3 w-3" />
                <span>收藏</span>
                {favorites.length > 0 && (
                  <span className="font-mono text-[10px] opacity-80">{favorites.length}</span>
                )}
              </button>

              <button
                type="button"
                onClick={onToggleMute}
                className={cn(
                  'inline-flex h-7 w-7 items-center justify-center rounded-lg border outline-none transition-colors',
                  telemetry.muted
                    ? 'border-red-500/40 bg-red-500/18 text-red-300'
                    : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                )}
                title={telemetry.muted ? '已静音（点击取消）' : '静音虚拟麦'}
              >
                {telemetry.muted ? (
                  <VolumeX className="h-3.5 w-3.5" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setPinned((p) => !p)}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] outline-none transition-colors',
                  pinned
                    ? 'border-sky-400/40 bg-sky-400/18 text-sky-200'
                    : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                )}
                title={pinned ? '已钉住：发送后保持浮层打开' : '自动收起：发送后立即隐藏浮层'}
              >
                {pinned ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
                <span>{pinned ? '钉住' : '收起'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowLayoutSettings((v) => !v);
                  setShowFavorites(false);
                }}
                className={cn(
                  'inline-flex h-7 w-7 items-center justify-center rounded-lg border outline-none transition-colors',
                  showLayoutSettings
                    ? 'border-white/30 bg-white/[0.14] text-zinc-100'
                    : 'border-white/[0.08] bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                )}
                title="浮层排版设置"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={() => api.interrupt().catch(() => {})}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-400 outline-none transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
                title="打断当前播报"
              >
                <Square className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
