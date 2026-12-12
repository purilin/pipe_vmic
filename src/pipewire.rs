use anyhow::{anyhow, Result};
use std::ffi::{CStr, CString};
use std::io::Write;
use std::os::raw::{c_char, c_float, c_int, c_void};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[repr(C)]
struct PwVmicCtx {
    _private: [u8; 0],
}

#[allow(dead_code)]
extern "C" {
    fn pw_vmic_create(
        node_name: *const c_char,
        node_description: *const c_char,
        sample_rate: u32,
        channels: u32,
        enable_monitor: c_int,
        monitor_target: *const c_char,
    ) -> *mut PwVmicCtx;
    fn pw_vmic_destroy(ctx: *mut PwVmicCtx);
    fn pw_vmic_write_s16(ctx: *mut PwVmicCtx, samples: *const i16, num_samples: usize) -> usize;
    fn pw_vmic_write_monitor_only_s16(
        ctx: *mut PwVmicCtx,
        samples: *const i16,
        num_samples: usize,
    ) -> usize;
    fn pw_vmic_clear(ctx: *mut PwVmicCtx);
    fn pw_vmic_clear_monitor(ctx: *mut PwVmicCtx);
    fn pw_vmic_queued_samples(ctx: *mut PwVmicCtx) -> usize;
    fn pw_vmic_monitor_queued_samples(ctx: *mut PwVmicCtx) -> usize;
    fn pw_vmic_set_gain(ctx: *mut PwVmicCtx, gain: c_float);
    fn pw_vmic_set_muted(ctx: *mut PwVmicCtx, muted: c_int);
    fn pw_vmic_set_monitor(ctx: *mut PwVmicCtx, enabled: c_int, gain: c_float);
    fn pw_vmic_set_monitor_target(ctx: *mut PwVmicCtx, monitor_target: *const c_char) -> c_int;
    fn pw_vmic_get_output_level(ctx: *mut PwVmicCtx) -> c_float;
    fn pw_vmic_get_node_id(ctx: *mut PwVmicCtx) -> u32;
    fn pw_vmic_get_state(ctx: *mut PwVmicCtx) -> *const c_char;

    fn pw_vmic_capture_start(
        ctx: *mut PwVmicCtx,
        sample_rate: u32,
        target_source: *const c_char,
    ) -> c_int;
    fn pw_vmic_capture_stop(ctx: *mut PwVmicCtx);
    fn pw_vmic_capture_read_s16(
        ctx: *mut PwVmicCtx,
        out_samples: *mut i16,
        max_samples: usize,
    ) -> usize;
    fn pw_vmic_capture_clear(ctx: *mut PwVmicCtx);
    fn pw_vmic_get_capture_level(ctx: *mut PwVmicCtx) -> c_float;
    fn pw_vmic_capture_is_running(ctx: *mut PwVmicCtx) -> c_int;
}

pub struct PipeWireVirtualMic {
    ctx: *mut PwVmicCtx,
    pub sample_rate: u32,
    pub channels: u32,
}

// Underlying C implementation uses pthread mutexes and C11 atomics for thread-safe access.
unsafe impl Send for PipeWireVirtualMic {}
unsafe impl Sync for PipeWireVirtualMic {}

impl PipeWireVirtualMic {
    pub fn new(
        node_name: &str,
        node_description: &str,
        sample_rate: u32,
        channels: u32,
        enable_monitor: bool,
        monitor_target: &str,
    ) -> Result<Self> {
        let c_name = CString::new(node_name)?;
        let c_desc = CString::new(node_description)?;
        let c_mon = if monitor_target.trim().is_empty() {
            None
        } else {
            Some(CString::new(monitor_target.trim())?)
        };
        let mon_ptr = c_mon.as_ref().map(|s| s.as_ptr()).unwrap_or(std::ptr::null());

        let ctx = unsafe {
            pw_vmic_create(
                c_name.as_ptr(),
                c_desc.as_ptr(),
                sample_rate,
                channels,
                if enable_monitor { 1 } else { 0 },
                mon_ptr,
            )
        };
        if ctx.is_null() {
            return Err(anyhow!(
                "无法创建 PipeWire 虚拟麦克风，请确认 PipeWire 服务正在运行。"
            ));
        }
        Ok(Self {
            ctx,
            sample_rate,
            channels: if channels == 1 { 1 } else { 2 },
        })
    }

