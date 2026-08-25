import { useEffect, useRef } from 'react';
import { clsx } from '../ui/clsx.js';

/**
 * SignalRibbon — the live voice visualiser.
 *
 * Drawn on a canvas rather than as ~64 animated DOM nodes: at 60fps, mutating
 * that many element styles causes continuous layout and style recalculation,
 * and the whole point of this panel is that it stays smooth while the rest of
 * the app is doing speech recognition and socket work.
 *
 * It reads the analyser's frequency spectrum directly. Bars are laid out on a
 * roughly logarithmic scale, because voice energy is concentrated in the low
 * bins and a linear layout leaves the right two-thirds of the ribbon dead.
 */

const BAR_COUNT = 56;
const BAR_GAP = 2;

export function SignalRibbon({
  spectrum,
  isActive = false,
  isSpeaking = false,
  className,
  height = 72,
}) {
  const canvasRef = useRef(null);
  const spectrumRef = useRef(spectrum);
  const speakingRef = useRef(isSpeaking);
  const activeRef = useRef(isActive);
  const rafRef = useRef(null);
  /** Per-bar smoothed heights, so bars fall gracefully instead of snapping. */
  const heightsRef = useRef(new Float32Array(BAR_COUNT));

  // Keep refs in sync without restarting the animation loop on every render.
  spectrumRef.current = spectrum;
  speakingRef.current = isSpeaking;
  activeRef.current = isActive;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let width = 0;
    let cssHeight = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      cssHeight = rect.height;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = () => {
      const bins = spectrumRef.current;
      const barWidth = (width - BAR_GAP * (BAR_COUNT - 1)) / BAR_COUNT;
      const heights = heightsRef.current;

      ctx.clearRect(0, 0, width, cssHeight);

      for (let i = 0; i < BAR_COUNT; i += 1) {
        let target = 0;

        if (bins && bins.length && activeRef.current) {
          // Logarithmic bin mapping: bar i covers an exponentially wider slice
          // of the spectrum as i increases.
          const from = Math.floor((bins.length - 1) * ((i / BAR_COUNT) ** 2));
          const to = Math.max(
            from + 1,
            Math.floor((bins.length - 1) * (((i + 1) / BAR_COUNT) ** 2)),
          );
          let sum = 0;
          for (let b = from; b < to; b += 1) sum += bins[b];
          target = sum / (to - from) / 255;
        } else if (activeRef.current) {
          target = 0.02;
        }

        // Asymmetric smoothing: rise quickly (transients should be visible),
        // fall slowly (a decaying tail reads as "sound", not as flicker).
        const previous = heights[i];
        const factor = target > previous ? 0.55 : 0.12;
        heights[i] = previous + (target - previous) * factor;
      }

      const speaking = speakingRef.current;
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const magnitude = heights[i];
        const barHeight = Math.max(2, magnitude * cssHeight);
        const x = i * (barWidth + BAR_GAP);
        const y = (cssHeight - barHeight) / 2;

        if (!activeRef.current) {
          ctx.fillStyle = 'rgba(92, 109, 121, 0.35)';
        } else if (speaking) {
          // Brighter core, dimmer extremes — reads as an instrument rather
          // than a flat block of colour.
          const alpha = 0.35 + Math.min(0.65, magnitude * 1.6);
          ctx.fillStyle = `rgba(53, 224, 196, ${alpha})`;
        } else {
          ctx.fillStyle = 'rgba(53, 224, 196, 0.22)';
        }

        ctx.fillRect(x, y, Math.max(1, barWidth), barHeight);
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      className={clsx('w-full', className)}
      role="img"
      aria-label={
        isActive
          ? isSpeaking
            ? 'Live audio input, voice detected'
            : 'Live audio input, silent'
          : 'Audio input inactive'
      }
    />
  );
}

export default SignalRibbon;
