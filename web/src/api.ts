import type {
  AppConfig,
  ConfigEnvelope,
  FavoriteClip,
  MixerStatus,
  SpeechRecord,
  VoiceModelInfo,
  WiVRnStatus,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getConfig: () => request<ConfigEnvelope>('/api/config'),
  saveConfig: (cfg: AppConfig) =>
    request<{ ok: boolean }>('/api/config', { method: 'POST', body: JSON.stringify(cfg) }),

  getHistory: () => request<{ items: SpeechRecord[] }>('/api/history'),
  replayHistory: (id: number, interrupt = true) =>
    request<{ ok: boolean }>('/api/history/replay', {
      method: 'POST',
      body: JSON.stringify({ id, interrupt }),
    }),

  getFavorites: () => request<{ items: FavoriteClip[] }>('/api/favorites'),
  addFavorite: (history_id: number) =>
    request<{ item: FavoriteClip }>('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({ history_id }),
    }),
  playFavorite: (id: string, interrupt = true) =>
    request<{ ok: boolean }>('/api/favorites/play', {
      method: 'POST',
      body: JSON.stringify({ id, interrupt }),
    }),
  deleteFavorite: (id: string) =>
    request<{ ok: boolean }>(`/api/favorites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  aiGenerate: (params: {
    instruction?: string;
    current_text?: string;
    style_id?: string;
    mode?: 'generate' | 'polish';
  }) =>
    request<{ text: string; style_name: string; model: string }>('/api/ai/generate', {
      method: 'POST',
      body: JSON.stringify(params),
    }),

  speak: (text: string, interrupt = false, source = 'keyboard') =>
    request<{ ok: boolean }>('/api/speak', {
      method: 'POST',
      body: JSON.stringify({ text, interrupt, source }),
    }),
  interrupt: () => request<{ ok: boolean }>('/api/interrupt', { method: 'POST' }),
  testMic: () => request<{ ok: boolean }>('/api/test-mic', { method: 'POST' }),
  setMute: (enabled: boolean) =>
    request<{ muted: boolean }>('/api/mute', { method: 'POST', body: JSON.stringify({ enabled }) }),

  pttStart: () => request<{ ok: boolean }>('/api/ptt/start', { method: 'POST' }),
  pttStop: () => request<{ text: string; duration_ms: number }>('/api/ptt/stop', { method: 'POST' }),
  setVad: (enabled: boolean) =>
    request<{ vad: boolean }>('/api/vad', { method: 'POST', body: JSON.stringify({ enabled }) }),

  getCredit: () => request<{ credit: number; has_free_credit?: boolean; raw?: unknown }>('/api/credit'),

  listModels: (params: {
    title?: string;
    tags?: string[];
    self_only?: boolean;
    language?: string;
    title_language?: string;
    visibility?: string;
    licensed?: boolean;
    author_id?: string;
    sort_by?: string;
    page?: number;
  }) => {
    const q = new URLSearchParams();
    if (params.title) q.set('title', params.title);
    if (params.tags && params.tags.length > 0) q.set('tag', params.tags.join(','));
    if (params.self_only) q.set('self_only', 'true');
    if (params.language) q.set('language', params.language);
    if (params.title_language) q.set('title_language', params.title_language);
    if (params.visibility) q.set('visibility', params.visibility);
    if (params.licensed) q.set('licensed', 'true');
    if (params.author_id) q.set('author_id', params.author_id);
    if (params.sort_by) q.set('sort_by', params.sort_by);
    if (params.page) q.set('page', String(params.page));
    return request<{ total: number; items: VoiceModelInfo[] }>(`/api/models?${q.toString()}`);
  },
  importModel: (target: string) =>
    request<VoiceModelInfo>('/api/models/import', {
      method: 'POST',
      body: JSON.stringify({ target }),
    }),
  previewModel: (model: VoiceModelInfo) =>
    request<{ ok: boolean }>('/api/models/preview', {
      method: 'POST',
      body: JSON.stringify(model),
    }),
  stopPreview: () => request<{ ok: boolean }>('/api/models/preview/stop', { method: 'POST' }),
  cloneModel: (form: FormData) =>
    request<VoiceModelInfo>('/api/models/clone', { method: 'POST', body: form }),
  deleteModel: (id: string) =>
    request<{ ok: boolean }>(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getWivrnStatus: () => request<{ active: boolean; status: WiVRnStatus }>('/api/wivrn/status'),
  toggleWivrn: (enabled: boolean) =>
    request<{ active: boolean; logs: string[] }>('/api/wivrn/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  setDefaultMic: () => request<{ ok: boolean; message: string }>('/api/wivrn/default-mic', { method: 'POST' }),
  linkCapture: (capture_name: string) =>
    request<{ ok: boolean; message: string }>('/api/wivrn/link', {
      method: 'POST',
      body: JSON.stringify({ capture_name }),
    }),

  getMixerStatus: () => request<MixerStatus>('/api/mixer/status'),
  setMixerLink: (node_id: number, category: string, connect: boolean) =>
    request<{ ok: boolean; message: string; status: MixerStatus }>('/api/mixer/link', {
      method: 'POST',
      body: JSON.stringify({ node_id, category, connect }),
    }),
  disconnectAllMixer: () =>
    request<{ ok: boolean; message: string; status: MixerStatus }>('/api/mixer/disconnect-all', {
      method: 'POST',
    }),
};
