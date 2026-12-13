import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  MessageSquare,
  Library,
  Waypoints,
  Settings,
  Volume2,
  VolumeX,
  Wallet,
  Radio,
  Cable,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { api } from './api';
import { audioLevels } from './audioLevels';
import type { AppConfig, FavoriteClip, SpeechRecord, TelemetryState } from './types';
import { cn, SPRING_SNAPPY } from './components/ui';
import { SpeakView } from './components/SpeakView';
import { VoicesView } from './components/VoicesView';
import { MixerView } from './components/MixerView';
import { VrRoutingView } from './components/VrRoutingView';
import { SettingsView } from './components/SettingsView';
import { OverlayView } from './components/OverlayView';

type TabKey = 'speak' | 'voices' | 'mixer' | 'vr' | 'settings';

const NAV_ITEMS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'speak', label: '对话', icon: MessageSquare },
  { key: 'voices', label: '音色库', icon: Library },
  { key: 'mixer', label: '混音', icon: Cable },
  { key: 'vr', label: 'VR 路由', icon: Waypoints },
  { key: 'settings', label: '设置', icon: Settings },
];

export default function App() {
  const isOverlayMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('mode') === 'overlay';
  const [tab, setTab] = useState<TabKey>('speak');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configPath, setConfigPath] = useState('');
  const [version, setVersion] = useState('1.0.0');
  const [history, setHistory] = useState<SpeechRecord[]>([]);
  const [favorites, setFavorites] = useState<FavoriteClip[]>([]);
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
      const [cfgEnv, hist, favs] = await Promise.all([
        api.getConfig(),
        api.getHistory(),
        api.getFavorites().catch(() => ({ items: [] as FavoriteClip[] })),
      ]);
      setConfig(cfgEnv.config);
      setConfigPath(cfgEnv.config_path);
      setVersion(cfgEnv.version);
      setHistory(hist.items);
      setFavorites(favs.items);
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
    const theme = config?.theme || 'obsidian';
    document.documentElement.setAttribute('data-theme', theme);
  }, [config?.theme]);

  useEffect(() => {
    if (isOverlayMode) {
      document.documentElement.classList.add('overlay-mode');
      return () => document.documentElement.classList.remove('overlay-mode');
    }
  }, [isOverlayMode]);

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
            audioLevels.set(msg.out ?? 0, msg.in ?? 0);
            const nextNodeId = msg.node_id ?? 0;
            const nextState = msg.state ?? 'ready';
            const nextMuted = Boolean(msg.muted);
            const nextPtt = Boolean(msg.ptt);
            const nextVad = Boolean(msg.vad);
            const nextWivrn = Boolean(msg.wivrn);
            setTelemetry((prev) => {
              if (
                prev.connected &&
                prev.node_id === nextNodeId &&
                prev.state === nextState &&
                prev.muted === nextMuted &&
                prev.ptt === nextPtt &&
                prev.vad === nextVad &&
                prev.wivrn === nextWivrn
              ) {
                return prev;
              }
              return {
                connected: true,
                out: 0,
                in: 0,
                node_id: nextNodeId,
                state: nextState,
                muted: nextMuted,
                ptt: nextPtt,
                vad: nextVad,
                wivrn: nextWivrn,
              };
            });
          } else if (msg.type === 'status') {
            setStatusText(msg.text || '');
          } else if (msg.type === 'preview') {
            setPreviewingId(msg.model_id ?? null);
          } else if (msg.type === 'history' && msg.record) {
            setHistory((prev) => [...prev.slice(-99), msg.record]);
            const recText = String(msg.record.text || '');
            const matches = recText.match(/\[[a-zA-Z0-9_\- ]+\]/g);
            if (matches && matches.length > 0) {
              setConfig((prev) => {
                if (!prev) return prev;
                const nextUsage = { ...(prev.emotion_usage || {}) };
                for (const m of matches) {
                  const key = m.toLowerCase();
                  nextUsage[key] = (nextUsage[key] || 0) + 1;
                }
                return { ...prev, emotion_usage: nextUsage };
              });
            }
          } else if (msg.type === 'toast' && msg.message) {
            if (msg.kind === 'error') toast.error(msg.message);
            else toast.message(msg.message);
          } else if (msg.type === 'config_updated') {
            api.getConfig().then((env) => setConfig(env.config)).catch(() => {});
          } else if (msg.type === 'favorites_updated') {
            api.getFavorites().then((res) => setFavorites(res.items)).catch(() => {});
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

  const saveTimerRef = useRef<number | null>(null);
  const handleSaveConfig = async (next: AppConfig, silent = false) => {
    setConfig(next);
    if (silent) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        api.saveConfig(next).catch((e) => {
          toast.error(e instanceof Error ? e.message : String(e));
        });
      }, 120);
      return;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      await api.saveConfig(next);
      toast.success('配置已保存并即时生效');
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

  if (isOverlayMode) {
    return (
      <div className="h-screen w-screen bg-transparent">
        <Toaster theme="dark" position="top-center" richColors />
        {config && (
          <OverlayView
            config={config}
            telemetry={telemetry}
            history={history}
            favorites={favorites}
            onSaveConfig={handleSaveConfig}
            onRefresh={loadInitial}
            onToggleMute={toggleMute}
          />
        )}
      </div>
    );
  }

  return (
    <div className="studio-grid-bg flex min-h-screen flex-col text-zinc-100">
      <Toaster
        position="bottom-right"
        theme="dark"
        toastOptions={{
          className: '!bg-[#141418] !border !border-white/10 !text-zinc-100 !text-xs !rounded-xl',
        }}
      />

      {/* Minimalist Top Bar */}
      <header style={{ backgroundColor: "var(--app-header)" }} className="sticky top-0 z-40 h-14 shrink-0 border-b border-white/[0.06] backdrop-blur-xl transition-colors">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-3 px-4">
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

      {/* Main Content — direct mount transition without AnimatePresence mode="wait" to prevent blank-screen lockups */}
      {!config ? (
        <div className="flex flex-1 items-center justify-center text-xs text-zinc-500">
          正在加载 pipe-vmic 配置...
        </div>
      ) : tab === 'speak' ? (
        <motion.main
          key="speak"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col overflow-hidden"
        >
          <SpeakView
            config={config}
            telemetry={telemetry}
            history={history}
            favorites={favorites}
            onFavoritesChange={setFavorites}
            statusText={statusText}
            onSaveConfig={handleSaveConfig}
          />
        </motion.main>
      ) : (
        <motion.main
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6"
        >
          {tab === 'voices' && (
            <VoicesView
              config={config}
              previewingId={previewingId}
              onSaveConfig={handleSaveConfig}
            />
          )}
          {tab === 'mixer' && <MixerView />}
          {tab === 'vr' && <VrRoutingView telemetry={telemetry} />}
          {tab === 'settings' && (
            <SettingsView
              config={config}
              configPath={configPath}
              onSaveConfig={handleSaveConfig}
            />
          )}
        </motion.main>
      )}
    </div>
  );
}
