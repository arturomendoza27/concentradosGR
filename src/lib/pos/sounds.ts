"use client";

export type PosSound = "scan" | "sack" | "bulk" | "success" | "error";

const FILES: Record<PosSound, string> = {
  scan: "/sounds/scan.wav",
  sack: "/sounds/sack.wav",
  bulk: "/sounds/bulk.wav",
  success: "/sounds/success.wav",
  error: "/sounds/error.wav",
};

/**
 * Tiny Web Audio engine. Sounds are fetched and decoded once, then played with
 * AudioBufferSourceNode (low latency, works offline after the service worker caches them).
 */
class PosSounds {
  private context: AudioContext | null = null;
  private buffers = new Map<PosSound, AudioBuffer>();
  private loading: Promise<void> | null = null;
  enabled = true;

  private getContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.context) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.context = new Ctor();
    }
    return this.context;
  }

  preload(): Promise<void> {
    if (typeof window === "undefined") return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const context = this.getContext();
      if (!context) return;
      await Promise.all(
        (Object.keys(FILES) as PosSound[]).map(async (name) => {
          if (this.buffers.has(name)) return;
          try {
            const response = await fetch(FILES[name]);
            if (!response.ok) return;
            const data = await response.arrayBuffer();
            const buffer = await context.decodeAudioData(data);
            this.buffers.set(name, buffer);
          } catch {
            // A missing sound must never break the POS.
          }
        }),
      );
    })();
    return this.loading;
  }

  async play(name: PosSound, volume = 0.45): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.preload();
      const context = this.getContext();
      const buffer = this.buffers.get(name);
      if (!context || !buffer) return;
      if (context.state === "suspended") await context.resume();
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = volume;
      source.connect(gain).connect(context.destination);
      source.start();
    } catch {
      // Ignore audio errors (private mode, autoplay policies, etc.).
    }
  }
}

export const posSounds = new PosSounds();

export function haptic(pattern: number | number[] = 12): void {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Haptics are best-effort.
  }
}
