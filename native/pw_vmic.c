#define _POSIX_C_SOURCE 200809L

#include "pw_vmic.h"

#include <math.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <pipewire/pipewire.h>
#include <spa/param/audio/format-utils.h>
#include <spa/param/audio/raw.h>
#include <spa/pod/builder.h>
#include <spa/utils/hook.h>

/* 30 seconds of stereo 48kHz audio (~2.88M int16 samples ~= 5.76 MB) */
#define VMIC_RING_CAPACITY (48000 * 2 * 30)
/* 20 seconds of mono 16kHz capture audio */
#define CAPTURE_RING_CAPACITY (16000 * 20)
#define MAX_LINK_PORTS 4
#define MAX_PENDING_PORTS 128

typedef struct {
    uint32_t port_id;
    char channel[16];
    int linked;
} tracked_port_t;

typedef struct {
    uint32_t node_id;
    uint32_t port_id;
    char channel[16];
} pending_port_t;

typedef struct {
    int16_t *data;
    size_t capacity;
    size_t read_pos;
    size_t write_pos;
    size_t count;
    pthread_mutex_t lock;
} ringbuf_t;

static int ringbuf_init(ringbuf_t *rb, size_t capacity) {
    rb->data = (int16_t *)calloc(capacity, sizeof(int16_t));
    if (!rb->data) {
        return -1;
    }
    rb->capacity = capacity;
    rb->read_pos = 0;
    rb->write_pos = 0;
    rb->count = 0;
    pthread_mutex_init(&rb->lock, NULL);
    return 0;
}

static void ringbuf_free(ringbuf_t *rb) {
    if (rb->data) {
        free(rb->data);
        rb->data = NULL;
    }
    pthread_mutex_destroy(&rb->lock);
}

static void ringbuf_clear(ringbuf_t *rb) {
    pthread_mutex_lock(&rb->lock);
    rb->read_pos = 0;
    rb->write_pos = 0;
    rb->count = 0;
    pthread_mutex_unlock(&rb->lock);
}

static size_t ringbuf_count(ringbuf_t *rb) {
    pthread_mutex_lock(&rb->lock);
    size_t c = rb->count;
    pthread_mutex_unlock(&rb->lock);
    return c;
}

static size_t ringbuf_write(ringbuf_t *rb, const int16_t *src, size_t n) {
    if (!src || n == 0) {
        return 0;
    }
    pthread_mutex_lock(&rb->lock);
    size_t free_space = rb->capacity - rb->count;
    size_t to_write = n < free_space ? n : free_space;
    size_t first = rb->capacity - rb->write_pos;
    if (first > to_write) {
        first = to_write;
    }
    memcpy(rb->data + rb->write_pos, src, first * sizeof(int16_t));
    if (to_write > first) {
        memcpy(rb->data, src + first, (to_write - first) * sizeof(int16_t));
    }
    rb->write_pos = (rb->write_pos + to_write) % rb->capacity;
    rb->count += to_write;
    pthread_mutex_unlock(&rb->lock);
    return to_write;
}

static void ringbuf_write_overwrite(ringbuf_t *rb, const int16_t *src, size_t n) {
    if (!src || n == 0) {
        return;
    }
    pthread_mutex_lock(&rb->lock);
    if (n >= rb->capacity) {
        src += (n - rb->capacity);
        n = rb->capacity;
        memcpy(rb->data, src, n * sizeof(int16_t));
        rb->read_pos = 0;
        rb->write_pos = 0;
        rb->count = rb->capacity;
        pthread_mutex_unlock(&rb->lock);
        return;
    }
    size_t free_space = rb->capacity - rb->count;
    if (n > free_space) {
        size_t drop = n - free_space;
        rb->read_pos = (rb->read_pos + drop) % rb->capacity;
        rb->count -= drop;
    }
    size_t first = rb->capacity - rb->write_pos;
    if (first > n) {
        first = n;
    }
    memcpy(rb->data + rb->write_pos, src, first * sizeof(int16_t));
    if (n > first) {
        memcpy(rb->data, src + first, (n - first) * sizeof(int16_t));
    }
    rb->write_pos = (rb->write_pos + n) % rb->capacity;
    rb->count += n;
    pthread_mutex_unlock(&rb->lock);
}

static size_t ringbuf_read(ringbuf_t *rb, int16_t *dst, size_t n) {
    if (!dst || n == 0) {
        return 0;
    }
    pthread_mutex_lock(&rb->lock);
    size_t to_read = n < rb->count ? n : rb->count;
    size_t first = rb->capacity - rb->read_pos;
    if (first > to_read) {
        first = to_read;
    }
    memcpy(dst, rb->data + rb->read_pos, first * sizeof(int16_t));
    if (to_read > first) {
        memcpy(dst + first, rb->data, (to_read - first) * sizeof(int16_t));
    }
    rb->read_pos = (rb->read_pos + to_read) % rb->capacity;
    rb->count -= to_read;
    pthread_mutex_unlock(&rb->lock);
    return to_read;
}

static inline int16_t clamp_s16(float v) {
    if (v > 32767.0f) return 32767;
    if (v < -32768.0f) return -32768;
    return (int16_t)v;
}

struct pw_vmic_ctx {
    struct pw_thread_loop *loop;
    struct pw_context *context;
    struct pw_core *core;
    struct spa_hook core_listener;
    int core_listener_added;
    int sync_seq;
    int sync_done;

