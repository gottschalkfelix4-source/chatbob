import { useLayoutEffect, useRef } from "react";

// Seamless noise shared by both layers of mist. Precompute it once so even
// the small player can draw without a GPU, a video file or a network request.
const N = 512;
let texture: Float32Array | undefined;
function clouds() {
  if (texture) return texture;
  const field = new Float32Array(N * N);
  let seed = 41;
  const smooth = (v: number) => v * v * (3 - 2 * v);
  for (let cells = 4, weight = 1; cells <= 256; cells *= 2, weight *= 0.56) {
    const grid = Float32Array.from({ length: cells * cells }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296 - 0.5;
    });
    for (let y = 0; y < N; y++) {
      const v = (y * cells) / N,
        j = Math.floor(v),
        a = j * cells,
        b = ((j + 1) % cells) * cells,
        dy = smooth(v - j);
      for (let x = 0; x < N; x++) {
        const u = (x * cells) / N,
          i = Math.floor(u),
          k = (i + 1) % cells,
          dx = smooth(u - i);
        const top = grid[a + i] * (1 - dx) + grid[a + k] * dx;
        const bottom = grid[b + i] * (1 - dx) + grid[b + k] * dx;
        field[y * N + x] += weight * (top + (bottom - top) * dy);
      }
    }
  }
  texture = field;
  return field;
}

function sphere(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const n = (canvas.width = canvas.height = canvas.clientWidth < 70 ? 72 : 384);
  const image = ctx.createImageData(n, n),
    pixels = image.data;
  const noise = clouds();
  // Project the visible hemisphere onto two curved, drifting cloud layers.
  const basis = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const x = (((i % n) + 0.5) * 2) / n - 1,
      y = ((Math.floor(i / n) + 0.5) * 2) / n - 1;
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const k = 4 * i;
    basis[k] = (x * 242) / (0.6 + z);
    basis[k + 1] = ((y - 0.13 * x) * 204) / (0.6 + z);
    basis[k + 2] = 0.5 + 0.49 * y + 0.08 * x - 0.16 * x * x + 0.1 * z;
    basis[k + 3] = (1 - z) ** 4 * 0.52;
    pixels[k + 3] = 255;
  }
  const stops = [
    [255, 255, 255],
    [240, 252, 255],
    [201, 239, 255],
    [128, 210, 255],
    [53, 171, 255],
    [16, 121, 255],
    [13, 81, 226],
    [27, 46, 177],
    [25, 32, 110],
  ];
  const palette = new Uint8ClampedArray(1024 * 3);
  for (let i = 0; i < 1024; i++) {
    const v = (i * 8) / 1024,
      a = Math.floor(v);
    for (let c = 0; c < 3; c++)
      palette[i * 3 + c] =
        stops[a][c] + (stops[a + 1][c] - stops[a][c]) * (v - a);
  }
  return (time: number, energy: number) => {
    const drift = time * 18,
      lift = 0.052 * Math.sin(time * 1.35) - 0.115 * energy;
    for (let k = 0; k < pixels.length; k += 4) {
      const x = basis[k],
        y = basis[k + 1],
        rim = basis[k + 3];
      const a = noise[((y + drift * 0.46) & 511) * N + ((x + drift) & 511)];
      const b =
        noise[
          ((y * 1.55 + a * 95 - drift) & 511) * N +
            ((x * 1.25 - drift * 0.72 + 137) & 511)
        ];
      const depth = basis[k + 2] + lift + 0.29 * a + 0.2 * b;
      const veil = Math.max(0, 1 - Math.abs(depth + 0.13 * a - 0.46) * 4.2);
      const ix =
        3 *
        Math.min(
          1023,
          Math.max(0, Math.floor((depth - 0.21 * veil - rim * 0.42) * 1024)),
        );
      pixels[k] = palette[ix] + rim * 80;
      pixels[k + 1] = palette[ix + 1] + rim * 59;
      pixels[k + 2] = palette[ix + 2] + rim * 36;
    }
    ctx.putImageData(image, 0, 0);
  };
}

// A short envelope for the current synthesized sentence. Never route the
// media element through Web Audio: visualization must not affect playback.
export async function speechEnvelope(context: AudioContext, blob: Blob) {
  if (blob.size > 3 * 1024 * 1024) return;
  const audio = await context.decodeAudioData(await blob.arrayBuffer());
  const samples = audio.getChannelData(0);
  const step = Math.ceil(audio.sampleRate / 30);
  const levels = new Float32Array(Math.ceil(samples.length / step));
  for (let i = 0; i < samples.length; i += step) {
    let power = 0;
    for (let j = i; j < Math.min(i + step, samples.length); j++)
      power += samples[j] ** 2;
    levels[i / step] = Math.min(1, Math.sqrt(power / step) * 6);
  }
  const rate = audio.sampleRate / step;
  return (seconds: number) => levels[Math.floor(seconds * rate)] || 0;
}

type Props = { state: string; level?: () => number };
export default function VoiceOrb(props: Props) {
  const node = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  useLayoutEffect(() => {
    const canvas = node.current!;
    const paint = sphere(canvas);
    if (!paint) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      last = 0,
      phase = 0,
      level = 0;
    const draw = (now: number) => {
      const { state, level: sample } = latest.current;
      const quiet = ["muted", "paused", "approval", "lost"].includes(state);
      const dt = Math.min(0.08, (now - last) / 1000);
      if (dt >= 0.028 || !last) {
        last = now;
        const target = quiet || motion.matches ? 0 : (sample?.() ?? 0);
        level +=
          (target - level) * (1 - Math.exp(-dt * (target > level ? 20 : 7)));
        const speed = quiet
          ? 0.25
          : state === "listen"
            ? 0.85
            : state === "speak"
              ? 1.5
              : 2.4;
        if (!motion.matches) phase += dt * (speed + level * 3.4);
        paint(phase, level);
        canvas.style.transform =
          "scale(" + (1 + 0.015 * Math.sin(phase * 1.8) + 0.093 * level) + ")";
      }
      if (!motion.matches) frame = requestAnimationFrame(draw);
    };
    const reset = () => {
      cancelAnimationFrame(frame);
      last = level = 0;
      if (!document.hidden) draw(performance.now());
    };
    motion.addEventListener("change", reset);
    document.addEventListener("visibilitychange", reset);
    reset();
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener("change", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, []);
  return (
    <span className="voiceOrb" data-state={props.state} aria-hidden="true">
      <canvas ref={node} />
    </span>
  );
}
