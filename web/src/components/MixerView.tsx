import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Mic,
  Speaker,
  AppWindow,
  RefreshCw,
  Unplug,
  Cable,
  Search,
  ArrowRight,
  Radio,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { MixerInputDevice, MixerStatus } from '../types';
import { cn, SPRING_SNAPPY, SpringSwitch } from './ui';

type FilterTab = 'all' | 'mic' | 'monitor' | 'app';

const CATEGORY_META: Record<
  'mic' | 'monitor' | 'app',
  {
    title: string;
    subtitle: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  mic: {
    title: '麦克风输入',
    subtitle: '把真实麦克风、USB 麦或 WiVRn 麦混入虚拟麦，边 TTS 边随时开麦',
    badge: '麦克风',
    icon: Mic,
  },
  monitor: {
    title: '输出设备监听',
    subtitle: '把耳机、音箱或虚拟声卡的监听流桥接进虚拟麦，直接把系统声音播给对面',
    badge: '输出监听',
    icon: Speaker,
  },
  app: {
    title: '正在发声的应用',
    subtitle: '精准只把单个播放器、浏览器或游戏音频混入虚拟麦，不漏其它提示音',
    badge: '应用音频',
    icon: AppWindow,
  },
};

export function MixerView() {
  const [status, setStatus] = useState<MixerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [disconnectingAll, setDisconnectingAll] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');

  const refresh = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const st = await api.getMixerStatus();
      setStatus(st);
    } catch (e) {
      if (!silent) toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => refresh(true), 4000);
    return () => clearInterval(timer);
  }, []);

  const toggleDevice = async (dev: MixerInputDevice, nextLinked: boolean) => {
    setBusyId(dev.id);
    try {
      const res = await api.setMixerLink(dev.id, dev.category, nextLinked);
      setStatus(res.status);
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisconnectAll = async () => {
    setDisconnectingAll(true);
    try {
      const res = await api.disconnectAllMixer();
      setStatus(res.status);
      toast.message(res.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setDisconnectingAll(false);
    }
  };

  const devices = status?.devices ?? [];
  const linkedCount = useMemo(() => devices.filter((d) => d.linked).length, [devices]);

  const counts = useMemo(
    () => ({
      all: devices.length,
      mic: devices.filter((d) => d.category === 'mic').length,
      monitor: devices.filter((d) => d.category === 'monitor').length,
      app: devices.filter((d) => d.category === 'app').length,
    }),
    [devices]
  );

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (filter !== 'all' && d.category !== filter) return false;
      if (!q) return true;
      return (
        d.description.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        d.media_class.toLowerCase().includes(q)
      );
    });
  }, [devices, filter, search]);

  const grouped = useMemo(() => {
    const order: ('mic' | 'monitor' | 'app')[] = ['mic', 'monitor', 'app'];
    return order
      .map((cat) => ({
        category: cat,
        meta: CATEGORY_META[cat],
        items: filteredDevices.filter((d) => d.category === cat),
      }))
      .filter((g) => (filter === 'all' ? g.items.length > 0 : g.category === filter));
  }, [filteredDevices, filter]);

  return (
    <div className="mx-auto max-w-[1160px] space-y-5 px-4 py-6">
      {/* Studio Patchbay Header */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#111114]/90 p-5 sm:flex-row sm:items-center">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-emerald-400/25 bg-emerald-400/10 text-emerald-300">
              <Cable className="h-4 w-4" />
            </span>
            <h1 className="text-base font-semibold tracking-tight text-zinc-100">音频混音路由</h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-zinc-950 px-2.5 py-0.5 font-mono text-[11px] text-zinc-400">
              <Radio className="h-3 w-3 text-emerald-400" />
              目标：{status?.vmic_name || 'fish_vmic'}
              {status?.vmic_node_id ? ` #${status.vmic_node_id}` : ''}
            </span>
            {linkedCount > 0 && (
              <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                已混入 {linkedCount} 路
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            将其他麦克风、系统输出设备（监听）或单个应用实时接入虚拟麦克风，与 TTS 语音在 PipeWire 内部零延迟混合。
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.95 }}
            type="button"
            disabled={disconnectingAll || linkedCount === 0}
            onClick={handleDisconnectAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/25 bg-red-500/[0.08] px-3 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Unplug className="h-3.5 w-3.5" />
            全部断开
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.95 }}
            type="button"
            onClick={() => refresh(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.08]"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            刷新设备
          </motion.button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.07] bg-zinc-950/80 p-1">
          {(
            [
              { key: 'all', label: `全部 (${counts.all})` },
              { key: 'mic', label: `麦克风 (${counts.mic})` },
              { key: 'monitor', label: `输出监听 (${counts.monitor})` },
              { key: 'app', label: `应用 (${counts.app})` },
            ] as { key: FilterTab; label: string }[]
          ).map((item) => {
            const active = filter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                className={cn(
                  'relative z-10 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  active ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="mixer-filter-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 -z-10 rounded-lg bg-zinc-100"
                  />
                )}
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索设备或应用名称..."
            className="w-full rounded-xl border border-white/[0.08] bg-zinc-950/80 py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-white/25"
          />
        </div>
      </div>

      {/* Device Groups */}
      {loading && devices.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#111114]/70 py-14 text-center text-xs text-zinc-500">
          正在扫描 PipeWire 音频节点...
        </div>
      ) : grouped.length === 0 || grouped.every((g) => g.items.length === 0) ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#111114]/70 py-14 text-center text-xs text-zinc-500">
          没有找到匹配的音频设备或应用流（提示：应用需正在播放音频才会出现在 PipeWire 图中）
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map(({ category, meta, items }) => {
            const Icon = meta.icon;
            return (
              <section
                key={category}
                className="rounded-2xl border border-white/[0.07] bg-[#111114]/80 p-4"
              >
                <div className="mb-3 flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-zinc-400" />
                    <h2 className="text-sm font-medium text-zinc-100">{meta.title}</h2>
                    <span className="font-mono text-[11px] text-zinc-500">{items.length}</span>
                  </div>
                  <span className="hidden text-[11px] text-zinc-500 md:inline">{meta.subtitle}</span>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {items.map((dev) => {
                    const isBusy = busyId === dev.id;
                    return (
                      <div
                        key={dev.id}
                        className={cn(
                          'flex items-center justify-between gap-3 rounded-xl border p-3.5 transition-all',
                          dev.linked
                            ? 'border-emerald-400/35 bg-emerald-400/[0.06]'
                            : 'border-white/[0.06] bg-zinc-950/60 hover:border-white/[0.12]'
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                'h-1.5 w-1.5 shrink-0 rounded-full',
                                dev.linked ? 'bg-emerald-400' : 'bg-zinc-600'
                              )}
                            />
                            <span className="truncate text-xs font-medium text-zinc-100">
                              {dev.description}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                            <span className="truncate max-w-[220px]" title={dev.name}>
                              {dev.name}
                            </span>
                            <span>·</span>
                            <span>#{dev.id}</span>
                            {dev.linked && (
                              <>
                                <ArrowRight className="h-2.5 w-2.5 text-emerald-400" />
                                <span className="text-emerald-300">
                                  {dev.linked_ports}ch 已接入
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {isBusy ? (
                            <RefreshCw className="h-4 w-4 animate-spin text-zinc-400" />
                          ) : (
                            <SpringSwitch
                              checked={dev.linked}
                              onChange={(v) => toggleDevice(dev, v)}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