    /* Registry for discovering virtual mic node/input ports & feeder output ports */
    struct pw_registry *registry;
    struct spa_hook registry_listener;
    pending_port_t pending_in_ports[MAX_PENDING_PORTS];
    size_t num_pending_in_ports;

    /* Derived node name prefix (prevents multi-instance name collisions) */
    char node_name[128];

    /* Server-side PipeWire virtual mic adapter node (support.null-audio-sink + Audio/Source/Virtual) */
    struct pw_proxy *vmic_node_proxy;
    struct spa_hook vmic_node_listener;

    /* Explicit PipeWire links from feeder output ports -> virtual mic input ports */
    tracked_port_t vmic_in_ports[MAX_LINK_PORTS];
    size_t num_vmic_in_ports;
    tracked_port_t feeder_out_ports[MAX_LINK_PORTS];
    size_t num_feeder_out_ports;
    struct pw_proxy *feeder_links[MAX_LINK_PORTS];
    size_t num_feeder_links;

    /* Feeder Playback stream (autoconnect OFF; linked explicitly via link-factory) */
    struct pw_stream *vmic_stream;
    struct spa_hook vmic_stream_listener;
    ringbuf_t vmic_rb;
    uint32_t sample_rate;
    uint32_t channels;

    /* Local monitor / preview playback stream */
    struct pw_stream *monitor_stream;
    struct spa_hook monitor_stream_listener;
    ringbuf_t monitor_rb;
    _Atomic int monitor_enabled;
    _Atomic float monitor_gain;

    /* Controls & telemetry */
    _Atomic float gain;
    _Atomic int muted;
    _Atomic float output_level;
    _Atomic uint32_t vmic_node_id;
    _Atomic uint32_t feeder_node_id;
    _Atomic int vmic_state;

    /* Optional STT microphone capture stream */
    struct pw_stream *capture_stream;
    struct spa_hook capture_stream_listener;
    ringbuf_t capture_rb;
    uint32_t capture_rate;
    _Atomic int capture_running;
    _Atomic float capture_level;
};

static atomic_int g_pw_refcount = 0;

static void ensure_pw_init(void) {
    if (atomic_fetch_add(&g_pw_refcount, 1) == 0) {
        pw_init(NULL, NULL);
    }
}

static void maybe_pw_deinit(void) {
    if (atomic_fetch_sub(&g_pw_refcount, 1) == 1) {
        pw_deinit();
    }
}

/* -------- Explicit C-layer Port Matching & Link Creation (Bypasses WirePlumber) -------- */

static void try_create_feeder_links_locked(pw_vmic_ctx_t *ctx) {
    uint32_t vmic_nid = atomic_load(&ctx->vmic_node_id);
    uint32_t feeder_nid = atomic_load(&ctx->feeder_node_id);
    if (!ctx->core || vmic_nid == 0 || feeder_nid == 0) {
        return;
    }

    for (size_t i = 0; i < ctx->num_feeder_out_ports; i++) {
        if (ctx->feeder_out_ports[i].linked) {
            continue;
        }
        int match_idx = -1;
        /* First pass: exact channel match (FL<->FL, FR<->FR, MONO<->MONO) */
        for (size_t j = 0; j < ctx->num_vmic_in_ports; j++) {
            if (ctx->vmic_in_ports[j].linked) {
                continue;
            }
            if (ctx->feeder_out_ports[i].channel[0] != '\0' &&
                ctx->vmic_in_ports[j].channel[0] != '\0' &&
                strcmp(ctx->feeder_out_ports[i].channel, ctx->vmic_in_ports[j].channel) == 0) {
                match_idx = (int)j;
                break;
            }
        }
        /* Fallback: match by first unlinked input port if channel labels differ or were omitted */
        if (match_idx < 0) {
            for (size_t j = 0; j < ctx->num_vmic_in_ports; j++) {
                if (!ctx->vmic_in_ports[j].linked) {
                    match_idx = (int)j;
                    break;
                }
            }
        }
        if (match_idx < 0 || ctx->num_feeder_links >= MAX_LINK_PORTS) {
            continue;
        }

        char out_node_str[32], out_port_str[32], in_node_str[32], in_port_str[32];
        snprintf(out_node_str, sizeof(out_node_str), "%u", feeder_nid);
        snprintf(out_port_str, sizeof(out_port_str), "%u", ctx->feeder_out_ports[i].port_id);
        snprintf(in_node_str, sizeof(in_node_str), "%u", vmic_nid);
        snprintf(in_port_str, sizeof(in_port_str), "%u", ctx->vmic_in_ports[match_idx].port_id);

        struct pw_properties *lprops = pw_properties_new(
            PW_KEY_LINK_OUTPUT_NODE, out_node_str,
            PW_KEY_LINK_OUTPUT_PORT, out_port_str,
            PW_KEY_LINK_INPUT_NODE, in_node_str,
            PW_KEY_LINK_INPUT_PORT, in_port_str,
            "object.linger", "false",
            NULL
        );

        struct pw_proxy *link = (struct pw_proxy *)pw_core_create_object(
            ctx->core,
            "link-factory",
            PW_TYPE_INTERFACE_Link,
            PW_VERSION_LINK,
            &lprops->dict,
            0
        );
        pw_properties_free(lprops);

        if (link) {
            ctx->feeder_links[ctx->num_feeder_links++] = link;
            ctx->feeder_out_ports[i].linked = 1;
            ctx->vmic_in_ports[match_idx].linked = 1;
        }
    }
}

