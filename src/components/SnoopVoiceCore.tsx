import { useEffect, useRef, type RefObject } from "react";
import type { PcmPlayback } from "@/lib/voice/pcm-playback";
import type { CaptureHealth } from "@/lib/voice/audio-health";

export type VoicePhase =
  "idle" | "listening" | "working" | "speaking" | "paused" | "error" | "review";

// Sample the analyser levels directly, never the audio itself. No React render
// on a signal frame. Output follows scheduled playback, not packet arrivals.
export function SnoopVoiceCore({
  audio,
  phase,
}: {
  audio: RefObject<{ speaker: PcmPlayback; captureHealth: CaptureHealth } | null>;
  phase: VoicePhase;
}) {
  const meter = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = meter.current;
    if (!svg || (phase !== "listening" && phase !== "speaking")) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const bars = svg.querySelectorAll("rect");
    const levels = new Float32Array(5);
    let frame = 0,
      last = -Infinity;
    function draw(time: number) {
      frame = requestAnimationFrame(draw);
      if (time - last < 48 || document.hidden || !svg) return;
      last = time;
      const source = audio.current;
      const value = phase === "speaking" ? source?.speaker.level : source?.captureHealth.level;
      levels.copyWithin(1, 0, 4);
      levels[0] = Math.max(0, Math.min(1, value || 0));
      svg.style.setProperty("--voice-energy", levels[0].toFixed(2));
      bars.forEach((rect, index) => {
        const offset = Math.abs(index - 4);
        rect.style.transform =
          "scaleY(" + (0.13 + levels[offset] * (1 - 0.18 * offset)).toFixed(2) + ")";
      });
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (!reduce.matches && !document.hidden) frame = requestAnimationFrame(draw);
    }
    sync();
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      cancelAnimationFrame(frame);
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      svg.style.removeProperty("--voice-energy");
      bars.forEach((rect) => rect.style.removeProperty("transform"));
    };
  }, [phase, audio]);
  return (
    <span aria-hidden="true" className="snoop-voice-core">
      <svg viewBox="0 0 64 64" fill="none" ref={meter}>
        <circle cx="32" cy="32" r="30" stroke="currentColor" opacity=".22" />
        <circle
          cx="32"
          cy="32"
          r="28"
          stroke="currentColor"
          strokeDasharray=".6 3.065"
          strokeWidth="2.7"
          opacity=".64"
        />
        <circle
          className="snoop-voice-orbit"
          cx="32"
          cy="32"
          r="30"
          pathLength="100"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="22 3 2 23 22 3 2 23"
        />
        <circle
          className="snoop-voice-orbit"
          cx="32"
          cy="32"
          r="25"
          pathLength="100"
          stroke="#f6cc78"
          strokeDasharray="7 18 2 23 7 18 2 23"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="32" cy="32" r="21.5" stroke="currentColor" opacity=".65" />
        <circle
          className="snoop-voice-energy"
          cx="32"
          cy="32"
          r="17"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <g fill="#eaffff">
          {Array.from({ length: 9 }, (_, index) => (
            <rect key={index} x={19 + index * 3} y="21" width="2" height="22" rx="1" />
          ))}
        </g>
      </svg>
    </span>
  );
}
