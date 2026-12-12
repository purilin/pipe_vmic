import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MessageSquare,
  Library,
  Waypoints,
  Settings,
  Volume2,
  VolumeX,
  Wallet,
  Radio,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { api } from './api';
import type { AppConfig, SpeechRecord, TelemetryState } from './types';
import { cn, SPRING_SNAPPY } from './components/ui';
import { SpeakView } from './components/SpeakView';
import { VoicesView } from './components/VoicesView';
import { VrRoutingView } from './components/VrRoutingView';
import { SettingsView } from './components/SettingsView';

type TabKey = 'speak' | 'voices' | 'vr' | 'settings';

const NAV_ITEMS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'speak', label: '对话', icon: MessageSquare },
  { key: 'voices', label: '音色库', icon: Library },
  { key: 'vr', label: 'VR 路由', icon: Waypoints },
  { key: 'settings', label: '设置', icon: Settings },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('speak');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configPath, setConfigPath] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [history, setHistory] = useState<SpeechRecord[]>([]);
  const [statusText, setStatusText] = useState('');
  const [credit, setCredit] = useState<number | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<TelemetryState>({
    connected: false,
    out: 0,
    in: 0,
    node_id: 0,
    state: 'connecting',
    muted: false,
    ptt: false,
    vad: false,
    wivrn: false,
  });

  const loadInitial = async () => {
    try {
      const [cfgEnv, hist] = await Promise.all([api.getConfig(), api.getHistory()]);
      setConfig(cfgEnv.config);
      setConfigPath(cfgEnv.config_path);
      setVersion(cfgEnv.version);
      setHistory(hist.items);
      if (cfgEnv.has_api_key) {
        api
          .getCredit()
          .then((c) => setCredit(c.credit))
          .catch(() => {});
      }
    } catch (e) {
      toast.error(`无法连接后端服务: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  useEffect(() => {
    loadInitial();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let alive = true;

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(wsUrl);
      ws.onopen = () => {
        setTelemetry((prev) => ({ ...prev, connected: true }));
      };
      ws.onclose = () => {
        setTelemetry((prev) => ({ ...prev, connected: false }));
        setPreviewingId(null);
        if (alive) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'meter') {
            setTelemetry({
              connected: true,
              out: msg.out ?? 0,
              in: msg.in ?? 0,
              node_id: msg.node_id ?? 0,
              state: msg.state ?? 'ready',
              muted: Boolean(msg.muted),
              ptt: Boolean(msg.ptt),
              vad: Boolean(msg.vad),
              wivrn: Boolean(msg.wivrn),
            });
          } else if (msg.type === 'status') {
            setStatusText(msg.text || '');
          } else if (msg.type === 'preview') {
            setPreviewingId(msg.model_id ?? null);
          } else if (msg.type === 'history' && msg.record) {
            setHistory((prev) => [...prev.slice(-99), msg.record]);
          } else if (msg.type === 'toast' && msg.message) {
            if (msg.kind === 'error') toast.error(msg.message);
            else toast.message(msg.message);
          } else if (msg.type === 'config_updated') {
            api.getConfig().then((env) => setConfig(env.config)).catch(() => {});
          }
        } catch {
          // ignore malformed frames
        }
      };
    };

    connect();
    return () => {
      alive = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  const handleSaveConfig = async (next: AppConfig, silent = false) => {
    setConfig(next);
    try {
      await api.saveConfig(next);
      if (!silent) toast.success('配置已保存并即时生效');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleMute = async () => {
    try {
      const res = await api.setMute(!telemetry.muted);
      toast.message(res.muted ? '虚拟麦克风已静音' : '虚拟麦克风已取消静音');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="studio-grid-bg min-h-screen text-zinc-100">
      <Toaster
        position="bottom-right"
        theme="dark"
        toastOptions={{
          className: '!bg-[#141418] !border !border-white/10 !text-zinc-100 !text-xs !rounded-xl',
        }}
      />

      {/* Minimalist Top Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#09090b]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          {/* Brand */}
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-zinc-900">
              <Radio className="h-3.5 w-3.5 text-zinc-100" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-zinc-100">
                pipe-vmic
                <span className="font-mono text-[10px] font-normal text-zinc-500">v{version}</span>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    telemetry.connected ? 'bg-emerald-400' : 'bg-zinc-600'
                  )}
                />
                {telemetry.connected ? `PW #${telemetry.node_id || 'mock'}` : '重连中...'}
              </div>
            </div>
          </div>

          {/* Framer Motion Spring Pill Navigation */}
          <nav className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-zinc-950/80 p-1">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={cn(
                    'relative z-10 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                    active ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-pill"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 -z-10 rounded-lg bg-zinc-100 shadow-sm"
                    />
                  )}
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Micro-Controls */}
          <div className="flex items-center gap-2">
            {credit !== null && (
              <button
                type="button"
                onClick={() =>
                  api
                    .getCredit()
                    .then((c) => {
                      setCredit(c.credit);
                      toast.message(`当前余额：$${c.credit.toFixed(2)}`);
                    })
                    .catch(() => {})
                }
                title="刷新 Fish Audio 余额"
                className="hidden items-center gap-1 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 font-mono text-[11px] text-zinc-300 hover:bg-white/[0.08] md:inline-flex"
              >
                <Wallet className="h-3 w-3 text-zinc-500" />${credit.toFixed(2)}
              </button>
            )}

            <motion.button
              whileTap={{ scale: 0.94 }}
              type="button"
              onClick={toggleMute}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                telemetry.muted
                  ? 'border-red-500/40 bg-red-500/15 text-red-300'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
              )}
            >
              {telemetry.muted ? (
                <>
                  <VolumeX className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">已静音</span>
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">播报中</span>
                </>
              )}
            </motion.button>
          </div>
        </div>
      </header>

      {/* Main Content with AnimatePresence page transition */}
      <main className="mx-auto max-w-5xl px-4 py-6">
        {!config ? (
          <div className="py-24 text-center text-xs text-zinc-500">正在加载 pipe-vmic 配置...</div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -6, filter: 'blur(3px)' }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              {tab === 'speak' && (
                <SpeakView
                  config={config}
                  telemetry={telemetry}
                  history={history}
                  statusText={statusText}
                  onSaveConfig={handleSaveConfig}
                />
              )}
              {tab === 'voices' && (
                <VoicesView
                  config={config}
                  previewingId={previewingId}
                  onSaveConfig={handleSaveConfig}
                />
              )}
              {tab === 'vr' && <VrRoutingView telemetry={telemetry} />}
              {tab === 'settings' && (
                <SettingsView
                  config={config}
                  configPath={configPath}
                  onSaveConfig={handleSaveConfig}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>
    </div>
  );
}