static void record_port_channel(tracked_port_t *dst, const struct spa_dict *props) {
    const char *ch = spa_dict_lookup(props, PW_KEY_AUDIO_CHANNEL);
    if (!ch || ch[0] == '\0') {
        const char *pname = spa_dict_lookup(props, PW_KEY_PORT_NAME);
        if (pname) {
            const char *us = strrchr(pname, '_');
            ch = (us && us[1] != '\0') ? (us + 1) : pname;
        }
    }
    if (ch) {
        snprintf(dst->channel, sizeof(dst->channel), "%s", ch);
    } else {
        dst->channel[0] = '\0';
    }
}

static void on_core_done(void *userdata, uint32_t id, int seq) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    if (id == PW_ID_CORE && seq == ctx->sync_seq) {
        ctx->sync_done = 1;
        pw_thread_loop_signal(ctx->loop, false);
    }
}

static const struct pw_core_events core_events = {
    PW_VERSION_CORE_EVENTS,
    .done = on_core_done,
};

static void on_registry_global(
    void *userdata,
    uint32_t id,
    uint32_t permissions,
    const char *type,
    uint32_t version,
    const struct spa_dict *props
) {
    (void)permissions;
    (void)version;
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    if (!type || !props) {
        return;
    }

    /* Detect an already-existing lingering virtual mic node so service restarts
     * seamlessly reattach without dropping apps connected to the mic. */
    if (strcmp(type, PW_TYPE_INTERFACE_Node) == 0) {
        if (atomic_load(&ctx->vmic_node_id) == 0) {
            const char *nname = spa_dict_lookup(props, PW_KEY_NODE_NAME);
            const char *mclass = spa_dict_lookup(props, PW_KEY_MEDIA_CLASS);
            if (nname && strcmp(nname, ctx->node_name) == 0 &&
                mclass && strcmp(mclass, "Audio/Source/Virtual") == 0) {
                atomic_store(&ctx->vmic_node_id, id);
                for (size_t k = 0; k < ctx->num_pending_in_ports; k++) {
                    if (ctx->pending_in_ports[k].node_id == id &&
                        ctx->num_vmic_in_ports < MAX_LINK_PORTS) {
                        int dup = 0;
                        for (size_t m = 0; m < ctx->num_vmic_in_ports; m++) {
                            if (ctx->vmic_in_ports[m].port_id == ctx->pending_in_ports[k].port_id) {
                                dup = 1;
                                break;
                            }
                        }
                        if (!dup) {
                            tracked_port_t *p = &ctx->vmic_in_ports[ctx->num_vmic_in_ports++];
                            p->port_id = ctx->pending_in_ports[k].port_id;
                            p->linked = 0;
                            snprintf(p->channel, sizeof(p->channel), "%s", ctx->pending_in_ports[k].channel);
                        }
                    }
                }
                ctx->num_pending_in_ports = 0;
                try_create_feeder_links_locked(ctx);
                pw_thread_loop_signal(ctx->loop, false);
            }
        }
        return;
    }

    if (strcmp(type, PW_TYPE_INTERFACE_Port) != 0) {
        return;
    }

    const char *nid_str = spa_dict_lookup(props, PW_KEY_NODE_ID);
    const char *dir = spa_dict_lookup(props, PW_KEY_PORT_DIRECTION);
    if (!nid_str || !dir) {
        return;
    }

    uint32_t port_node_id = (uint32_t)strtoul(nid_str, NULL, 10);
    uint32_t vmic_nid = atomic_load(&ctx->vmic_node_id);
    uint32_t feeder_nid = atomic_load(&ctx->feeder_node_id);
    if (feeder_nid == 0 && ctx->vmic_stream) {
        uint32_t sid = pw_stream_get_node_id(ctx->vmic_stream);
        if (sid != SPA_ID_INVALID) {
            feeder_nid = sid;
            atomic_store(&ctx->feeder_node_id, sid);
        }
    }

    if (vmic_nid == 0 && !ctx->sync_done && strcmp(dir, "in") == 0) {
        if (ctx->num_pending_in_ports < MAX_PENDING_PORTS) {
            pending_port_t *pp = &ctx->pending_in_ports[ctx->num_pending_in_ports++];
            pp->node_id = port_node_id;
            pp->port_id = id;
            tracked_port_t tmp;
            memset(&tmp, 0, sizeof(tmp));
            record_port_channel(&tmp, props);
            snprintf(pp->channel, sizeof(pp->channel), "%s", tmp.channel);
        }
        return;
    }

    if (vmic_nid != 0 && port_node_id == vmic_nid && strcmp(dir, "in") == 0) {
        for (size_t k = 0; k < ctx->num_vmic_in_ports; k++) {
            if (ctx->vmic_in_ports[k].port_id == id) return;
        }
        if (ctx->num_vmic_in_ports < MAX_LINK_PORTS) {
            tracked_port_t *p = &ctx->vmic_in_ports[ctx->num_vmic_in_ports++];
            p->port_id = id;
            p->linked = 0;
            record_port_channel(p, props);
            try_create_feeder_links_locked(ctx);
        }
    } else if (feeder_nid != 0 && port_node_id == feeder_nid && strcmp(dir, "out") == 0) {
        for (size_t k = 0; k < ctx->num_feeder_out_ports; k++) {
            if (ctx->feeder_out_ports[k].port_id == id) return;
        }
        if (ctx->num_feeder_out_ports < MAX_LINK_PORTS) {
            tracked_port_t *p = &ctx->feeder_out_ports[ctx->num_feeder_out_ports++];
            p->port_id = id;
            p->linked = 0;
            record_port_channel(p, props);
            try_create_feeder_links_locked(ctx);
        }
    }
}

