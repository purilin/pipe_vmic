import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Save, Plus, X, KeyRound, Sparkles, Check } from 'lucide-react';
import { toast } from 'sonner';
import { ASR_MODELS, STAGE_VISUALS, TTS_MODELS, type AppConfig, type StageVisualId } from '../types';
import { cn, SectionCard, SegmentedControl, SliderRow, SpringSwitch } from './ui';

interface SettingsViewProps {
  config: AppConfig;
  configPath: string;
  onSaveConfig: (next: AppConfig) => Promise<void>;
}

export function SettingsView({ config, configPath, onSaveConfig }: SettingsViewProps) {
  const [draft, setDraft] = useState<AppConfig>(config);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newKeyterm, setNewKeyterm] = useState('');
  const [newPhrase, setNewPhrase] = useState('');

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const setField = <K extends keyof AppConfig>(key: K, val: AppConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig(draft);
    } finally {
      setSaving(false);
    }
  };

  const addKeyterm = () => {
    const t = newKeyterm.trim();
    if (!t || draft.asr_keyterms.includes(t)) return;
    setField('asr_keyterms', [...draft.asr_keyterms, t]);
    setNewKeyterm('');
  };

  const addPhrase = () => {
    const p = newPhrase.trim();
    if (!p) return;
    setField('quick_phrases', [...draft.quick_phrases, p]);
    setNewPhrase('');
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Sticky Save Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#111114]/95 px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-medium text-zinc-200">配置文件实时热更新</div>
          <div className="truncate font-mono text-[11px] text-zinc-500">{configPath}</div>
        </div>
        <motion.button
          whileTap={{ scale: 0.96 }}
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? '保存中...' : '保存全部配置'}
        </motion.button>
      </div>


      {/* Center Stage Visual Mode Picker */}
      <SectionCard
        title="对话页主舞台动效"
        subtitle="自定义对话界面中央区域的 60fps 实时音频可视化动效，点击即可切换"
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* API Credentials */}
        <SectionCard title="Fish Audio API 凭证" subtitle="支持环境变量 FISH_API_KEY 或直接保存在本地">
          <div className="space-y-3.5">
            <div className="space-y-1.5">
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

        {/* TTS Parameters */}
        <SectionCard title="TTS 语音合成引擎" subtitle="完整适配 Fish Audio S3 Pro / Drama 3 / S2.1 Pro">
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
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

            <div className="grid grid-cols-2 gap-4">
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
                label="Temperature"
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

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2">
                <span className="text-xs text-zinc-300">文本规范化</span>
                <SpringSwitch checked={draft.normalize} onChange={(v) => setField('normalize', v)} />
              </div>
              <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-zinc-950/60 px-3 py-2">
                <span className="text-xs text-zinc-300">上下文连贯</span>
                <SpringSwitch
                  checked={draft.condition_on_previous_chunks}
                  onChange={(v) => setField('condition_on_previous_chunks', v)}
                />
              </div>
            </div>
          </div>
        </SectionCard>

        {/* ASR / STT Parameters */}
        <SectionCard title="ASR 语音转写 & VAD" subtitle="支持 Fish Audio Transcribe 2 Pro 热词与自动播报">
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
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

            <div className="flex items-center justify-between">
              <span className="text-xs text-zinc-300">识别后自动通过虚拟麦说出</span>
              <SpringSwitch checked={draft.stt_auto_send} onChange={(v) => setField('stt_auto_send', v)} />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-zinc-300">标注环境音/笑声事件 (tag_audio_events)</span>
              <SpringSwitch
                checked={draft.asr_tag_audio_events}
                onChange={(v) => setField('asr_tag_audio_events', v)}
              />
            </div>

            <SliderRow
              label="VAD 触发阈值"
              value={draft.vad_threshold}
              min={0.005}
              max={0.15}
              step={0.005}
              format={(v) => v.toFixed(3)}
              onChange={(v) => setField('vad_threshold', v)}
            />

            {/* Keyterms */}
            <div className="space-y-2">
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
                  placeholder="添加热词（如角色名、术语）"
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

        {/* PipeWire & Quick Phrases */}
        <SectionCard title="PipeWire 节点与快捷短语" subtitle="节点名称修改将在下次重启服务后生效">
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">节点名 (node_name)</label>
                <input
                  value={draft.node_name}
                  onChange={(e) => setField('node_name', e.target.value)}
                  className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-200 outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">显示名称</label>
                <input
                  value={draft.node_description}
                  onChange={(e) => setField('node_description', e.target.value)}
                  className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-2 text-xs text-zinc-200 outline-none"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-white/[0.06] pt-3">
              <label className="text-xs text-zinc-400">快捷短语列表</label>
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {draft.quick_phrases.map((p, idx) => (
                  <div
                    key={`${p}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-300"
                  >
                    <span className="truncate">{p}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setField(
                          'quick_phrases',
                          draft.quick_phrases.filter((_, i) => i !== idx)
                        )
                      }
                      className="text-zinc-500 hover:text-red-300"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={newPhrase}
                  onChange={(e) => setNewPhrase(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addPhrase())}
                  placeholder="新增一条快捷短语..."
                  className="flex-1 rounded-xl border border-white/[0.08] bg-zinc-950 px-3 py-1.5 text-xs text-zinc-200 outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    addPhrase();
                    toast.message('已添加到草稿，别忘了点右上角保存');
                  }}
                  className="rounded-xl border border-white/[0.08] px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
