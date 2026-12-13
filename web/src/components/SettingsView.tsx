import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Eye,
  EyeOff,
  Save,
  Plus,
  X,
  KeyRound,
  Sparkles,
  Check,
  Wand2,
  Trash2,
  Mic,
  Cpu,
  RotateCcw,
  Sliders,
  Layers,
  Copy,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  APP_THEMES,
  ASR_MODELS,
  STAGE_VISUALS,
  TTS_MODELS,
  type AiStylePreset,
  type AppConfig,
  type StageVisualId,
  type ThemeId,
} from '../types';
import { cn, SectionCard, SegmentedControl, SliderRow, SpringSwitch, SPRING_SNAPPY } from './ui';

interface SettingsViewProps {
  config: AppConfig;
  configPath: string;
  onSaveConfig: (next: AppConfig) => Promise<void>;
}

type SettingsTab = 'fish' | 'ai' | 'asr' | 'visual' | 'overlay' | 'system';

const NAV_ITEMS: { id: SettingsTab; label: string; desc: string; icon: React.ReactNode }[] = [
  {
    id: 'fish',
    label: 'Fish Audio 与合成',
    desc: 'API 凭证、模型与语速参数',
    icon: <KeyRound className="h-4 w-4" />,
  },
  {
    id: 'ai',
    label: 'AI 台词导演',
    desc: '大模型接口与风格提示词',
    icon: <Wand2 className="h-4 w-4" />,
  },
  {
    id: 'asr',
    label: '语音识别与 VAD',
    desc: '自动变声、灵敏度与热词',
    icon: <Mic className="h-4 w-4" />,
  },
  {
    id: 'visual',
    label: '主题与视觉',
    desc: '配色主题与 60fps 舞台动效',
    icon: <Sparkles className="h-4 w-4" />,
  },
  {
    id: 'overlay',
    label: 'Overlay 浮层',
    desc: 'Wayland 快捷键浮层位置与行为',
    icon: <Layers className="h-4 w-4" />,
  },
  {
    id: 'system',
    label: '虚拟麦与系统',
    desc: 'PipeWire 节点与配置文件',
    icon: <Cpu className="h-4 w-4" />,
  },
];