static const struct pw_registry_events registry_events = {
    PW_VERSION_REGISTRY_EVENTS,
    .global = on_registry_global,
};

static void on_vmic_node_bound(void *userdata, uint32_t global_id) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    if (global_id != SPA_ID_INVALID) {
        atomic_store(&ctx->vmic_node_id, global_id);
        try_create_feeder_links_locked(ctx);
        pw_thread_loop_signal(ctx->loop, false);
    }
}

static void on_vmic_node_removed(void *userdata) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    if (ctx->vmic_node_proxy) {
        pw_proxy_destroy(ctx->vmic_node_proxy);
        ctx->vmic_node_proxy = NULL;
    }
    atomic_store(&ctx->vmic_node_id, 0);
}

static const struct pw_proxy_events vmic_node_proxy_events = {
    PW_VERSION_PROXY_EVENTS,
    .bound = on_vmic_node_bound,
    .removed = on_vmic_node_removed,
};

static void on_vmic_state_changed(
    void *userdata,
    enum pw_stream_state old_state,
    enum pw_stream_state state,
    const char *error
) {
    (void)old_state;
    (void)error;
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    atomic_store(&ctx->vmic_state, (int)state);
    if (ctx->vmic_stream) {
        uint32_t sid = pw_stream_get_node_id(ctx->vmic_stream);
        if (sid != SPA_ID_INVALID) {
            atomic_store(&ctx->feeder_node_id, sid);
            try_create_feeder_links_locked(ctx);
        }
    }
}

static void on_vmic_process(void *userdata) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    struct pw_buffer *b = pw_stream_dequeue_buffer(ctx->vmic_stream);
    if (!b) {
        return;
    }

    struct spa_buffer *buf = b->buffer;
    int16_t *dst = (int16_t *)buf->datas[0].data;
    if (!dst) {
        pw_stream_queue_buffer(ctx->vmic_stream, b);
        return;
    }

    uint32_t stride = (uint32_t)(sizeof(int16_t) * ctx->channels);
    uint32_t n_frames = buf->datas[0].maxsize / stride;
    if (b->requested > 0 && b->requested < n_frames) {
        n_frames = (uint32_t)b->requested;
    }
    if (b->requested == 0 && n_frames > 1024) {
        n_frames = 1024;
    }

    size_t total_samples = (size_t)n_frames * ctx->channels;
    size_t got = ringbuf_read(&ctx->vmic_rb, dst, total_samples);
    if (got < total_samples) {
        memset(dst + got, 0, (total_samples - got) * sizeof(int16_t));
    }

    int muted = atomic_load(&ctx->muted);
    float gain = atomic_load(&ctx->gain);
    double sum_sq = 0.0;

    if (muted) {
        memset(dst, 0, total_samples * sizeof(int16_t));
    } else if (got > 0) {
        for (size_t i = 0; i < got; i++) {
            float v = (float)dst[i] * gain;
            int16_t s = clamp_s16(v);
            dst[i] = s;
            double norm = (double)s / 32768.0;
            sum_sq += norm * norm;
        }
    }

    float rms = (total_samples > 0) ? (float)sqrt(sum_sq / (double)total_samples) : 0.0f;
    float prev = atomic_load(&ctx->output_level);
    atomic_store(&ctx->output_level, prev * 0.6f + rms * 0.4f);

    buf->datas[0].chunk->offset = 0;
    buf->datas[0].chunk->stride = (int32_t)stride;
    buf->datas[0].chunk->size = n_frames * stride;

    pw_stream_queue_buffer(ctx->vmic_stream, b);
}

static const struct pw_stream_events vmic_stream_events = {
    PW_VERSION_STREAM_EVENTS,
    .state_changed = on_vmic_state_changed,
    .process = on_vmic_process,
};

static void on_monitor_process(void *userdata) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    struct pw_buffer *b = pw_stream_dequeue_buffer(ctx->monitor_stream);
    if (!b) {
        return;
    }

    struct spa_buffer *buf = b->buffer;
    int16_t *dst = (int16_t *)buf->datas[0].data;
    if (!dst) {
        pw_stream_queue_buffer(ctx->monitor_stream, b);
        return;
    }

    uint32_t stride = (uint32_t)(sizeof(int16_t) * ctx->channels);
    uint32_t n_frames = buf->datas[0].maxsize / stride;
    if (b->requested > 0 && b->requested < n_frames) {
        n_frames = (uint32_t)b->requested;
    }
    if (b->requested == 0 && n_frames > 1024) {
        n_frames = 1024;
    }

    size_t total_samples = (size_t)n_frames * ctx->channels;
    /* Always drain monitor_rb so monitor-only previews work even when TTS sidetone is off */
    size_t got = ringbuf_read(&ctx->monitor_rb, dst, total_samples);
    if (got < total_samples) {
        memset(dst + got, 0, (total_samples - got) * sizeof(int16_t));
    }

    float mgain = atomic_load(&ctx->monitor_gain);
    if (got > 0 && fabsf(mgain - 1.0f) > 0.001f) {
        for (size_t i = 0; i < got; i++) {
            dst[i] = clamp_s16((float)dst[i] * mgain);
        }
    }

    buf->datas[0].chunk->offset = 0;
    buf->datas[0].chunk->stride = (int32_t)stride;
    buf->datas[0].chunk->size = n_frames * stride;

    pw_stream_queue_buffer(ctx->monitor_stream, b);
}