    pub fn write_pcm_s16(&self, raw_s16le: &[u8], src_rate: u32, src_channels: u32) -> usize {
        let samples = convert_pcm_s16(raw_s16le, src_rate, src_channels, self.sample_rate, self.channels);
        if samples.is_empty() {
            return 0;
        }
        let mut written = 0usize;
        while written < samples.len() {
            let n = unsafe {
                pw_vmic_write_s16(
                    self.ctx,
                    samples[written..].as_ptr(),
                    samples.len() - written,
                )
            };
            if n == 0 {
                std::thread::sleep(Duration::from_millis(8));
            } else {
                written += n;
            }
        }
        written
    }

    pub fn write_monitor_only_pcm_s16(
        &self,
        raw_s16le: &[u8],
        src_rate: u32,
        src_channels: u32,
    ) -> usize {
        let samples = convert_pcm_s16(raw_s16le, src_rate, src_channels, self.sample_rate, self.channels);
        if samples.is_empty() {
            return 0;
        }
        let mut written = 0usize;
        while written < samples.len() {
            let n = unsafe {
                pw_vmic_write_monitor_only_s16(
                    self.ctx,
                    samples[written..].as_ptr(),
                    samples.len() - written,
                )
            };
            if n == 0 {
                std::thread::sleep(Duration::from_millis(8));
            } else {
                written += n;
            }
        }
        written
    }

    pub fn clear(&self) {
        unsafe { pw_vmic_clear(self.ctx) }
    }

    pub fn clear_monitor(&self) {
        unsafe { pw_vmic_clear_monitor(self.ctx) }
    }

    pub fn queued_samples(&self) -> usize {
        unsafe { pw_vmic_queued_samples(self.ctx) }
    }

    pub fn monitor_queued_samples(&self) -> usize {
        unsafe { pw_vmic_monitor_queued_samples(self.ctx) }
    }

