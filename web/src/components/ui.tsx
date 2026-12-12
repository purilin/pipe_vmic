import React, { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const SPRING_SNAPPY = { type: 'spring' as const, stiffness: 460, damping: 34, mass: 0.8 };
export const SPRING_GENTLE = { type: 'spring' as const, stiffness: 280, damping: 28, mass: 0.9 };

export function SpringSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-colors duration-200',
        checked
          ? 'border-zinc-200 bg-zinc-100'
          : 'border-white/10 bg-zinc-900 hover:border-white/20',
        disabled && 'cursor-not-allowed opacity-40'
      )}
    >
      <motion.span
        layout
        transition={SPRING_SNAPPY}
        className={cn(
          'pointer-events-none block h-[18px] w-[18px] rounded-full shadow-sm',
          checked ? 'ml-auto bg-zinc-950' : 'mr-auto bg-zinc-400'
        )}
      />
    </button>
  );
}

export function SegmentedControl<T extends string>({
  id,
  options,
  value,
  onChange,
  className,
}: {
  id: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (val: T) => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'inline-flex items-center rounded-lg border border-white/[0.08] bg-zinc-950/90 p-0.5',
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative z-10 rounded-md px-3 py-1 text-xs font-medium transition-colors',
              active ? 'text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                transition={SPRING_SNAPPY}
                className="absolute inset-0 -z-10 rounded-md bg-zinc-100 shadow-sm"
              />
            )}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function SliderRow({
  label,
  hint,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-zinc-300">
          {label}
          {hint && <span className="ml-1.5 text-zinc-500">{hint}</span>}
        </span>
        <span className="font-mono text-zinc-200 tabular-nums">
          {format ? format(value) : value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="studio-range w-full"
      />
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING_GENTLE}
      className={cn(
        'rounded-2xl border border-white/[0.07] bg-[#111114]/90 p-5 backdrop-blur-md',
        className
      )}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium tracking-tight text-zinc-100">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-zinc-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </motion.section>
  );
}

export function EqualizerBars({ active = true }: { active?: boolean }) {
  return (
    <span className="inline-flex h-3.5 items-end gap-[2px]">
      {[0, 1, 2, 3].map((i) => (
        <motion.span
          key={i}
          className="w-[2.5px] rounded-full bg-emerald-400"
          animate={
            active
              ? { height: ['25%', '100%', '40%', '85%', '25%'] }
              : { height: '25%' }
          }
          transition={
            active
              ? {
                  duration: 0.75,
                  repeat: Infinity,
                  delay: i * 0.12,
                  ease: 'easeInOut',
                }
              : { duration: 0.2 }
          }
        />
      ))}
    </span>
  );
}

/**
 * 60fps Minimalist Studio Acoustic Canvas
 * Driven by live 30fps WebSocket telemetry (out = virtual mic TTS, in = physical mic STT)
 */
export function VoiceWaveCanvas({
  outLevel,
  inLevel,
  muted,
  ptt,
  vad,
}: {
  outLevel: number;
  inLevel: number;
  muted: boolean;
  ptt: boolean;
  vad: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ out: 0, inp: 0, smoothOut: 0, smoothIn: 0, muted, ptt, vad });
  stateRef.current.out = outLevel;
  stateRef.current.inp = inLevel;
  stateRef.current.muted = muted;
  stateRef.current.ptt = ptt;
  stateRef.current.vad = vad;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let t = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const st = stateRef.current;
      st.smoothOut += (st.out - st.smoothOut) * 0.22;
      st.smoothIn += (st.inp - st.smoothIn) * 0.22;
      t += 0.045;

      const midY = h / 2;
      const activeAmp = st.muted
        ? 0.01
        : Math.max(0.03, Math.min(1, st.smoothOut * 3.8 + (st.ptt || st.vad ? st.smoothIn * 2.4 : 0)));

      // Draw 3 layered minimal studio sine harmonics
      const layers = [
        {
          freq: 0.018,
          speed: 1.0,
          amp: activeAmp * (h * 0.34),
          color: st.ptt
            ? 'rgba(245, 158, 11, 0.85)'
            : st.muted
              ? 'rgba(113, 113, 122, 0.35)'
              : 'rgba(250, 250, 250, 0.82)',
          width: 1.75,
        },
        {
          freq: 0.029,
          speed: -1.45,
          amp: activeAmp * (h * 0.24),
          color: st.ptt
            ? 'rgba(245, 158, 11, 0.35)'
            : 'rgba(16, 185, 129, 0.42)',
          width: 1.25,
        },
        {
          freq: 0.011,
          speed: 0.65,
          amp: activeAmp * (h * 0.18),
          color: 'rgba(255, 255, 255, 0.16)',
          width: 1,
        },
      ];

      for (const layer of layers) {
        ctx.beginPath();
        ctx.strokeStyle = layer.color;
        ctx.lineWidth = layer.width;
        for (let x = 0; x <= w; x += 3) {
          const norm = x / w;
          // Hanning envelope so edges taper cleanly to zero
          const env = Math.sin(norm * Math.PI);
          const y =
            midY +
            Math.sin(x * layer.freq + t * layer.speed) *
              Math.cos(x * layer.freq * 0.45 - t * 0.5) *
              layer.amp *
              env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      ctx.restore();
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={canvasRef} className="h-full w-full block" />;
}