static const struct pw_stream_events monitor_stream_events = {
    PW_VERSION_STREAM_EVENTS,
    .process = on_monitor_process,
};

static void on_capture_process(void *userdata) {
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)userdata;
    struct pw_buffer *b = pw_stream_dequeue_buffer(ctx->capture_stream);
    if (!b) {
        return;
    }

    struct spa_buffer *buf = b->buffer;
    int16_t *src = (int16_t *)buf->datas[0].data;
    if (src && buf->datas[0].chunk && buf->datas[0].chunk->size > 0) {
        uint32_t offset = buf->datas[0].chunk->offset;
        uint32_t size = buf->datas[0].chunk->size;
        const int16_t *samples = (const int16_t *)((const uint8_t *)src + offset);
        size_t n_samples = size / sizeof(int16_t);

        double sum_sq = 0.0;
        for (size_t i = 0; i < n_samples; i++) {
            double norm = (double)samples[i] / 32768.0;
            sum_sq += norm * norm;
        }
        float rms = (n_samples > 0) ? (float)sqrt(sum_sq / (double)n_samples) : 0.0f;
        float prev = atomic_load(&ctx->capture_level);
        atomic_store(&ctx->capture_level, prev * 0.5f + rms * 0.5f);

        ringbuf_write_overwrite(&ctx->capture_rb, samples, n_samples);
    }

    pw_stream_queue_buffer(ctx->capture_stream, b);
}

static const struct pw_stream_events capture_stream_events = {
    PW_VERSION_STREAM_EVENTS,
    .process = on_capture_process,
};

static int connect_monitor_stream_locked(pw_vmic_ctx_t *ctx, const char *monitor_target) {
    if (ctx->monitor_stream) {
        pw_stream_destroy(ctx->monitor_stream);
        ctx->monitor_stream = NULL;
    }

    char mon_name[160];
    snprintf(mon_name, sizeof(mon_name), "%s_monitor", ctx->node_name);

    struct pw_properties *props = pw_properties_new(
        PW_KEY_MEDIA_TYPE, "Audio",
        PW_KEY_MEDIA_CATEGORY, "Playback",
        PW_KEY_MEDIA_ROLE, "Communication",
        PW_KEY_NODE_NAME, mon_name,
        PW_KEY_NODE_DESCRIPTION, "FishAudio Monitor & Preview",
        "audio.position", ctx->channels == 1 ? "[ MONO ]" : "[ FL FR ]",
        NULL
    );
    if (monitor_target && monitor_target[0] != '\0') {
        pw_properties_set(props, "target.object", monitor_target);
    }

    ctx->monitor_stream = pw_stream_new(
        ctx->core,
        "FishAudio Monitor",
        props
    );
    if (!ctx->monitor_stream) {
        return -1;
    }
    pw_stream_add_listener(
        ctx->monitor_stream,
        &ctx->monitor_stream_listener,
        &monitor_stream_events,
        ctx
    );

    uint8_t pod_buf[1024];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(pod_buf, sizeof(pod_buf));
    const struct spa_pod *params[1];
    struct spa_audio_info_raw info = SPA_AUDIO_INFO_RAW_INIT(
        .format = SPA_AUDIO_FORMAT_S16,
        .channels = ctx->channels,
        .rate = ctx->sample_rate
    );
    if (ctx->channels == 1) {
        info.position[0] = SPA_AUDIO_CHANNEL_MONO;
    } else {
        info.position[0] = SPA_AUDIO_CHANNEL_FL;
        info.position[1] = SPA_AUDIO_CHANNEL_FR;
    }
    params[0] = spa_format_audio_raw_build(&b, SPA_PARAM_EnumFormat, &info);

    int res = pw_stream_connect(
        ctx->monitor_stream,
        PW_DIRECTION_OUTPUT,
        PW_ID_ANY,
        PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS | PW_STREAM_FLAG_RT_PROCESS,
        params,
        1
    );
    if (res < 0) {
        pw_stream_destroy(ctx->monitor_stream);
        ctx->monitor_stream = NULL;
        return res;
    }
    return 0;
}

