#ifndef PW_VMIC_H
#define PW_VMIC_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct pw_vmic_ctx pw_vmic_ctx_t;

/**
 * Create and start a PipeWire virtual microphone node (Audio/Source/Virtual).
 */
pw_vmic_ctx_t *pw_vmic_create(
    const char *node_name,
    const char *node_description,
    uint32_t sample_rate,
    uint32_t channels,
    int enable_monitor,
    const char *monitor_target
);

/** Destroy the virtual microphone and release all PipeWire resources. */
void pw_vmic_destroy(pw_vmic_ctx_t *ctx);

/** Push interleaved S16LE PCM samples into the virtual mic (and monitor if enabled). */
size_t pw_vmic_write_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples);

/**
 * Push interleaved S16LE PCM samples ONLY to the local monitor / headphone stream
 * (used for free voice sample preview without leaking into the virtual microphone).
 */
size_t pw_vmic_write_monitor_only_s16(pw_vmic_ctx_t *ctx, const int16_t *samples, size_t num_samples);

/** Immediately clear queued audio in both virtual mic and local monitor. */
void pw_vmic_clear(pw_vmic_ctx_t *ctx);

/** Clear only the local monitor / preview buffer (does not interrupt virtual mic). */
void pw_vmic_clear_monitor(pw_vmic_ctx_t *ctx);

/** Return number of queued samples still waiting in the virtual mic. */
size_t pw_vmic_queued_samples(pw_vmic_ctx_t *ctx);

/** Return number of queued samples still waiting in the local monitor / preview stream. */
size_t pw_vmic_monitor_queued_samples(pw_vmic_ctx_t *ctx);

/** Set virtual mic output gain (linear, e.g. 1.0 = 100%, 0.0..4.0). */
void pw_vmic_set_gain(pw_vmic_ctx_t *ctx, float gain);

/** Mute or unmute virtual mic output (1 = muted, 0 = unmuted). */
void pw_vmic_set_muted(pw_vmic_ctx_t *ctx, int muted);

/** Enable/disable local sidetone monitor for TTS output and set its gain (0.0..2.5). */
void pw_vmic_set_monitor(pw_vmic_ctx_t *ctx, int enabled, float gain);

/** Reconnect local monitor stream to a new PipeWire target.object (e.g. "wivrn.sink" or NULL). */
int pw_vmic_set_monitor_target(pw_vmic_ctx_t *ctx, const char *monitor_target);

/** Get current output RMS level (0.0 .. 1.0) for UI VU meter. */
float pw_vmic_get_output_level(pw_vmic_ctx_t *ctx);

/** Get PipeWire virtual mic node ID (0 if not yet assigned). */
uint32_t pw_vmic_get_node_id(pw_vmic_ctx_t *ctx);

/** Get current stream state string. */
const char *pw_vmic_get_state(pw_vmic_ctx_t *ctx);

/* -------- Built-in PipeWire Capture Stream for STT -------- */

int pw_vmic_capture_start(pw_vmic_ctx_t *ctx, uint32_t sample_rate, const char *target_source);
void pw_vmic_capture_stop(pw_vmic_ctx_t *ctx);
size_t pw_vmic_capture_read_s16(pw_vmic_ctx_t *ctx, int16_t *out_samples, size_t max_samples);
void pw_vmic_capture_clear(pw_vmic_ctx_t *ctx);
float pw_vmic_get_capture_level(pw_vmic_ctx_t *ctx);
int pw_vmic_capture_is_running(pw_vmic_ctx_t *ctx);

#ifdef __cplusplus
}
#endif

#endif /* PW_VMIC_H */
