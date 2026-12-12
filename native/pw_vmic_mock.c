#include "pw_vmic.h"
#include <stdlib.h>
#include <string.h>

struct pw_vmic_ctx {
    uint32_t sample_rate;
    uint32_t channels;
    float gain;
    int muted;
    int monitor_enabled;
    float monitor_gain;
    float output_level;
    int capture_running;
    float capture_level;
};

pw_vmic_ctx_t *pw_vmic_create(
    const char *node_name,
    const char *node_description,
    uint32_t sample_rate,
    uint32_t channels,
    int enable_monitor,
    const char *monitor_target
) {
    (void)node_name; (void)node_description; (void)monitor_target;
    pw_vmic_ctx_t *ctx = (pw_vmic_ctx_t *)calloc(1, sizeof(pw_vmic_ctx_t));
    if (!ctx) return NULL;
    ctx->sample_rate = sample_rate ? sample_rate : 48000;
    ctx->channels = channels ? channels : 2;
    ctx->gain = 1.0f;
    ctx->monitor_enabled = enable_monitor;
    ctx->monitor_gain = 0.8f;
    return ctx;
}

void pw_vmic_destroy(pw_vmic_ctx_t *ctx) { free(ctx); }
size_t pw_vmic_write_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples) {
    (void)samples;
    if (!ctx) return 0;
    ctx->output_level = num_samples > 0 ? 0.35f : 0.0f;
    return num_samples;
}
size_t pw_vmic_write_monitor_only_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples) {
    (void)ctx; (void)samples;
    return num_samples;
}
void pw_vmic_clear(pw_vmic_ctx_t *ctx) { if (ctx) ctx->output_level = 0.0f; }
void pw_vmic_clear_monitor(pw_vmic_ctx_t *ctx) { (void)ctx; }
size_t pw_vmic_queued_samples(pw_vmic_ctx_t *ctx) { (void)ctx; return 0; }
size_t pw_vmic_monitor_queued_samples(pw_vmic_ctx_t *ctx) { (void)ctx; return 0; }
void pw_vmic_set_gain(pw_vmic_ctx_t *ctx, float gain) { if (ctx) ctx->gain = gain; }
void pw_vmic_set_muted(pw_vmic_ctx_t *ctx, int muted) { if (ctx) ctx->muted = muted; }
void pw_vmic_set_monitor(pw_vmic_ctx_t *ctx, int enabled, float gain) {
    if (ctx) { ctx->monitor_enabled = enabled; ctx->monitor_gain = gain; }
}
int pw_vmic_set_monitor_target(pw_vmic_ctx_t *ctx, const char *monitor_target) {
    (void)ctx; (void)monitor_target; return 0;
}
float pw_vmic_get_output_level(pw_vmic_ctx_t *ctx) { return ctx ? ctx->output_level : 0.0f; }
uint32_t pw_vmic_get_node_id(pw_vmic_ctx_t *ctx) { return ctx ? 999 : 0; }
const char *pw_vmic_get_state(pw_vmic_ctx_t *ctx) { return ctx ? "streaming" : "destroyed"; }

int pw_vmic_capture_start(pw_vmic_ctx_t *ctx, uint32_t sample_rate, const char *target_source) {
    (void)sample_rate; (void)target_source;
    if (!ctx) return -1;
    ctx->capture_running = 1;
    return 0;
}
void pw_vmic_capture_stop(pw_vmic_ctx_t *ctx) {
    if (ctx) { ctx->capture_running = 0; ctx->capture_level = 0.0f; }
}
size_t pw_vmic_capture_read_s16(pw_vmic_ctx_t *ctx, int16_t *out_samples, size_t max_samples) {
    (void)ctx; (void)out_samples; (void)max_samples; return 0;
}
void pw_vmic_capture_clear(pw_vmic_ctx_t *ctx) { (void)ctx; }
float pw_vmic_get_capture_level(pw_vmic_ctx_t *ctx) { return ctx ? ctx->capture_level : 0.0f; }
int pw_vmic_capture_is_running(pw_vmic_ctx_t *ctx) { return ctx ? ctx->capture_running : 0; }
