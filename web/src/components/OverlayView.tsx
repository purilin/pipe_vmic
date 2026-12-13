import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Check,
  Mic,
  Pin,
  PinOff,
  Radio,
  RefreshCw,
  Send,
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
  EMOTION_TAGS,
  type AppConfig,
  type FavoriteClip,
  type TelemetryState,
} from '../types';
import { cn, SPRING_SNAPPY } from './ui';

interface OverlayViewProps {
  config: AppConfig;
  telemetry: TelemetryState;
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
    // Fallback when previewed in a regular browser tab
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

const TOKEN_REGEX =
  /(<\|phoneme_start\|>.*?<\|phoneme_end\|>|@[a-zA-Z]{1,6}[1-5]\b|\[[a-zA-Z0-9_\- ]+\])/g;

function expandInlinePhonemes(raw: string): string {
  return raw.replace(
    /@([a-zA-Z]{1,6}[1-5])\b/g,
    (_, p: string) => `<|phoneme_start|>${p.toLowerCase()}<|phoneme_end|>`
  );
}

function createChipElement(token: string, kind: 'emotion' | 'phoneme', label: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.contentEditable = 'false';
  span.dataset.token = token;
  span.dataset.kind = kind;
  span.className =
    kind === 'emotion'
      ? 'mx-0.5 inline-flex select-none items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-400/15 px-1.5 py-0.5 align-baseline text-[12px] font-medium text-emerald-200'
      : 'mx-0.5 inline-flex select-none items-center gap-1 rounded-md border border-amber-400/35 bg-amber-400/15 px-1.5 py-0.5 align-baseline font-mono text-[11px] font-medium text-amber-200';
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

export function OverlayView({
  config,
  telemetry,
  favorites,
  onSaveConfig,
  onRefresh,
  onToggleMute,
}: OverlayViewProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const [hasText, setHasText] = useState(false);
  const [sending, setSending] = useState(false);

  // Pin state: default initialized from !overlay_auto_hide
  const [pinned, setPinned] = useState(!(config.overlay_auto_hide ?? true));
  const [showFavorites, setShowFavorites] = useState(false);

  // AI Director preview flow (Ctrl+A generate / Ctrl+Y accept)
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiPreview, setAiPreview] = useState<{ text: string; styleName: string } | null>(null);
  const [confirmFlashSeq, setConfirmFlashSeq] = useState(0);

  // Slash completion
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);

  useEffect(() => {
    setPinned(!(config.overlay_auto_hide ?? true));
  }, [config.overlay_auto_hide]);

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

  // Register native IPC wake hook
  useEffect(() => {
    focusEditor();
    window.__pipeVmicOverlayShow = () => {
      onRefresh().catch(() => {});
      requestAnimationFrame(() => focusEditor());
    };
    return () => {
      delete window.__pipeVmicOverlayShow;
    };
  }, [focusEditor, onRefresh]);

  const syncHasText = useCallback(() => {
    const raw = serializeComposer(editorRef.current).trim();
    setHasText(raw.length > 0);
  }, []);

  const slashCandidates = useMemo(() => {
    if (slashQuery === null) return [];
    const q = slashQuery.toLowerCase();
    return EMOTION_TAGS.filter(
      (e) =>
        !q ||
        e.tag.toLowerCase().includes(q) ||
        e.label.toLowerCase().includes(q) ||
        (e.aliases && e.aliases.some((a) => a.toLowerCase().includes(q)))
    ).slice(0, 8);
  }, [slashQuery]);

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