pw_vmic_ctx_t *pw_vmic_create(
    const char *node_name,
    const char *node_description,
    uint32_t sample_rate,
    uint32_t channels,
    int enable_monitor,
    const char *monitor_target
) {
    ensure_pw_init();

    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)calloc(1, sizeof(pw_vmic_ctx_t));
    if (!ctx) {
        maybe_pw_deinit();
        return NULL;
    }

    const char *nname = (node_name && node_name[0]) ? node_name : "fish_vmic";
    const char *ndesc = (node_description && node_description[0]) ? node_description : "FishAudio Virtual Mic";
    snprintf(ctx->node_name, sizeof(ctx->node_name), "%s", nname);

    ctx->sample_rate = sample_rate ? sample_rate : 48000;
    ctx->channels = (channels == 1 || channels == 2) ? channels : 2;
    atomic_store(&ctx->gain, 1.0f);
    atomic_store(&ctx->muted, 0);
    atomic_store(&ctx->monitor_enabled, enable_monitor ? 1 : 0);
    atomic_store(&ctx->monitor_gain, 0.8f);
    atomic_store(&ctx->output_level, 0.0f);
    atomic_store(&ctx->vmic_node_id, 0);
    atomic_store(&ctx->feeder_node_id, 0);
    atomic_store(&ctx->vmic_state, (int)PW_STREAM_STATE_UNCONNECTED);
    atomic_store(&ctx->capture_running, 0);
    atomic_store(&ctx->capture_level, 0.0f);

    if (ringbuf_init(&ctx->vmic_rb, VMIC_RING_CAPACITY) < 0 ||
        ringbuf_init(&ctx->monitor_rb, VMIC_RING_CAPACITY) < 0 ||
        ringbuf_init(&ctx->capture_rb, CAPTURE_RING_CAPACITY) < 0) {
        ringbuf_free(&ctx->vmic_rb);
        ringbuf_free(&ctx->monitor_rb);
        ringbuf_free(&ctx->capture_rb);
        free(ctx);
        maybe_pw_deinit();
        return NULL;
    }

    ctx->loop = pw_thread_loop_new("fish-vmic", NULL);
    if (!ctx->loop) {
        goto fail;
    }

    ctx->context = pw_context_new(pw_thread_loop_get_loop(ctx->loop), NULL, 0);
    if (!ctx->context) {
        goto fail;
    }

    if (pw_thread_loop_start(ctx->loop) < 0) {
        goto fail;
    }

    pw_thread_loop_lock(ctx->loop);

    ctx->core = pw_context_connect(ctx->context, NULL, 0);
    if (!ctx->core) {
        pw_thread_loop_unlock(ctx->loop);
        goto fail;
    }

    pw_core_add_listener(ctx->core, &ctx->core_listener, &core_events, ctx);
    ctx->core_listener_added = 1;

    /* Subscribe to PipeWire registry BEFORE creating nodes so we capture existing
     * lingering virtual mic nodes and all ports. */
    ctx->registry = pw_core_get_registry(ctx->core, PW_VERSION_REGISTRY, 0);
    if (!ctx->registry) {
        pw_thread_loop_unlock(ctx->loop);
        goto fail;
    }
    pw_registry_add_listener(ctx->registry, &ctx->registry_listener, &registry_events, ctx);

    /* Roundtrip sync to discover any existing persistent virtual mic node */
    ctx->sync_done = 0;
    ctx->sync_seq = pw_core_sync(ctx->core, PW_ID_CORE, 0);
    while (!ctx->sync_done) {
        if (pw_thread_loop_timed_wait(ctx->loop, 2) != 0) {
            break;
        }
    }
    ctx->num_pending_in_ports = 0;

    const char *apos = (ctx->channels == 1) ? "[ MONO ]" : "[ FL FR ]";

    /*
     * Stage 1: Reuse an existing lingering virtual mic node if already present
     * in PipeWire (survives NixOS/Home Manager rebuilds & service restarts without
     * disconnecting active apps like VRChat/Discord/OBS). Otherwise create one
     * with `object.linger = true`.
     */
    if (atomic_load(&ctx->vmic_node_id) == 0) {
        struct pw_properties *node_props = pw_properties_new(
            "factory.name", "support.null-audio-sink",
            PW_KEY_NODE_NAME, ctx->node_name,
            PW_KEY_NODE_DESCRIPTION, ndesc,
            PW_KEY_NODE_NICK, ndesc,
            PW_KEY_MEDIA_CLASS, "Audio/Source/Virtual",
            "audio.position", apos,
            "monitor.channel-volumes", "true",
            "monitor.passthrough", "true",
            "object.linger", "true",
            NULL
        );

        ctx->vmic_node_proxy = (struct pw_proxy *)pw_core_create_object(
            ctx->core,
            "adapter",
            PW_TYPE_INTERFACE_Node,
            PW_VERSION_NODE,
            &node_props->dict,
            0
        );
        pw_properties_free(node_props);

        if (!ctx->vmic_node_proxy) {
            pw_thread_loop_unlock(ctx->loop);
            goto fail;
        }

        pw_proxy_add_listener(
            ctx->vmic_node_proxy,
            &ctx->vmic_node_listener,
            &vmic_node_proxy_events,
            ctx
        );

        if (atomic_load(&ctx->vmic_node_id) == 0) {
            pw_thread_loop_timed_wait(ctx->loop, 1);
        }
    }

    /*
     * Stage 2: Create feeder Playback stream with autoconnect DISABLED so
     * WirePlumber never steals it to default headphones; our pw_registry
     * listener explicitly links feeder output ports -> virtual mic input ports
     * per-channel (FL<->FL, FR<->FR, MONO<->MONO) via `link-factory`.
     */
    char feeder_name[160];
    snprintf(feeder_name, sizeof(feeder_name), "%s_feeder", ctx->node_name);

    struct pw_properties *feeder_props = pw_properties_new(
        PW_KEY_MEDIA_TYPE, "Audio",
        PW_KEY_MEDIA_CATEGORY, "Playback",
        PW_KEY_MEDIA_ROLE, "Communication",
        PW_KEY_NODE_NAME, feeder_name,
        PW_KEY_NODE_DESCRIPTION, "FishAudio Mic Feeder",
        PW_KEY_NODE_AUTOCONNECT, "false",
        "node.dont-reconnect", "true",
        "audio.position", apos,
        NULL
    );

    ctx->vmic_stream = pw_stream_new(
        ctx->core,
        "FishAudio Mic Feeder",
        feeder_props
    );
    if (!ctx->vmic_stream) {
        pw_thread_loop_unlock(ctx->loop);
        goto fail;
    }
    pw_stream_add_listener(
        ctx->vmic_stream,
        &ctx->vmic_stream_listener,
        &vmic_stream_events,
        ctx
    );

    uint8_t pod_buf[1024];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(pod_buf, sizeof(pod_buf));
    const struct spa_pod *params[1];
    struct spa_audio_info_raw info = SPA_AUDIO_INFO_RAW_INIT(
        .format = SPA_AUDIO_FORMAT_S16,
        .channels = ctx->channels,
        .rate = ctx->sample_rate
    );
    if (ctx->channels == 1) {
        info.position[0] = SPA_AUDIO_CHANNEL_MONO;
    } else {
        info.position[0] = SPA_AUDIO_CHANNEL_FL;
        info.position[1] = SPA_AUDIO_CHANNEL_FR;
    }
    params[0] = spa_format_audio_raw_build(&b, SPA_PARAM_EnumFormat, &info);

    int res = pw_stream_connect(
        ctx->vmic_stream,
        PW_DIRECTION_OUTPUT,
        PW_ID_ANY,
        PW_STREAM_FLAG_MAP_BUFFERS | PW_STREAM_FLAG_RT_PROCESS,
        params,
        1
    );
    if (res < 0) {
        pw_stream_destroy(ctx->vmic_stream);
        ctx->vmic_stream = NULL;
        pw_thread_loop_unlock(ctx->loop);
        goto fail;
    }

    connect_monitor_stream_locked(ctx, monitor_target);

    pw_thread_loop_unlock(ctx->loop);
    return ctx;

