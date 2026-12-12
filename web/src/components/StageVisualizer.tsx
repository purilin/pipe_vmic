import React, { useEffect, useRef } from 'react';
import type { StageVisualId } from '../types';
import { audioLevels } from '../audioLevels';

interface StageVisualizerProps {
  mode: StageVisualId;
  muted: boolean;
  ptt: boolean;
  vad: boolean;
  pulseSeq: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
}

export function StageVisualizer({
  mode,
  muted,
  ptt,
  vad,
  pulseSeq,
}: StageVisualizerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stRef = useRef({
    mode,
    out: 0,
    inp: 0,
    smoothOut: 0,
    smoothIn: 0,
    keyImpulse: 0,
    shockwave: 0,
    muted,
    ptt,
    vad,
    peaks: new Float32Array(48),
    particles: [] as Particle[],
    lastW: 0,
    lastH: 0,
  });

  stRef.current.mode = mode;
  stRef.current.muted = muted;
  stRef.current.ptt = ptt;
  stRef.current.vad = vad;

  useEffect(() => {
    if (pulseSeq > 0) {
      stRef.current.keyImpulse = Math.min(1, stRef.current.keyImpulse + 0.42);
      stRef.current.shockwave = 1;
    }
  }, [pulseSeq]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const ensureParticles = (w: number, h: number) => {
      const s = stRef.current;
      if (s.particles.length === 0 || Math.abs(s.lastW - w) > 80 || Math.abs(s.lastH - h) > 80) {
        s.lastW = w;
        s.lastH = h;
        const arr: Particle[] = [];
        const count = 88;
        for (let i = 0; i < count; i++) {
          arr.push({
            x: Math.random() * w,
            y: Math.random() * h,
            vx: (Math.random() - 0.5) * 0.45,
            vy: (Math.random() - 0.5) * 0.45,
            r: 1.1 + Math.random() * 1.9,
            phase: Math.random() * Math.PI * 2,
          });
        }
        s.particles = arr;
      }
    };

    const drawResonance = (
      c: CanvasRenderingContext2D,
      w: number,
      h: number,
      energy: number,
      accent: [number, number, number],
      time: number,
      keyImp: number
    ) => {
      const cx = w / 2;
      const cy = h / 2;
      const baseR = Math.min(w, h) * 0.24;

      // Ambient studio radial halo
      const grad = c.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, baseR * 1.85);
      grad.addColorStop(0, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.15 * energy + 0.03})`);
      grad.addColorStop(0.55, `rgba(255, 255, 255, ${0.03 * energy})`);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      c.fillStyle = grad;
      c.beginPath();
      c.arc(cx, cy, baseR * 1.85, 0, Math.PI * 2);
      c.fill();

      // Outer precision orbital dial
      c.save();
      c.translate(cx, cy);
      c.rotate(time * 0.1);
      c.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      c.lineWidth = 1;
      c.setLineDash([2, 7]);
      c.beginPath();
      c.arc(0, 0, baseR * 1.56, 0, Math.PI * 2);
      c.stroke();
      c.restore();

      // Secondary counter-rotating ring
      c.save();
      c.translate(cx, cy);
      c.rotate(-time * 0.07);
      c.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.12 + energy * 0.18})`;
      c.lineWidth = 1;
      c.setLineDash([12, 18]);
      c.beginPath();
      c.arc(0, 0, baseR * 1.34, 0, Math.PI * 2);
      c.stroke();
      c.restore();

      // 64 radial harmonic spectrum bars
      const bars = 64;
      for (let i = 0; i < bars; i++) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const harmonic =
          Math.sin(i * 0.35 + time * 2.5) * 0.5 +
          Math.cos(i * 0.7 - time * 1.8) * 0.35 +
          Math.sin(i * 0.15 + time * 0.9) * 0.15;
        const barLen = 5 + Math.abs(harmonic) * (baseR * 0.55) * energy;
        const r0 = baseR * 0.96;
        const r1 = r0 + barLen;

        c.strokeStyle =
          i % 8 === 0
            ? `rgba(250, 250, 250, ${0.32 + energy * 0.5})`
            : `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.22 + energy * 0.6})`;
        c.lineWidth = i % 8 === 0 ? 1.8 : 1.2;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
        c.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
        c.stroke();
      }

      // Organic breathing inner contour
      c.beginPath();
      const steps = 96;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wobble =
          Math.sin(a * 3 + time * 2.1) * (2.5 + energy * 8) +
          Math.cos(a * 5 - time * 1.5) * (1.5 + energy * 5);
        const r = baseR * 0.72 + wobble;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.closePath();
      c.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.35 + energy * 0.5})`;
      c.lineWidth = 1.4;
      c.stroke();

      // Core dot
      c.fillStyle = `rgba(255, 255, 255, ${0.28 + energy * 0.65})`;
      c.beginPath();
      c.arc(cx, cy, 3.2 + energy * 4 + keyImp * 2.5, 0, Math.PI * 2);
      c.fill();
    };

    const drawOscilloscope = (
      c: CanvasRenderingContext2D,
      w: number,
      h: number,
      energy: number,
      accent: [number, number, number],
      time: number
    ) => {
      const cy = h / 2;
      const padX = Math.max(24, w * 0.06);
      const spanW = w - padX * 2;

      // Subtle CRT studio graticule
      c.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      c.lineWidth = 1;
      const cols = 12;
      const rows = 6;
      for (let i = 0; i <= cols; i++) {
        const x = padX + (spanW / cols) * i;
        c.beginPath();
        c.moveTo(x, h * 0.14);
        c.lineTo(x, h * 0.86);
        c.stroke();
      }
      for (let j = 0; j <= rows; j++) {
        const y = h * 0.14 + ((h * 0.72) / rows) * j;
        c.beginPath();
        c.moveTo(padX, y);
        c.lineTo(w - padX, y);
        c.stroke();
      }

      // Center axis
      c.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      c.beginPath();
      c.moveTo(padX, cy);
      c.lineTo(w - padX, cy);
      c.stroke();

      // 3 layered phosphor traces
      const layers = [
        { amp: h * 0.25, freq: 2.2, speed: 3.1, alpha: 0.9, width: 2.0, col: accent },
        { amp: h * 0.16, freq: 3.7, speed: -2.2, alpha: 0.45, width: 1.3, col: [244, 244, 245] as [number, number, number] },
        { amp: h * 0.11, freq: 5.5, speed: 4.3, alpha: 0.28, width: 1.0, col: accent },
      ];

      for (const layer of layers) {
        c.save();
        c.beginPath();
        const points = 160;
        for (let i = 0; i <= points; i++) {
          const u = i / points;
          const x = padX + u * spanW;
          const env = Math.sin(u * Math.PI); // taper cleanly at edges
          const wave =
            Math.sin(u * Math.PI * 2 * layer.freq + time * layer.speed) * 0.65 +
            Math.cos(u * Math.PI * 2 * (layer.freq * 1.6) - time * (layer.speed * 0.7)) * 0.35;
          const y = cy + wave * layer.amp * env * (0.14 + energy * 0.95);
          if (i === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        c.strokeStyle = `rgba(${layer.col[0]}, ${layer.col[1]}, ${layer.col[2]}, ${layer.alpha})`;
        c.lineWidth = layer.width;
        c.shadowColor = `rgba(${layer.col[0]}, ${layer.col[1]}, ${layer.col[2]}, ${0.45 * energy})`;
        c.shadowBlur = 12 * energy;
        c.stroke();
        c.restore();
      }
    };

    const drawSpectrum = (
      c: CanvasRenderingContext2D,
      w: number,
      h: number,
      energy: number,
      accent: [number, number, number],
      time: number
    ) => {
      const s = stRef.current;
      const bars = 48;
      const padX = Math.max(28, w * 0.08);
      const usableW = w - padX * 2;
      const step = usableW / bars;
      const barW = Math.max(3, step * 0.58);
      const baseY = h * 0.66;
      const maxH = h * 0.42;

      // Baseline
      c.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(padX, baseY);
      c.lineTo(w - padX, baseY);
      c.stroke();

      for (let i = 0; i < bars; i++) {
        const u = i / (bars - 1);
        const bell = Math.sin(u * Math.PI) * 0.75 + 0.25;
        const harmonic =
          Math.abs(
            Math.sin(i * 0.32 + time * 3.4) * 0.55 +
              Math.cos(i * 0.65 - time * 2.1) * 0.3 +
              Math.sin(i * 0.14 + time * 1.3) * 0.15
          );
        const val = Math.min(1, (0.04 + harmonic * energy * 1.15) * bell);

        if (val > s.peaks[i]) {
          s.peaks[i] = val;
        } else {
          s.peaks[i] = Math.max(val, s.peaks[i] - 0.011);
        }

        const bh = Math.max(3, val * maxH);
        const x = padX + i * step + (step - barW) / 2;

        // Main bar gradient
        const grad = c.createLinearGradient(0, baseY - bh, 0, baseY);
        grad.addColorStop(0, `rgba(250, 250, 250, ${0.45 + energy * 0.5})`);
        grad.addColorStop(0.35, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.5 + energy * 0.45})`);
        grad.addColorStop(1, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, 0.12)`);
        c.fillStyle = grad;
        c.fillRect(x, baseY - bh, barW, bh);

        // Mirror reflection below baseline
        c.fillStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${0.08 + energy * 0.12})`;
        c.fillRect(x, baseY + 2, barW, bh * 0.28);

        // Peak-hold cap
        const py = baseY - Math.max(4, s.peaks[i] * maxH) - 4;
        c.fillStyle = `rgba(255, 255, 255, ${0.35 + s.peaks[i] * 0.55})`;
        c.fillRect(x, py, barW, 2);
      }
    };

    const drawParticles = (
      c: CanvasRenderingContext2D,
      w: number,
      h: number,
      energy: number,
      accent: [number, number, number],
      time: number
    ) => {
      const s = stRef.current;
      ensureParticles(w, h);
      const cx = w / 2;
      const cy = h / 2;

      // Expanding acoustic shockwave ring on typing / speech spikes
      if (s.shockwave > 0.02) {
        const ringR = (1 - s.shockwave) * Math.min(w, h) * 0.48 + 20;
        c.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${s.shockwave * 0.35})`;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(cx, cy, ringR, 0, Math.PI * 2);
        c.stroke();
        s.shockwave *= 0.93;
      }

      const speedBoost = 1 + energy * 3.4;
      const pts = s.particles;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        p.x += p.vx * speedBoost + Math.cos(time * 0.6 + p.phase) * 0.18;
        p.y += p.vy * speedBoost + Math.sin(time * 0.6 + p.phase) * 0.18;

        // Gentle radial breath from center
        if (energy > 0.2) {
          const dx = p.x - cx;
          const dy = p.y - cy;
          const dist = Math.hypot(dx, dy) || 1;
          p.x += (dx / dist) * energy * 0.45;
          p.y += (dy / dist) * energy * 0.45;
        }

        if (p.x < -10) p.x = w + 10;
        if (p.x > w + 10) p.x = -10;
        if (p.y < -10) p.y = h + 10;
        if (p.y > h + 10) p.y = -10;
      }

      // Constellation mesh connections
      const linkDist = 92 + energy * 38;
      c.lineWidth = 0.8;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
          if (d < linkDist) {
            const alpha = (1 - d / linkDist) * (0.12 + energy * 0.24);
            c.strokeStyle = `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${alpha})`;
            c.beginPath();
            c.moveTo(pts[i].x, pts[i].y);
            c.lineTo(pts[j].x, pts[j].y);
            c.stroke();
          }
        }
      }

      // Particles
      for (const p of pts) {
        c.fillStyle = `rgba(244, 244, 245, ${0.28 + energy * 0.55})`;
        c.beginPath();
        c.arc(p.x, p.y, p.r + energy * 1.1, 0, Math.PI * 2);
        c.fill();
      }
    };

    const drawAurora = (
      c: CanvasRenderingContext2D,
      w: number,
      h: number,
      energy: number,
      accent: [number, number, number],
      time: number
    ) => {
      const cy = h * 0.52;
      const strands = 6;

      for (let sIdx = 0; sIdx < strands; sIdx++) {
        const ratio = sIdx / (strands - 1);
        c.beginPath();
        const pts = 110;
        for (let i = 0; i <= pts; i++) {
          const u = i / pts;
          const x = u * w;
          const env = Math.sin(u * Math.PI);
          const y =
            cy +
            Math.sin(u * Math.PI * (2.2 + ratio * 1.6) + time * (1.2 + ratio * 0.7) + sIdx) *
              (h * 0.1 + h * 0.2 * energy) *
              env +
            Math.cos(u * Math.PI * 4.5 - time * 1.4 + sIdx * 0.8) * (10 + 26 * energy) * env;
          if (i === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }

        const grad = c.createLinearGradient(0, 0, w, 0);
        const alpha = 0.14 + (1 - Math.abs(ratio - 0.5) * 1.4) * (0.25 + energy * 0.45);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.25, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${alpha})`);
        grad.addColorStop(0.5, `rgba(244, 244, 245, ${alpha * 0.9})`);
        grad.addColorStop(0.75, `rgba(${accent[0]}, ${accent[1]}, ${accent[2]}, ${alpha})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');

        c.strokeStyle = grad;
        c.lineWidth = 1.4 + (1 - Math.abs(ratio - 0.5)) * 1.4;
        c.stroke();
      }
    };

    const render = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(100, Math.floor(rect.width));
      const h = Math.max(100, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const s = stRef.current;
      const lvls = audioLevels.get();
      s.out = lvls.out;
      s.inp = lvls.in;
      s.smoothOut += (s.out - s.smoothOut) * 0.18;
      s.smoothIn += (s.inp - s.smoothIn) * 0.18;
      s.keyImpulse *= 0.88;
      t += 0.018;

      const energy = s.muted
        ? 0.03
        : Math.min(
            1,
            0.07 + s.smoothOut * 3.2 + (s.ptt || s.vad ? s.smoothIn * 2.2 : 0) + s.keyImpulse * 0.28
          );

      const accent: [number, number, number] = s.ptt
        ? [251, 191, 36]
        : s.muted
          ? [113, 113, 122]
          : [52, 211, 153];

      if (s.mode === 'oscilloscope') {
        drawOscilloscope(ctx, w, h, energy, accent, t);
      } else if (s.mode === 'spectrum') {
        drawSpectrum(ctx, w, h, energy, accent, t);
      } else if (s.mode === 'particles') {
        drawParticles(ctx, w, h, energy, accent, t);
      } else if (s.mode === 'aurora') {
        drawAurora(ctx, w, h, energy, accent, t);
      } else {
        drawResonance(ctx, w, h, energy, accent, t, s.keyImpulse);
      }

      ctx.restore();
      raf = requestAnimationFrame(render);
    };

    const onVisChange = () => {
      if (document.hidden) {
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else if (!raf) {
        raf = requestAnimationFrame(render);
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    if (!document.hidden) {
      raf = requestAnimationFrame(render);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div ref={containerRef} className="relative h-full w-full select-none overflow-hidden">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