  const insertSlashEmotion = useCallback(
    (tag: string, label: string) => {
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

          const chip = createChipElement(tag, 'emotion', label);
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
        if (slashQuery !== null) {
          setSlashQuery(null);
        } else if (aiPreview) {
          setAiPreview(null);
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
  }, [slashQuery, aiPreview, showFavorites, handleAiGenerate, handleAcceptAiPreview, focusEditor]);

  const pos = config.overlay_position || 'center';
  const alignClass =
    pos === 'top'
      ? 'items-start pt-16'
      : pos === 'bottom'
      ? 'items-end pb-16'
      : 'items-center';

  const cardWidth = Math.min(Math.max(config.overlay_width || 660, 480), 960);
  const aiStyles = config.ai_styles || [];

  return (
    <div
      className={cn(
        'fixed inset-0 flex justify-center px-4 select-none bg-transparent',
        alignClass
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          hideNativeOverlay();
        }
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: pos === 'top' ? -12 : 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={SPRING_SNAPPY}
        style={{ width: '100%', maxWidth: `${cardWidth}px` }}
        className="relative flex flex-col gap-2"
      >
        {/* Floating AI Preview Card (above Spotlight card) */}
        <AnimatePresence>
          {(aiGenerating || aiPreview) && (
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={SPRING_SNAPPY}
              className="rounded-2xl border border-violet-400/30 bg-zinc-950/92 p-3 shadow-[0_18px_50px_rgba(0,0,0,0.65)] backdrop-blur-2xl"
            >
              {aiGenerating ? (
                <div className="flex items-center gap-2.5 text-xs text-violet-200">
                  <Sparkles className="h-3.5 w-3.5 animate-spin text-violet-400" />
                  <span>AI 台词导演正在构思...</span>
                  <div className="ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-white/10">
                    <div className="ai-shimmer-bar h-full w-full" />
                  </div>
                </div>
              ) : (
                aiPreview && (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="inline-flex items-center gap-1.5 font-medium text-violet-300">
                        <Wand2 className="h-3 w-3" />
                        {aiPreview.styleName}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleAiGenerate}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.1]"
                        >
                          <RefreshCw className="h-3 w-3" />
                          换一句 (Ctrl+A)
                        </button>
                        <button
                          type="button"
                          onClick={handleAcceptAiPreview}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-400/20 px-2 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/40 hover:bg-emerald-400/30"
                        >
                          <Check className="h-3 w-3" />
                          采用 (Ctrl+Y)
                        </button>
                        <button
                          type="button"
                          onClick={() => setAiPreview(null)}
                          className="rounded-md p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="select-text text-sm leading-relaxed text-zinc-100">
                      {aiPreview.text}
                    </div>
                  </div>
                )
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Slash Emotion Picker */}
        <AnimatePresence>
          {slashQuery !== null && slashCandidates.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              className="rounded-xl border border-white/12 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-2xl"
            >
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                {slashCandidates.map((item, idx) => (
                  <button
                    key={item.tag}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertSlashEmotion(item.tag, item.label);
                    }}
                    className={cn(
                      'flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                      idx === slashIndex
                        ? 'bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-400/40'
                        : 'text-zinc-300 hover:bg-white/[0.06]'
                    )}
                  >
                    <span className="truncate font-medium">{item.label}</span>
                    <span className="ml-1 truncate font-mono text-[10px] text-zinc-500">
                      {item.tag}
                    </span>
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Glassmorphic Spotlight Card */}
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.12] bg-zinc-950/88 shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop-blur-2xl">
          {/* Non-remounting confirm flash ring */}
          {confirmFlashSeq > 0 && (
            <div
              key={confirmFlashSeq}
              className="composer-confirm-flash pointer-events-none absolute inset-0 z-20 rounded-2xl"
            />
          )}

          {/* Top Compact Header Bar */}
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  telemetry.connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-zinc-600'
                )}
              />
              <Radio className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              {config.presets.length > 0 ? (
                <select
                  value={config.reference_name}
                  onChange={(e) => {
                    const p = config.presets.find((x) => x.name === e.target.value);
                    if (!p) return;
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
                  }}
                  className="max-w-[190px] truncate rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-xs text-zinc-200 outline-none hover:bg-white/[0.08]"
                >
                  {!config.presets.some((p) => p.name === config.reference_name) && (
                    <option value={config.reference_name}>{config.reference_name || '默认音色'}</option>
                  )}
                  {config.presets.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="truncate text-xs font-medium text-zinc-300">
                  {config.reference_name || '默认音色'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowFavorites((v) => !v)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors',
                  showFavorites
                    ? 'border-amber-400/40 bg-amber-400/15 text-amber-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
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
                  'inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors',
                  telemetry.muted
                    ? 'border-red-500/40 bg-red-500/15 text-red-300'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                )}
                title={telemetry.muted ? '已静音（点击取消）' : '静音虚拟麦'}
              >
                {telemetry.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => setPinned((p) => !p)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors',
                  pinned
                    ? 'border-sky-400/40 bg-sky-400/15 text-sky-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                )}
                title={pinned ? '已钉住：发送后保持浮层打开' : '自动收起：发送后立即隐藏浮层'}
              >
                {pinned ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
                <span>{pinned ? '钉住' : '发完收起'}</span>
              </button>

              <button
                type="button"
                onClick={hideNativeOverlay}
                className="inline-flex items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                title="隐藏浮层 (Esc)"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Collapsible Favorites Quick-Play Drawer */}
          <AnimatePresence initial={false}>
            {showFavorites && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden border-b border-white/[0.07] bg-white/[0.02]"
              >
                <div className="max-h-40 overflow-y-auto p-2.5">
                  {favorites.length === 0 ? (
                    <div className="py-3 text-center text-xs text-zinc-500">
                      还没有收藏的原声片段，可在 Web UI 历史记录点击星标收藏。
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {favorites.map((fav) => (
                        <button
                          key={fav.id}
                          type="button"
                          onClick={() => handlePlayFavorite(fav)}
                          className="group inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-amber-400/20 bg-amber-400/[0.07] px-2.5 py-1.5 text-left text-xs text-zinc-200 transition-all hover:border-amber-400/45 hover:bg-amber-400/15"
                          title={`零额度原声速发 · ${fav.voice_name}`}
                        >
                          <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                          <span className="truncate">{fav.text}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Rich ContentEditable Composer */}
          <div className="relative px-4 pt-3 pb-2">
            {!hasText && (
              <div className="pointer-events-none absolute top-3 left-4 text-sm text-zinc-500">
                输入台词直接发送… 输入 / 插入情绪标签，Ctrl+A AI 润色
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
                if (slashQuery !== null && slashCandidates.length > 0) {
                  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSlashIndex((i) => (i + 1) % slashCandidates.length);
                    return;
                  }
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSlashIndex((i) => (i - 1 + slashCandidates.length) % slashCandidates.length);
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    const picked = slashCandidates[slashIndex];
                    if (picked) insertSlashEmotion(picked.tag, picked.label);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              className="min-h-[54px] max-h-[140px] select-text overflow-y-auto whitespace-pre-wrap break-words text-[15px] leading-relaxed text-zinc-100 outline-none"
            />
          </div>

          {/* Single-Row Compact Bottom Action Bar */}
          <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] bg-white/[0.015] px-3 py-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onMouseDown={() => api.pttStart().catch(() => {})}
                onMouseUp={() => api.pttStop().catch(() => {})}
                onMouseLeave={() => {
                  if (telemetry.ptt) api.pttStop().catch(() => {});
                }}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                  telemetry.ptt
                    ? 'border-red-400/50 bg-red-500/20 text-red-200'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                )}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>PTT</span>
              </button>

              {aiStyles.length > 0 && (
                <select
                  value={config.ai_active_style_id || 'cute'}
                  onChange={(e) =>
                    onSaveConfig({ ...config, ai_active_style_id: e.target.value }, true)
                  }
                  className="max-w-[125px] truncate rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300 outline-none hover:bg-white/[0.08]"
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
                onClick={handleAiGenerate}
                disabled={aiGenerating}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-400/12 px-2.5 py-1 text-xs font-medium text-violet-200 transition-colors hover:bg-violet-400/22 disabled:opacity-50"
                title="AI 润色或生成台词 (Ctrl+A)"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>AI</span>
                <kbd className="hidden rounded bg-black/30 px-1 font-mono text-[10px] text-violet-300/80 sm:inline">
                  ^A
                </kbd>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => api.interrupt().catch(() => {})}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200"
                title="打断当前播报"
              >
                <Square className="h-3 w-3" />
                <span>打断</span>
              </button>

              <motion.button
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={handleSend}
                disabled={!hasText || sending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:bg-white disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                <span>发送</span>
              </motion.button>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