fail:
    pw_vmic_destroy(ctx);
    return NULL;
}

void pw_vmic_destroy(pw_vmic_ctx_t *ctx) {
    if (!ctx) {
        return;
    }
    if (ctx->loop) {
        pw_thread_loop_lock(ctx->loop);
        for (size_t i = 0; i < ctx->num_feeder_links; i++) {
            if (ctx->feeder_links[i]) {
                pw_proxy_destroy(ctx->feeder_links[i]);
                ctx->feeder_links[i] = NULL;
            }
        }
        ctx->num_feeder_links = 0;
        if (ctx->capture_stream) {
            pw_stream_destroy(ctx->capture_stream);
            ctx->capture_stream = NULL;
        }
        if (ctx->monitor_stream) {
            pw_stream_destroy(ctx->monitor_stream);
            ctx->monitor_stream = NULL;
        }
        if (ctx->vmic_stream) {
            pw_stream_destroy(ctx->vmic_stream);
            ctx->vmic_stream = NULL;
        }
        if (ctx->vmic_node_proxy) {
            spa_hook_remove(&ctx->vmic_node_listener);
            pw_proxy_destroy(ctx->vmic_node_proxy);
            ctx->vmic_node_proxy = NULL;
        }
        if (ctx->registry) {
            spa_hook_remove(&ctx->registry_listener);
            pw_proxy_destroy((struct pw_proxy *)ctx->registry);
            ctx->registry = NULL;
        }
        if (ctx->core) {
            if (ctx->core_listener_added) {
                spa_hook_remove(&ctx->core_listener);
                ctx->core_listener_added = 0;
            }
            pw_core_disconnect(ctx->core);
            ctx->core = NULL;
        }
        if (ctx->context) {
            pw_context_destroy(ctx->context);
            ctx->context = NULL;
        }
        pw_thread_loop_unlock(ctx->loop);
        pw_thread_loop_stop(ctx->loop);
        pw_thread_loop_destroy(ctx->loop);
    }
    ringbuf_free(&ctx->vmic_rb);
    ringbuf_free(&ctx->monitor_rb);
    ringbuf_free(&ctx->capture_rb);
    free(ctx);
    maybe_pw_deinit();
}

size_t pw_vmic_write_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples) {
    if (!ctx || !samples || num_samples == 0) {
        return 0;
    }
    size_t written = ringbuf_write(&ctx->vmic_rb, samples, num_samples);
    if (atomic_load(&ctx->monitor_enabled) && ctx->monitor_stream) {
        ringbuf_write(&ctx->monitor_rb, samples, num_samples);
    }
    return written;
}

size_t pw_vmic_write_monitor_only_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples) {
    if (!ctx || !samples || num_samples == 0 || !ctx->monitor_stream) {
        return 0;
    }
    return ringbuf_write(&ctx->monitor_rb, samples, num_samples);
}

void pw_vmic_clear(pw_vmic_ctx_t *ctx) {
    if (!ctx) return;
    ringbuf_clear(&ctx->vmic_rb);
    ringbuf_clear(&ctx->monitor_rb);
}

void pw_vmic_clear_monitor(pw_vmic_ctx_t *ctx) {
    if (!ctx) return;
    ringbuf_clear(&ctx->monitor_rb);
}

size_t pw_vmic_queued_samples(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0;
    return ringbuf_count(&ctx->vmic_rb);
}

size_t pw_vmic_monitor_queued_samples(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0;
    return ringbuf_count(&ctx->monitor_rb);
}

void pw_vmic_set_gain(pw_vmic_ctx_t *ctx, float gain) {
    if (!ctx) return;
    if (gain < 0.0f) gain = 0.0f;
    if (gain > 4.0f) gain = 4.0f;
    atomic_store(&ctx->gain, gain);
}

void pw_vmic_set_muted(pw_vmic_ctx_t *ctx, int muted) {
    if (!ctx) return;
    atomic_store(&ctx->muted, muted ? 1 : 0);
}

void pw_vmic_set_monitor(pw_vmic_ctx_t *ctx, int enabled, float gain) {
    if (!ctx) return;
    if (gain < 0.0f) gain = 0.0f;
    if (gain > 2.5f) gain = 2.5f;
    atomic_store(&ctx->monitor_enabled, enabled ? 1 : 0);
    atomic_store(&ctx->monitor_gain, gain);
}

