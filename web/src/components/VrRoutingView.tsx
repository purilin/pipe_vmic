import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Headphones,
  Link2,
  Mic,
  RefreshCw,
  CheckCircle2,
  Radio,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../api';
import type { TelemetryState, WiVRnStatus } from '../types';
import { cn, SectionCard, SpringSwitch, SPRING_SNAPPY } from './ui';

interface VrRoutingViewProps {
  telemetry: TelemetryState;
}

export function VrRoutingView({ telemetry }: VrRoutingViewProps) {
  const [status, setStatus] = useState<WiVRnStatus | null>(null);
  const [wivrnActive, setWivrnActive] = useState(telemetry.wivrn);
  const [loading, setLoading] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await api.getWivrnStatus();
      setWivrnActive(res.active);
      setStatus(res.status);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleToggleWivrn = async (next: boolean) => {
    try {
      const res = await api.toggleWivrn(next);
      setWivrnActive(res.active);
      setLogs(res.logs);
      toast.success(next ? 'WiVRn / VRChat 路由模式已开启' : 'WiVRn 路由模式已关闭');
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDefaultMic = async () => {
    try {
      const res = await api.setDefaultMic();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleLinkCapture = async (captureName: string) => {
    try {
      const res = await api.linkCapture(captureName);
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Status & One-Click Controls */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SectionCard
          title="PipeWire 虚拟麦克风"
          subtitle="原生 libpipewire-0.3 显式端口直连"
          action={
            <span
              className={cn(
                'rounded-full px-2 py-0.5 font-mono text-[10px]',
                telemetry.node_id > 0
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-zinc-800 text-zinc-400'
              )}
            >
              #{telemetry.node_id || '—'} · {telemetry.state}
            </span>
          }
        >
          <div className="space-y-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
              <motion.div
                className="h-full rounded-full bg-emerald-400"
                animate={{ width: `${Math.min(100, Math.round(telemetry.out * 130))}%` }}
                transition={{ duration: 0.08 }}
              />
            </div>
            <div className="flex items-center gap-2">
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={handleDefaultMic}
                className="flex-1 rounded-xl bg-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                设为系统默认麦
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={() => api.testMic().then(() => toast.success('已向虚拟麦发送 440Hz 测试音'))}
                className="inline-flex items-center gap-1 rounded-xl border border-white/[0.09] bg-white/[0.03] px-3 py-2 text-xs text-zinc-200 hover:bg-white/[0.08]"
              >
                <Volume2 className="h-3.5 w-3.5" />
                测试音
              </motion.button>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="WiVRn / VRChat 模式"
          subtitle="自动接管头显麦克风并直连 VRChat"
          action={<SpringSwitch checked={wivrnActive} onChange={handleToggleWivrn} />}
        >
          <div className="space-y-2 text-xs text-zinc-400">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Mic className="h-3.5 w-3.5 text-zinc-500" />
                WiVRn 麦克风
              </span>
              <span className="max-w-[140px] truncate font-mono text-[11px] text-zinc-200">
                {status?.wivrn_source?.name || '未检测到'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <Headphones className="h-3.5 w-3.5 text-zinc-500" />
                WiVRn 头显耳机
              </span>
              <span className="max-w-[140px] truncate font-mono text-[11px] text-zinc-200">
                {status?.wivrn_sink?.name || '未检测到'}
              </span>
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="物理麦输入电平"
          subtitle="用于 PTT 按键说话与 VAD 自动识别"
          action={
            <button
              type="button"
              onClick={refresh}
              className="rounded-lg border border-white/[0.08] p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            </button>
          }
        >
          <div className="space-y-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
              <motion.div
                className="h-full rounded-full bg-amber-400"
                animate={{ width: `${Math.min(100, Math.round(telemetry.in * 140))}%` }}
                transition={{ duration: 0.08 }}
              />
            </div>
            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-500">
              <span>默认输入源 ID</span>
              <span className="text-zinc-300">#{status?.default_source_id ?? '—'}</span>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Active Capture Streams */}
      <SectionCard
        title="正在录音的应用流 (PipeWire Capture Streams)"
        subtitle="点击「直连虚拟麦」即可通过 pw-link 将本虚拟麦克风强制桥接到指定应用（如 VRChat / Discord / OBS）"
        action={
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
            刷新拓扑
          </button>
        }
      >
        {!status || status.capture_streams.length === 0 ? (
          <div className="py-8 text-center text-xs text-zinc-500">
            当前没有正在录音的 PipeWire 应用流。打开 Discord / VRChat / 录音软件后点击刷新即可看到。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {status.capture_streams.map((node) => (
              <motion.div
                key={node.id}
                layout
                transition={SPRING_SNAPPY}
                className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-zinc-950/70 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span className="truncate text-xs font-medium text-zinc-100">
                      {node.description || node.name}
                    </span>
                    {node.is_vr_app && (
                      <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                        VR
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
                    #{node.id} · {node.name}
                  </div>
                </div>
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  type="button"
                  onClick={() => handleLinkCapture(node.name)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.12]"
                >
                  <Link2 className="h-3 w-3" />
                  直连虚拟麦
                </motion.button>
              </motion.div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Action Logs */}
      {logs.length > 0 && (
        <SectionCard title="最近路由操作日志">
          <ul className="space-y-1.5 font-mono text-xs text-zinc-300">
            {logs.map((line, idx) => (
              <li key={idx} className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}
