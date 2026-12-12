import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  Play,
  Square,
  Check,
  Plus,
  Trash2,
  Download,
  Upload,
  X,
  BookmarkPlus,
  Headphones,
  ShieldCheck,
  Tag,
  RotateCcw,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { AppConfig, VoiceModelInfo } from '../types';
import { cn, EqualizerBars, SegmentedControl, SPRING_GENTLE, SPRING_SNAPPY } from './ui';

interface VoicesViewProps {
  config: AppConfig;
  previewingId: string | null;
  onSaveConfig: (next: AppConfig, silent?: boolean) => Promise<void>;
}

const QUICK_TAGS = [
  '女声',
  '男声',
  '二次元',
  '甜美',
  '温柔',
  '御姐',
  '萝莉',
  '少年',
  '旁白',
  '游戏',
  'ASMR',
  '搞笑',
  'anime',
  'female',
  'male',
];

export function VoicesView({ config, previewingId, onSaveConfig }: VoicesViewProps) {
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [titleLanguage, setTitleLanguage] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [sortBy, setSortBy] = useState<'score' | 'task_count' | 'created_at'>('task_count');
  const [selfOnly, setSelfOnly] = useState(false);
  const [visibility, setVisibility] = useState<'' | 'public' | 'unlist' | 'private'>('');
  const [licensedOnly, setLicensedOnly] = useState(false);
  const [authorFilter, setAuthorFilter] = useState<{ id: string; name: string } | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [models, setModels] = useState<VoiceModelInfo[]>([]);
  const [loading, setLoading] = useState(false);

  const toggleTag = (t: string) => {
    const clean = t.trim();
    if (!clean) return;
    setSelectedTags((prev) =>
      prev.includes(clean) ? prev.filter((x) => x !== clean) : [...prev, clean]
    );
  };

  const addCustomTag = () => {
    const clean = customTagInput.trim();
    if (!clean) return;
    if (!selectedTags.includes(clean)) {
      setSelectedTags((prev) => [...prev, clean]);
    }
    setCustomTagInput('');
  };

  const hasActiveFilters =
    Boolean(query.trim()) ||
    Boolean(language) ||
    Boolean(titleLanguage) ||
    selectedTags.length > 0 ||
    licensedOnly ||
    Boolean(visibility) ||
    Boolean(authorFilter);

  const resetFilters = () => {
    setQuery('');
    setLanguage('');
    setTitleLanguage('');
    setSelectedTags([]);
    setCustomTagInput('');
    setLicensedOnly(false);
    setVisibility('');
    setAuthorFilter(null);
  };

  // Import by URL / ID
  const [importInput, setImportInput] = useState('');
  const [importing, setImporting] = useState(false);

  // Clone modal
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneTitle, setCloneTitle] = useState('');
  const [cloneDesc, setCloneDesc] = useState('');
  const [cloneVis, setCloneVis] = useState<'private' | 'unlist' | 'public'>('private');
  const [cloneFiles, setCloneFiles] = useState<File[]>([]);
  const [cloning, setCloning] = useState(false);

  const fetchModels = async (targetPage = page) => {
    setLoading(true);
    try {
      const res = await api.listModels({
        title: query.trim(),
        tags: selectedTags,
        language,
        title_language: titleLanguage,
        visibility: selfOnly ? visibility : '',
        licensed: !selfOnly && licensedOnly,
        author_id: !selfOnly && authorFilter ? authorFilter.id : '',
        sort_by: sortBy,
        self_only: selfOnly,
        page: targetPage,
      });
      setTotal(res.total);
      setModels(res.items);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchModels(1);
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, titleLanguage, selectedTags, sortBy, selfOnly, visibility, licensedOnly, authorFilter]);

  const handleImport = async () => {
    if (!importInput.trim()) return;
    setImporting(true);
    try {
      const m = await api.importModel(importInput.trim());
      setModels((prev) => [m, ...prev.filter((x) => x.id !== m.id)]);
      setImportInput('');
      toast.success(`已导入音色：${m.title}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  const handlePreview = async (m: VoiceModelInfo) => {
    if (previewingId === m.id) {
      await api.stopPreview();
      return;
    }
    try {
      await api.previewModel(m);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleApply = async (m: VoiceModelInfo) => {
    await onSaveConfig(
      { ...config, reference_id: m.id, reference_name: m.title },
      true
    );
    toast.success(`当前音色已设为：${m.title}`);
  };

  const handleSavePreset = async (m: VoiceModelInfo) => {
    const exists = config.presets.some((p) => p.reference_id === m.id && p.name === m.title);
    if (exists) {
      toast.message('该音色已在预设列表中');
      return;
    }
    const nextPresets = [
      ...config.presets,
      {
        name: m.title,
        reference_id: m.id,
        model: config.tts_model,
        speed: config.speed,
        volume: config.volume,
        temperature: config.temperature,
        top_p: config.top_p,
        latency: config.latency,
        language: m.languages[0] || '',
        notes: m.author ? `by ${m.author}` : '',
      },
    ];
    await onSaveConfig({ ...config, presets: nextPresets }, true);
    toast.success(`已收藏到预设：${m.title}`);
  };

  const handleDelete = async (m: VoiceModelInfo) => {
    try {
      await api.deleteModel(m.id);
      setModels((prev) => prev.filter((x) => x.id !== m.id));
      toast.success(`已删除音色：${m.title}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloneTitle.trim() || cloneFiles.length === 0) {
      toast.error('请填写音色名称并上传参考音频');
      return;
    }
    setCloning(true);
    try {
      const fd = new FormData();
      fd.append('title', cloneTitle.trim());
      fd.append('description', cloneDesc.trim());
      fd.append('visibility', cloneVis);
      for (const f of cloneFiles) {
        fd.append('voices', f, f.name);
      }
      const created = await api.cloneModel(fd);
      toast.success(`克隆成功：${created.title}`);
      setCloneOpen(false);
      setCloneTitle('');
      setCloneDesc('');
      setCloneFiles([]);
      setSelfOnly(true);
      setModels((prev) => [created, ...prev]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Search & Controls Bar */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && fetchModels(1)}
              placeholder="搜索 Fish Audio 社区或我的音色..."
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 py-2 pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-white/25"
            />
          </div>

          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            title="按音频语种筛选"
            className="rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-300 outline-none"
          >
            <option value="">全部语种</option>
            <option value="zh">中文 (zh)</option>
            <option value="ja">日语 (ja)</option>
            <option value="en">英语 (en)</option>
            <option value="ko">韩语 (ko)</option>
            <option value="yue">粤语 (yue)</option>
            <option value="fr">法语 (fr)</option>
            <option value="de">德语 (de)</option>
            <option value="es">西语 (es)</option>
            <option value="ru">俄语 (ru)</option>
          </select>

          <select
            value={titleLanguage}
            onChange={(e) => setTitleLanguage(e.target.value)}
            title="按标题语言筛选（快速筛出中文/日文社区音色）"
            className="rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-300 outline-none"
          >
            <option value="">标题不限</option>
            <option value="zh">中文标题</option>
            <option value="ja">日文标题</option>
            <option value="en">英文标题</option>
            <option value="ko">韩文标题</option>
          </select>

          <SegmentedControl
            id="sort"
            value={sortBy}
            onChange={setSortBy}
            options={[
              { value: 'score', label: '综合' },
              { value: 'task_count', label: '热门' },
              { value: 'created_at', label: '最新' },
            ]}
          />

          {!selfOnly && (
            <button
              type="button"
              onClick={() => setLicensedOnly((v) => !v)}
              title="仅显示 Fish Audio 官方版权授权音色"
              className={cn(
                'inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors',
                licensedOnly
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-white/[0.08] bg-zinc-950 text-zinc-400 hover:text-zinc-200'
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              官方授权
            </button>
          )}

          <button
            type="button"
            onClick={() => setSelfOnly((v) => !v)}
            className={cn(
              'rounded-xl border px-2.5 py-2 text-xs font-medium transition-colors',
              selfOnly
                ? 'border-zinc-200/40 bg-zinc-100 text-zinc-950'
                : 'border-white/[0.08] bg-zinc-950 text-zinc-400 hover:text-zinc-200'
            )}
          >
            仅我的音色
          </button>

          {selfOnly && (
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as '' | 'public' | 'unlist' | 'private')}
              title="按可见性筛选我的音色"
              className="rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-300 outline-none"
            >
              <option value="">全部可见性</option>
              <option value="public">公开 (public)</option>
              <option value="unlist">未列出 (unlist)</option>
              <option value="private">私有 (private)</option>
            </select>
          )}

          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => fetchModels(1)}
            className="rounded-xl bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
          >
            搜索
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={() => setCloneOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-zinc-100 hover:bg-white/[0.1]"
          >
            <Plus className="h-3.5 w-3.5" />
            克隆新音色
          </motion.button>
        </div>

        {/* Style Tags + Custom Tag + Active Author Filter */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.05] pt-3">
          <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] text-zinc-500">
            <Tag className="h-3 w-3" />
            标签:
          </span>
          {QUICK_TAGS.map((t) => {
            const active = selectedTags.includes(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleTag(t)}
                className={cn(
                  'rounded-lg border px-2 py-0.5 text-[11px] transition-colors',
                  active
                    ? 'border-zinc-200/40 bg-zinc-100 font-medium text-zinc-950'
                    : 'border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:border-white/15 hover:text-zinc-200'
                )}
              >
                {t}
              </button>
            );
          })}
          {selectedTags
            .filter((t) => !QUICK_TAGS.includes(t))
            .map((t) => (
              <button
                key={`custom-${t}`}
                type="button"
                onClick={() => toggleTag(t)}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-200"
              >
                #{t}
                <X className="h-2.5 w-2.5" />
              </button>
            ))}

          <input
            type="text"
            value={customTagInput}
            onChange={(e) => setCustomTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomTag();
              }
            }}
            placeholder="+ 自定义标签回车"
            className="w-28 rounded-lg border border-white/[0.07] bg-zinc-950/70 px-2 py-0.5 text-[11px] text-zinc-200 placeholder-zinc-600 outline-none focus:border-white/25"
          />

          {authorFilter && !selfOnly && (
            <button
              type="button"
              onClick={() => setAuthorFilter(null)}
              title="点击清除作者筛选"
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200"
            >
              <User className="h-2.5 w-2.5" />
              @{authorFilter.name}
              <X className="h-2.5 w-2.5" />
            </button>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              重置筛选
            </button>
          )}
        </div>

        {/* Direct URL / Model ID Import */}
        <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.05] pt-3">
          <input
            type="text"
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleImport()}
            placeholder="粘贴 Fish Audio 音色链接 (https://fish.audio/m/...) 或 Model ID 直接导入"
            className="min-w-[240px] flex-1 rounded-xl border border-white/[0.07] bg-zinc-950/70 px-3 py-1.5 font-mono text-xs text-zinc-200 placeholder-zinc-600 outline-none focus:border-white/25"
          />
          <button
            type="button"
            disabled={importing || !importInput.trim()}
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.09] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            {importing ? '导入中...' : '直接导入'}
          </button>
          <span className="ml-auto flex items-center gap-2 text-[11px] text-zinc-500">
            {total > 0 && (
              <span className="rounded-md bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                共 {total.toLocaleString()} 个
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <Headphones className="h-3 w-3" />
              免费试听（仅耳机）
            </span>
          </span>
        </div>
      </div>

      {/* Model Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-white/[0.05] bg-[#111114]/60"
            />
          ))}
        </div>
      ) : models.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#111114]/60 py-14 text-center text-xs text-zinc-500">
          未找到匹配的音色模型。请检查 API Key 或尝试更换关键词。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          
            {models.map((m, idx) => {
              const isSelected = config.reference_id === m.id;
              const isPlaying = previewingId === m.id;
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ ...SPRING_GENTLE, delay: Math.min(idx * 0.02, 0.2) }}
                  className={cn(
                    'flex flex-col justify-between rounded-2xl border p-4 transition-colors',
                    isSelected
                      ? 'border-zinc-200/40 bg-zinc-100/[0.06]'
                      : 'border-white/[0.07] bg-[#111114]/90 hover:border-white/15'
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="truncate text-sm font-medium text-zinc-100">{m.title}</h4>
                      {isSelected && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                          <Check className="h-2.5 w-2.5" /> 使用中
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-500">
                      {m.description || '暂无简介'}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                      {m.author && (
                        <button
                          type="button"
                          disabled={!m.author_id || selfOnly}
                          title={m.author_id && !selfOnly ? `筛选 @${m.author} 的全部音色` : undefined}
                          onClick={() =>
                            m.author_id && !selfOnly && setAuthorFilter({ id: m.author_id, name: m.author })
                          }
                          className={cn(
                            'transition-colors',
                            m.author_id && !selfOnly && 'hover:text-zinc-200 hover:underline'
                          )}
                        >
                          @{m.author}
                        </button>
                      )}
                      {m.licensed && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          授权
                        </span>
                      )}
                      {m.languages.slice(0, 3).map((l) => (
                        <span key={l} className="rounded bg-white/[0.05] px-1.5 py-0.5 uppercase">
                          {l}
                        </span>
                      ))}
                      <span className="ml-auto">{m.task_count.toLocaleString()} 次</span>
                    </div>
                    {m.tags && m.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {m.tags.slice(0, 4).map((t) => {
                          const active = selectedTags.includes(t);
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => toggleTag(t)}
                              className={cn(
                                'rounded-md border px-1.5 py-0.5 text-[10px] transition-colors',
                                active
                                  ? 'border-zinc-200/40 bg-zinc-100 text-zinc-950'
                                  : 'border-white/[0.06] bg-white/[0.02] text-zinc-500 hover:border-white/15 hover:text-zinc-300'
                              )}
                            >
                              #{t}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center gap-1.5 border-t border-white/[0.05] pt-3">
                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      type="button"
                      onClick={() => handlePreview(m)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                        isPlaying
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                      )}
                    >
                      {isPlaying ? (
                        <>
                          <EqualizerBars />
                          <Square className="h-2.5 w-2.5 fill-current" />
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3 fill-current" />
                          免费试听
                        </>
                      )}
                    </motion.button>

                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      type="button"
                      onClick={() => handleApply(m)}
                      className="flex-1 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-950 hover:bg-white"
                    >
                      {isSelected ? '当前音色' : '应用音色'}
                    </motion.button>

                    <button
                      type="button"
                      title="收藏到预设"
                      onClick={() => handleSavePreset(m)}
                      className="rounded-lg border border-white/[0.08] p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                    </button>

                    {selfOnly && (
                      <button
                        type="button"
                        title="删除音色"
                        onClick={() => handleDelete(m)}
                        className="rounded-lg border border-white/[0.08] p-1.5 text-zinc-500 hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
        </div>
      )}

      {/* Pagination */}
      {total > 24 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => {
              const p = Math.max(1, page - 1);
              setPage(p);
              fetchModels(p);
            }}
            className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-35"
          >
            上一页
          </button>
          <span className="font-mono text-xs text-zinc-500">
            第 {page} 页 · 共 {total} 个
          </span>
          <button
            type="button"
            disabled={page * 24 >= total}
            onClick={() => {
              const p = page + 1;
              setPage(p);
              fetchModels(p);
            }}
            className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-35"
          >
            下一页
          </button>
        </div>
      )}

      {/* Animated Clone Voice Modal */}
      <AnimatePresence>
        {cloneOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            onClick={() => setCloneOpen(false)}
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={SPRING_SNAPPY}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleCloneSubmit}
              className="w-full max-w-md rounded-2xl border border-white/10 bg-[#121216] p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-100">克隆专属音色 (Fish Audio)</h3>
                <button
                  type="button"
                  onClick={() => setCloneOpen(false)}
                  className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">音色名称</label>
                <input
                  required
                  value={cloneTitle}
                  onChange={(e) => setCloneTitle(e.target.value)}
                  placeholder="例如：我的二次元声线"
                  className="w-full rounded-xl border border-white/[0.09] bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-white/30"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">简介（可选）</label>
                <input
                  value={cloneDesc}
                  onChange={(e) => setCloneDesc(e.target.value)}
                  placeholder="备注音色特点"
                  className="w-full rounded-xl border border-white/[0.09] bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-white/30"
                />
              </div>

              <div className="flex items-center justify-between">
                <label className="text-xs text-zinc-400">可见性</label>
                <SegmentedControl
                  id="clone-vis"
                  value={cloneVis}
                  onChange={setCloneVis}
                  options={[
                    { value: 'private', label: '私有' },
                    { value: 'unlist', label: '仅链接' },
                    { value: 'public', label: '公开' },
                  ]}
                />
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-white/15 bg-zinc-950/60 p-5 text-center transition-colors hover:border-white/30">
                <Upload className="mb-2 h-5 w-5 text-zinc-400" />
                <span className="text-xs text-zinc-300">
                  点击选择参考音频（WAV / MP3 / FLAC，建议 10-30 秒清晰干声）
                </span>
                {cloneFiles.length > 0 && (
                  <span className="mt-1.5 font-mono text-[11px] text-emerald-400">
                    已选 {cloneFiles.length} 个文件：{cloneFiles.map((f) => f.name).join(', ')}
                  </span>
                )}
                <input
                  type="file"
                  accept="audio/*"
                  multiple
                  className="hidden"
                  onChange={(e) => setCloneFiles(Array.from(e.target.files || []))}
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCloneOpen(false)}
                  className="rounded-xl border border-white/[0.08] px-3.5 py-2 text-xs text-zinc-400 hover:text-zinc-200"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={cloning}
                  className="rounded-xl bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
                >
                  {cloning ? '上传训练中...' : '开始克隆'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