int pw_vmic_set_monitor_target(pw_vmic_ctx_t *ctx, const char *monitor_target) {
    if (!ctx || !ctx->loop || !ctx->core) return -1;
    pw_thread_loop_lock(ctx->loop);
    int res = connect_monitor_stream_locked(ctx, monitor_target);
    pw_thread_loop_unlock(ctx->loop);
    return res;
}

float pw_vmic_get_output_level(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0.0f;
    return atomic_load(&ctx->output_level);
}

uint32_t pw_vmic_get_node_id(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0;
    return atomic_load(&ctx->vmic_node_id);
}

const char *pw_vmic_get_state(pw_vmic_ctx_t *ctx) {
    if (!ctx) return "destroyed";
    switch ((enum pw_stream_state)atomic_load(&ctx->vmic_state)) {
        case PW_STREAM_STATE_ERROR:       return "error";
        case PW_STREAM_STATE_UNCONNECTED: return "unconnected";
        case PW_STREAM_STATE_CONNECTING:  return "connecting";
        case PW_STREAM_STATE_PAUSED:      return "paused";
        case PW_STREAM_STATE_STREAMING:   return "streaming";
        default:                          return "unknown";
    }
}

/* -------- Built-in PipeWire Capture Stream for STT -------- */

int pw_vmic_capture_start(pw_vmic_ctx_t *ctx, uint32_t sample_rate, const char *target_source) {
    if (!ctx || !ctx->loop || !ctx->core) return -1;

    pw_thread_loop_lock(ctx->loop);

    if (ctx->capture_stream) {
        pw_stream_destroy(ctx->capture_stream);
        ctx->capture_stream = NULL;
    }

    ringbuf_clear(&ctx->capture_rb);
    ctx->capture_rate = sample_rate ? sample_rate : 16000;

    char cap_name[160];
    snprintf(cap_name, sizeof(cap_name), "%s_stt_capture", ctx->node_name);

    struct pw_properties *props = pw_properties_new(
        PW_KEY_MEDIA_TYPE, "Audio",
        PW_KEY_MEDIA_CATEGORY, "Capture",
        PW_KEY_MEDIA_ROLE, "Communication",
        PW_KEY_NODE_NAME, cap_name,
        PW_KEY_NODE_DESCRIPTION, "FishAudio STT Input",
        "audio.position", "[ MONO ]",
        NULL
    );
    if (target_source && target_source[0] != '\0') {
        pw_properties_set(props, "target.object", target_source);
    }

    ctx->capture_stream = pw_stream_new(
        ctx->core,
        "FishAudio STT Capture",
        props
    );
    if (!ctx->capture_stream) {
        pw_thread_loop_unlock(ctx->loop);
        return -1;
    }
    pw_stream_add_listener(
        ctx->capture_stream,
        &ctx->capture_stream_listener,
        &capture_stream_events,
        ctx
    );

    uint8_t pod_buf[1024];
    struct spa_pod_builder b = SPA_POD_BUILDER_INIT(pod_buf, sizeof(pod_buf));
    const struct spa_pod *params[1];
    struct spa_audio_info_raw info = SPA_AUDIO_INFO_RAW_INIT(
        .format = SPA_AUDIO_FORMAT_S16,
        .channels = 1,
        .rate = ctx->capture_rate
    );
    info.position[0] = SPA_AUDIO_CHANNEL_MONO;
    params[0] = spa_format_audio_raw_build(&b, SPA_PARAM_EnumFormat, &info);

    int res = pw_stream_connect(
        ctx->capture_stream,
        PW_DIRECTION_INPUT,
        PW_ID_ANY,
        PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS | PW_STREAM_FLAG_RT_PROCESS,
        params,
        1
    );
    if (res < 0) {
        pw_stream_destroy(ctx->capture_stream);
        ctx->capture_stream = NULL;
        atomic_store(&ctx->capture_running, 0);
        pw_thread_loop_unlock(ctx->loop);
        return res;
    }

    atomic_store(&ctx->capture_running, 1);
    pw_thread_loop_unlock(ctx->loop);
    return 0;
}

void pw_vmic_capture_stop(pw_vmic_ctx_t *ctx) {
    if (!ctx || !ctx->loop) return;
    pw_thread_loop_lock(ctx->loop);
    if (ctx->capture_stream) {
        pw_stream_destroy(ctx->capture_stream);
        ctx->capture_stream = NULL;
    }
    atomic_store(&ctx->capture_running, 0);
    atomic_store(&ctx->capture_level, 0.0f);
    pw_thread_loop_unlock(ctx->loop);
}

size_t pw_vmic_capture_read_s16(pw_vmic_ctx_t *ctx, int16_t *out_samples, size_t max_samples) {
    if (!ctx || !out_samples || max_samples == 0) return 0;
    return ringbuf_read(&ctx->capture_rb, out_samples, max_samples);
}

void pw_vmic_capture_clear(pw_vmic_ctx_t *ctx) {
    if (!ctx) return;
    ringbuf_clear(&ctx->capture_rb);
}

float pw_vmic_get_capture_level(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0.0f;
    return atomic_load(&ctx->capture_level);
}

int pw_vmic_capture_is_running(pw_vmic_ctx_t *ctx) {
    if (!ctx) return 0;
    return atomic_load(&ctx->capture_running);
}