    pub fn wait_until_drained(&self, timeout_s: f64) {
        let deadline = Instant::now() + Duration::from_secs_f64(timeout_s);
        while Instant::now() < deadline && self.queued_samples() > 0 {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn wait_until_monitor_drained(&self, timeout_s: f64) {
        let deadline = Instant::now() + Duration::from_secs_f64(timeout_s);
        while Instant::now() < deadline && self.monitor_queued_samples() > 0 {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn set_gain(&self, gain: f32) {
        unsafe { pw_vmic_set_gain(self.ctx, gain) }
    }

    pub fn set_muted(&self, muted: bool) {
        unsafe { pw_vmic_set_muted(self.ctx, if muted { 1 } else { 0 }) }
    }

    pub fn set_monitor(&self, enabled: bool, gain: f32) {
        unsafe { pw_vmic_set_monitor(self.ctx, if enabled { 1 } else { 0 }, gain) }
    }

    pub fn set_monitor_target(&self, target: &str) -> bool {
        let c = if target.trim().is_empty() {
            None
        } else {
            CString::new(target.trim()).ok()
        };
        let ptr = c.as_ref().map(|s| s.as_ptr()).unwrap_or(std::ptr::null());
        unsafe { pw_vmic_set_monitor_target(self.ctx, ptr) == 0 }
    }

    pub fn output_level(&self) -> f32 {
        unsafe { pw_vmic_get_output_level(self.ctx) }
    }

    pub fn node_id(&self) -> u32 {
        unsafe { pw_vmic_get_node_id(self.ctx) }
    }

    pub fn state(&self) -> String {
        unsafe {
            let ptr = pw_vmic_get_state(self.ctx);
            if ptr.is_null() {
                "unknown".into()
            } else {
                CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }

    pub fn capture_start(&self, sample_rate: u32, target_source: &str) -> bool {
        let c = if target_source.trim().is_empty() {
            None
        } else {
            CString::new(target_source.trim()).ok()
        };
        let ptr = c.as_ref().map(|s| s.as_ptr()).unwrap_or(std::ptr::null());
        unsafe { pw_vmic_capture_start(self.ctx, sample_rate, ptr) == 0 }
    }

    pub fn capture_stop(&self) {
        unsafe { pw_vmic_capture_stop(self.ctx) }
    }

    #[allow(dead_code)]
    pub fn capture_clear(&self) {
        unsafe { pw_vmic_capture_clear(self.ctx) }
    }

    pub fn capture_read_s16(&self, max_samples: usize) -> Vec<i16> {
        let mut buf = vec![0i16; max_samples];
        let got = unsafe { pw_vmic_capture_read_s16(self.ctx, buf.as_mut_ptr(), max_samples) };
        buf.truncate(got);
        buf
    }

    pub fn capture_level(&self) -> f32 {
        unsafe { pw_vmic_get_capture_level(self.ctx) }
    }

    #[allow(dead_code)]
    pub fn capture_is_running(&self) -> bool {
        unsafe { pw_vmic_capture_is_running(self.ctx) != 0 }
    }
}

impl Drop for PipeWireVirtualMic {
    fn drop(&mut self) {
        if !self.ctx.is_null() {
            unsafe { pw_vmic_destroy(self.ctx) };
            self.ctx = std::ptr::null_mut();
        }
    }
}

/// Convert raw S16LE PCM between sample rates (e.g. 44100 -> 48000) and channel counts (1 <-> 2).
pub fn convert_pcm_s16(
    raw: &[u8],
    src_rate: u32,
    src_ch: u32,
    dst_rate: u32,
    dst_ch: u32,
) -> Vec<i16> {
    let n_samples = raw.len() / 2;
    if n_samples == 0 || src_rate == 0 || dst_rate == 0 || src_ch == 0 || dst_ch == 0 {
        return Vec::new();
    }

    let mut input = Vec::with_capacity(n_samples);
    for chunk in raw.chunks_exact(2) {
        input.push(i16::from_le_bytes([chunk[0], chunk[1]]));
    }

    // Channel conversion first
    let frames_in = input.len() / (src_ch as usize);
    let ch_converted: Vec<i16> = if src_ch == dst_ch {
        input
    } else if src_ch == 1 && dst_ch == 2 {
        let mut out = Vec::with_capacity(frames_in * 2);
        for &s in &input {
            out.push(s);
            out.push(s);
        }
        out
    } else if src_ch == 2 && dst_ch == 1 {
        let mut out = Vec::with_capacity(frames_in);
        for pair in input.chunks_exact(2) {
            let avg = ((pair[0] as i32) + (pair[1] as i32)) / 2;
            out.push(avg as i16);
        }
        out
    } else {
        input
    };

    if src_rate == dst_rate {
        return ch_converted;
    }

    // 4-point Catmull-Rom cubic Hermite resampling per channel (cleaner highs for 44.1k -> 48k)
    let ch = dst_ch as usize;
    let in_frames = ch_converted.len() / ch;
    if in_frames < 2 {
        return ch_converted;
    }
    let out_frames = ((in_frames as f64) * (dst_rate as f64) / (src_rate as f64)).round() as usize;
    let mut out = Vec::with_capacity(out_frames * ch);
    let ratio = (in_frames - 1) as f64 / (out_frames.saturating_sub(1).max(1)) as f64;
    let last_frame = in_frames - 1;

    for i in 0..out_frames {
        let pos = (i as f64) * ratio;
        let idx = (pos.floor() as usize).min(in_frames - 2);
        let t = pos - (idx as f64);
        let t2 = t * t;
        let t3 = t2 * t;
        let i0 = idx.saturating_sub(1);
        let i1 = idx;
        let i2 = (idx + 1).min(last_frame);
        let i3 = (idx + 2).min(last_frame);
        for c in 0..ch {
            let y0 = ch_converted[i0 * ch + c] as f64;
            let y1 = ch_converted[i1 * ch + c] as f64;
            let y2 = ch_converted[i2 * ch + c] as f64;
            let y3 = ch_converted[i3 * ch + c] as f64;
            let v = 0.5
                * ((2.0 * y1)
                    + (-y0 + y2) * t
                    + (2.0 * y0 - 5.0 * y1 + 4.0 * y2 - y3) * t2
                    + (-y0 + 3.0 * y1 - 3.0 * y2 + y3) * t3);
            out.push(v.round().clamp(-32768.0, 32767.0) as i16);
        }
    }
    out
}

/// Encode mono 16kHz S16LE samples into an in-memory WAV file for Fish Audio ASR.
pub fn encode_wav_s16(samples: &[i16], sample_rate: u32, channels: u16) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let byte_rate = sample_rate * (channels as u32) * 2;
    let block_align = channels * 2;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&channels.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// Decode MP3/WAV/OGG/M4A official sample audio bytes into S16LE PCM via ffmpeg.
pub fn decode_audio_to_pcm_s16(
    audio_bytes: &[u8],
    target_rate: u32,
    target_channels: u32,
) -> Result<Vec<u8>> {
    let mut child = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "-ar",
            &target_rate.to_string(),
            "-ac",
            &target_channels.to_string(),
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| anyhow!("无法调用 ffmpeg 解码试听音频: {e}"))?;

    let owned = audio_bytes.to_vec();
    let writer = child.stdin.take().map(|mut stdin| {
        std::thread::spawn(move || {
            let _ = stdin.write_all(&owned);
        })
    });
    let output = child.wait_with_output()?;
    if let Some(handle) = writer {
        let _ = handle.join();
    }
    if !output.status.success() {
        return Err(anyhow!(
            "ffmpeg 解码失败: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }
    Ok(output.stdout)
}

#[allow(dead_code)]
fn _unused_c_void_marker(_: *const c_void) {}