export function SettingsView({ config, configPath, onSaveConfig }: SettingsViewProps) {
  const [section, setSection] = useState<SettingsTab>('fish');
  const [draft, setDraft] = useState<AppConfig>(config);
  const [showKey, setShowKey] = useState(false);
  const [showAiKey, setShowAiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newKeyterm, setNewKeyterm] = useState('');

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(config),
    [draft, config]
  );

  const setField = <K extends keyof AppConfig>(key: K, val: AppConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveConfig(draft);
    } finally {
      setSaving(false);
    }
  };

  // Ctrl+S / Cmd+S quick save anywhere in Settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDirty) handleSave();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirty, draft, saving]);

  const addKeyterm = () => {
    const t = newKeyterm.trim();
    if (!t || draft.asr_keyterms.includes(t)) return;
    setField('asr_keyterms', [...draft.asr_keyterms, t]);
    setNewKeyterm('');
  };

  return (
    <div className="relative pb-24">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        {/* Left Category Navigation Sidebar */}
        <aside className="w-full shrink-0 lg:sticky lg:top-20 lg:w-60">
          <div className="rounded-2xl border border-white/[0.07] bg-[#111114]/90 p-2 backdrop-blur-md">
            <div className="flex items-center justify-between px-2.5 pb-2 pt-1.5">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                <Sliders className="h-3.5 w-3.5 text-zinc-500" />
                设置分类
              </span>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[10px]',
                  isDirty
                    ? 'bg-amber-400/15 text-amber-300'
                    : 'bg-emerald-500/10 text-emerald-400/80'
                )}
              >
                {isDirty ? '未保存' : '已同步'}
              </span>
            </div>

            <nav className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">
              {NAV_ITEMS.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={cn(
                      'group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-all',
                      active
                        ? 'bg-white/[0.09] text-zinc-50 shadow-sm ring-1 ring-white/[0.1]'
                        : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                    )}
                  >
                    <span
                      className={cn(
                        'shrink-0 transition-colors',
                        active
                          ? item.id === 'ai'
                            ? 'text-violet-300'
                            : 'text-zinc-100'
                          : 'text-zinc-500 group-hover:text-zinc-300'
                      )}
                    >
                      {item.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium">{item.label}</div>
                      <div className="hidden truncate text-[10px] text-zinc-500 lg:block">
                        {item.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </nav>

            <div className="mt-2 hidden border-t border-white/[0.06] px-2.5 pt-2.5 lg:block">
              <div className="text-[10px] text-zinc-500">快捷键 Ctrl+S 随时保存</div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-600" title={configPath}>
                {configPath}
              </div>
            </div>
          </div>
        </aside>

        {/* Right Active Settings Pane */}
        <div className="min-w-0 flex-1 space-y-4">
          {section === 'fish' && (
            <>
              <SectionCard
                title="Fish Audio API 凭证"
                subtitle="支持环境变量 FISH_API_KEY 或直接保存在本地"
              >
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  <div className="space-y-1.5 md:col-span-2">
                    <label className="flex items-center gap-1.5 text-xs text-zinc-400">
                      <KeyRound className="h-3.5 w-3.5" />
                      API Key
                    </label>
                    <div className="relative">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draft.api_key}
                        onChange={(e) => setField('api_key', e.target.value)}
                        placeholder="粘贴你的 Fish Audio API Key"
                        className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 py-2 pl-3 pr-9 font-mono text-xs text-zinc-100 outline-none focus:border-white/25"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                      >
                        {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">API Base URL</label>
                    <input
                      type="text"
                      value={draft.api_base}
                      onChange={(e) => setField('api_base', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-white/25"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">当前音色 Reference ID</label>
                    <input
                      type="text"
                      value={draft.reference_id}
                      onChange={(e) => setField('reference_id', e.target.value)}
                      placeholder="留空则使用模型默认音色"
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-white/25"
                    />
                  </div>
                </div>
              </SectionCard>

              <SectionCard
                title="TTS 语音合成引擎"
                subtitle="完整适配 Fish Audio S3 Pro / Drama 3 / S2.1 Pro"
              >
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-xs text-zinc-400">默认模型</label>
                      <select
                        value={draft.tts_model}
                        onChange={(e) => setField('tts_model', e.target.value)}
                        className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200 outline-none"
                      >
                        {TTS_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs text-zinc-400">延迟档位</label>
                      <SegmentedControl
                        id="latency"
                        value={draft.latency as 'low' | 'balanced' | 'normal'}
                        onChange={(v) => setField('latency', v)}
                        options={[
                          { value: 'low', label: '低延迟' },
                          { value: 'balanced', label: '均衡' },
                          { value: 'normal', label: '标准' },
                        ]}
                        className="w-full justify-between"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SliderRow
                      label="语速"
                      value={draft.speed}
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      format={(v) => `${v.toFixed(2)}x`}
                      onChange={(v) => setField('speed', v)}
                    />
                    <SliderRow
                      label="音量增益 (dB)"
                      value={draft.volume}
                      min={-12}
                      max={12}
                      step={1}
                      format={(v) => `${v > 0 ? '+' : ''}${v} dB`}
                      onChange={(v) => setField('volume', v)}
                    />
                    <SliderRow
                      label="Temperature（越低前后句语气越稳定）"
                      value={draft.temperature}
                      min={0.1}
                      max={1.0}
                      step={0.05}
                      format={(v) => v.toFixed(2)}
                      onChange={(v) => setField('temperature', v)}
                    />
                    <SliderRow
                      label="Top-P"
                      value={draft.top_p}
                      min={0.1}
                      max={1.0}
                      step={0.05}
                      format={(v) => v.toFixed(2)}
                      onChange={(v) => setField('top_p', v)}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                    <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2.5">
                      <span className="text-xs text-zinc-300">文本规范化 (normalize)</span>
                      <SpringSwitch checked={draft.normalize} onChange={(v) => setField('normalize', v)} />
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2.5">
                      <span className="text-xs text-zinc-300">上下文连贯</span>
                      <SpringSwitch
                        checked={draft.condition_on_previous_chunks}
                        onChange={(v) => setField('condition_on_previous_chunks', v)}
                      />
                    </div>
                  </div>
                </div>
              </SectionCard>
            </>
          )}

          {section === 'ai' && (
            <SectionCard
              title="AI 台词导演（OpenAI 兼容接口）"
              subtitle="描述意图自动生成带 Fish Audio 71 种情绪标签与多音字注音的台词，支持自定义风格提示词"
              action={
                <span className="inline-flex items-center gap-1 rounded-lg border border-violet-400/25 bg-violet-500/10 px-2 py-0.5 text-[11px] text-violet-300">
                  <Wand2 className="h-3 w-3" />
                  Ctrl+A 生成 · Ctrl+Y 采用
                </span>
              }
            >
              <div className="space-y-4">
                {/* Quick Provider Fill Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500">快捷填入预设：</span>
                  {[
                    { label: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
                    { label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
                    {
                      label: 'Gemini OpenAI',
                      base: 'https://generativelanguage.googleapis.com/v1beta/openai',
                      model: 'gemini-2.5-flash',
                    },
                    { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
                    { label: 'Ollama 本地', base: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
                  ].map((prov) => (
                    <button
                      key={prov.label}
                      type="button"
                      onClick={() => {
                        setField('ai_api_base', prov.base);
                        setField('ai_model', prov.model);
                      }}
                      className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-zinc-300 transition-colors hover:border-violet-400/35 hover:bg-violet-500/10 hover:text-violet-200"
                    >
                      {prov.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">API Base URL</label>
                    <input
                      type="text"
                      value={draft.ai_api_base || ''}
                      onChange={(e) => setField('ai_api_base', e.target.value)}
                      placeholder="https://api.deepseek.com/v1"
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-violet-400/40"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">AI API Key（或环境变量 AI_API_KEY）</label>
                    <div className="relative">
                      <input
                        type={showAiKey ? 'text' : 'password'}
                        value={draft.ai_api_key || ''}
                        onChange={(e) => setField('ai_api_key', e.target.value)}
                        placeholder="sk-..."
                        className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 py-2 pl-3 pr-9 font-mono text-xs text-zinc-200 outline-none focus:border-violet-400/40"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAiKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                      >
                        {showAiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">模型名称 (model)</label>
                    <input
                      type="text"
                      value={draft.ai_model || ''}
                      onChange={(e) => setField('ai_model', e.target.value)}
                      placeholder="deepseek-chat"
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none focus:border-violet-400/40"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <SliderRow
                    label="创意温度 (AI Temperature)"
                    value={draft.ai_temperature ?? 0.7}
                    min={0.1}
                    max={1.3}
                    step={0.05}
                    onChange={(v) => setField('ai_temperature', v)}
                  />
                  <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2.5">
                    <div>
                      <div className="text-xs text-zinc-200">附带最近 5 条播报上下文</div>
                      <div className="text-[11px] text-zinc-500">衔接刚才聊的话题与语气，减少割裂感</div>
                    </div>
                    <SpringSwitch
                      checked={draft.ai_include_history ?? true}
                      onChange={(v) => setField('ai_include_history', v)}
                    />
                  </div>
                </div>

                {/* Style Prompt Presets Manager */}
                <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">风格提示词预设</div>
                      <div className="text-[11px] text-zinc-500">
                        只需写人设和语气偏好，Fish Audio 的 71 种情绪/音效与注音规范会自动注入
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const list = draft.ai_styles ?? [];
                        const newStyle: AiStylePreset = {
                          id: `style_${Date.now()}`,
                          name: `自定义风格 ${list.length + 1}`,
                          description: '自定义人设提示词',
                          prompt: '在这里描述你希望 AI 扮演的语气、口癖和常用情绪风格...',
                        };
                        setField('ai_styles', [...list, newStyle]);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-violet-400/30 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新增风格
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                    {(draft.ai_styles ?? []).map((st, idx) => {
                      const isActiveStyle = (draft.ai_active_style_id || 'cute') === st.id;
                      return (
                        <div
                          key={st.id}
                          className={cn(
                            'space-y-2 rounded-xl border p-3 transition-colors',
                            isActiveStyle
                              ? 'border-violet-400/35 bg-violet-500/[0.06]'
                              : 'border-white/[0.07] bg-zinc-950/70'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={st.name}
                              onChange={(e) => {
                                const next = [...(draft.ai_styles ?? [])];
                                next[idx] = { ...st, name: e.target.value };
                                setField('ai_styles', next);
                              }}
                              className="min-w-0 flex-1 rounded-lg border border-white/[0.06] bg-zinc-900/80 px-2 py-1 text-xs font-medium text-zinc-100 outline-none focus:border-violet-400/40"
                            />
                            <button
                              type="button"
                              onClick={() => setField('ai_active_style_id', st.id)}
                              className={cn(
                                'shrink-0 rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors',
                                isActiveStyle
                                  ? 'border-violet-400/40 bg-violet-500/20 text-violet-200'
                                  : 'border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                              )}
                            >
                              {isActiveStyle ? '使用中' : '设为默认'}
                            </button>
                            <button
                              type="button"
                              title="删除此风格"
                              disabled={(draft.ai_styles ?? []).length <= 1}
                              onClick={() => {
                                const next = (draft.ai_styles ?? []).filter((_, i) => i !== idx);
                                setField('ai_styles', next);
                                if (draft.ai_active_style_id === st.id && next[0]) {
                                  setField('ai_active_style_id', next[0].id);
                                }
                              }}
                              className="rounded-lg p-1 text-zinc-500 hover:bg-red-500/15 hover:text-red-300 disabled:opacity-30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <textarea
                            rows={3}
                            value={st.prompt}
                            onChange={(e) => {
                              const next = [...(draft.ai_styles ?? [])];
                              next[idx] = { ...st, prompt: e.target.value };
                              setField('ai_styles', next);
                            }}
                            placeholder="填写人设、语气和说话风格提示词..."
                            className="w-full resize-none rounded-lg border border-white/[0.06] bg-zinc-900/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-zinc-300 outline-none focus:border-violet-400/40"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </SectionCard>
          )}

          {section === 'asr' && (
            <SectionCard
              title="ASR 语音转写 & VAD 自动变声"
              subtitle="支持 Fish Audio Transcribe 2 Pro 热词与免按键语音触发"
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">ASR 模型</label>
                    <select
                      value={draft.asr_model}
                      onChange={(e) => setField('asr_model', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-2.5 py-2 text-xs text-zinc-200 outline-none"
                    >
                      {ASR_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">识别语种（留空自动）</label>
                    <input
                      value={draft.asr_language}
                      onChange={(e) => setField('asr_language', e.target.value)}
                      placeholder="zh / ja / en"
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2.5">
                    <span className="text-xs text-zinc-300">识别后自动通过虚拟麦说出</span>
                    <SpringSwitch checked={draft.stt_auto_send} onChange={(v) => setField('stt_auto_send', v)} />
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2.5">
                    <span className="text-xs text-zinc-300">标注环境音/笑声事件</span>
                    <SpringSwitch
                      checked={draft.asr_tag_audio_events}
                      onChange={(v) => setField('asr_tag_audio_events', v)}
                    />
                  </div>
                </div>

                <SliderRow
                  label="VAD 触发阈值（环境吵时适当调高）"
                  value={draft.vad_threshold}
                  min={0.005}
                  max={0.15}
                  step={0.005}
                  format={(v) => v.toFixed(3)}
                  onChange={(v) => setField('vad_threshold', v)}
                />

                <div className="space-y-2 border-t border-white/[0.06] pt-3">
                  <label className="text-xs text-zinc-400">专有热词 (Keyterms)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {draft.asr_keyterms.map((k) => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-zinc-300"
                      >
                        {k}
                        <button
                          type="button"
                          onClick={() =>
                            setField(
                              'asr_keyterms',
                              draft.asr_keyterms.filter((x) => x !== k)
                            )
                          }
                          className="text-zinc-500 hover:text-zinc-200"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newKeyterm}
                      onChange={(e) => setNewKeyterm(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addKeyterm())}
                      placeholder="添加热词（如角色名、游戏术语）"
                      className="flex-1 rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none"
                    />
                    <button
                      type="button"
                      onClick={addKeyterm}
                      className="rounded-xl border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </SectionCard>
          )}

          {section === 'visual' && (
            <>
              <SectionCard
                title="界面配色主题"
                subtitle="点击即可实时切换全站主题配色与氛围光晕"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {APP_THEMES.map((t) => {
                    const currentTheme = (draft.theme || 'obsidian') as ThemeId;
                    const active = currentTheme === t.id;
                    return (
                      <motion.button
                        key={t.id}
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        type="button"
                        onClick={() => {
                          const next = { ...draft, theme: t.id };
                          setDraft(next);
                          document.documentElement.setAttribute('data-theme', t.id);
                          onSaveConfig(next);
                        }}
                        className={cn(
                          'group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all',
                          active
                            ? 'border-white/35 bg-white/[0.08] shadow-lg'
                            : 'border-white/[0.07] bg-zinc-950/60 hover:border-white/20 hover:bg-white/[0.04]'
                        )}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              {t.swatches.map((hex, i) => (
                                <span
                                  key={i}
                                  style={{ backgroundColor: hex }}
                                  className="h-3.5 w-3.5 rounded-full border border-white/20 shadow-sm"
                                />
                              ))}
                            </div>
                            {active ? (
                              <span
                                style={{ backgroundColor: `${t.swatches[2]}28`, color: t.swatches[2] }}
                                className="inline-flex h-4 w-4 items-center justify-center rounded-full"
                              >
                                <Check className="h-2.5 w-2.5" />
                              </span>
                            ) : (
                              <span className="font-mono text-[9px] text-zinc-600">{t.tag}</span>
                            )}
                          </div>
                          <div className="mt-2.5 text-xs font-semibold text-zinc-100">{t.label}</div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">{t.desc}</p>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </SectionCard>

              <SectionCard
                title="对话页主舞台动效"
                subtitle="自定义对话界面中央区域的 60fps 实时音频可视化动效，点击即刻生效"
              >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {STAGE_VISUALS.map((vis) => {
                  const current = (draft.stage_visual || 'resonance') as StageVisualId;
                  const active = current === vis.id;
                  return (
                    <button
                      key={vis.id}
                      type="button"
                      onClick={() => {
                        const next = { ...draft, stage_visual: vis.id };
                        setDraft(next);
                        onSaveConfig(next);
                      }}
                      className={cn(
                        'group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all',
                        active
                          ? 'border-emerald-400/50 bg-emerald-400/[0.08] text-zinc-100'
                          : 'border-white/[0.07] bg-zinc-950/60 text-zinc-300 hover:border-white/20 hover:bg-white/[0.04]'
                      )}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[9px] tracking-wider text-zinc-500">
                            {vis.tag}
                          </span>
                          {active ? (
                            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400/20 text-emerald-300">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          ) : (
                            <Sparkles className="h-3 w-3 text-zinc-600 opacity-0 transition-opacity group-hover:opacity-100" />
                          )}
                        </div>
                        <div className="mt-1.5 text-xs font-semibold text-zinc-100">{vis.label}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">{vis.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </SectionCard>
            </>
          )}

          {section === 'overlay' && (
            <>
              <SectionCard
                title="Wayland Overlay 浮层行为"
                subtitle="基于 wlr-layer-shell，可在 Hyprland / Niri / Sway 全屏游戏上层 0ms 呼出"
              >
                <div className="space-y-5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">浮层弹出位置</div>
                      <div className="text-[11px] text-zinc-500">
                        默认屏幕正中（Spotlight 风格），可按习惯调整到顶部或底部
                      </div>
                    </div>
                    <SegmentedControl
                      id="overlay-position"
                      value={draft.overlay_position || 'center'}
                      onChange={(v) => setField('overlay_position', v)}
                      options={[
                        { value: 'center', label: '居中' },
                        { value: 'top', label: '顶部' },
                        { value: 'bottom', label: '底部' },
                      ]}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">发送后自动收起</div>
                      <div className="text-[11px] text-zinc-500">
                        按 Enter 发送或点击收藏速发后立即隐藏浮层，焦点自动还给游戏（浮层右上角可随时临时钉住）
                      </div>
                    </div>
                    <SpringSwitch
                      checked={draft.overlay_auto_hide ?? true}
                      onChange={(v) => setField('overlay_auto_hide', v)}
                    />
                  </div>

                  <div className="border-t border-white/[0.06] pt-4">
                    <SliderRow
                      label="浮层宽度"
                      value={draft.overlay_width ?? 660}
                      min={520}
                      max={860}
                      step={20}
                      format={(v) => `${v} px`}
                      onChange={(v) => setField('overlay_width', v)}
                    />
                  </div>
                </div>
              </SectionCard>

              <SectionCard
                title="合成器快捷键与 Nix 配置示例"
                subtitle="点击右侧按钮一键复制"
              >
                <div className="space-y-3">
                  {[
                    {
                      title: 'NixOS / Home Manager（模块化按需启用）',
                      code: `services.pipe-vmic = {
  enable = true;          # 核心：CLI + 后台持久化虚拟声卡
  webUi.enable = true;    # 按需开启浏览器 Web UI
  overlay.enable = true;  # 按需开启 Wayland Overlay 预热服务
};`,
                    },
                    {
                      title: 'Hyprland 快捷键绑定',
                      code: 'bind = SUPER, V, exec, pipe-vmic overlay',
                    },
                    {
                      title: 'Niri 快捷键绑定',
                      code: 'Mod+V { spawn "pipe-vmic" "overlay"; }',
                    },
                    {
                      title: 'Sway 快捷键绑定',
                      code: 'bindsym $mod+v exec pipe-vmic overlay',
                    },
                  ].map((snip) => (
                    <div
                      key={snip.title}
                      className="rounded-xl border border-white/[0.07] bg-zinc-950/70 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-zinc-300">{snip.title}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(snip.code).then(() => {
                              toast.success(`已复制：${snip.title}`);
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.1]"
                        >
                          <Copy className="h-3 w-3" />
                          复制
                        </button>
                      </div>
                      <pre className="mt-2 overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-300/90">
                        {snip.code}
                      </pre>
                    </div>
                  ))}
                </div>
              </SectionCard>
            </>
          )}

          {section === 'system' && (
            <SectionCard
              title="PipeWire 虚拟麦克风节点"
              subtitle="节点名称修改将在下次重启服务后生效"
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">节点名 (node_name)</label>
                    <input
                      value={draft.node_name}
                      onChange={(e) => setField('node_name', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-zinc-400">系统显示名称</label>
                    <input
                      value={draft.node_description}
                      onChange={(e) => setField('node_description', e.target.value)}
                      className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-white/[0.06] bg-zinc-950/60 p-3">
                  <div className="text-[11px] text-zinc-400">本地配置文件路径</div>
                  <div className="mt-1 break-all font-mono text-xs text-zinc-300">{configPath}</div>
                </div>
              </div>
            </SectionCard>
          )}
        </div>
      </div>

      {/* Floating Sticky Save Bar (Always reachable without scrolling up!) */}
      <AnimatePresence>
        {isDirty && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={SPRING_SNAPPY}
            className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/15 bg-[#141419]/95 px-4 py-2.5 shadow-2xl shadow-black/80 backdrop-blur-xl"
          >
            <span className="flex items-center gap-2 text-xs text-zinc-200 whitespace-nowrap">
              <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
              有未保存的更改
            </span>
            <div className="h-4 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => setDraft(config)}
              className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              放弃
            </button>
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? '保存中...' : '保存设置'}
            </motion.button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
