export type Point = { x: number; y: number };
export type Box = { left: number; right: number; top: number; bottom: number };
export const ORB_SIZE = 60;

// Persist only fractions of the viewport, never an address, field or transcript.
export function readOrbPosition(value: string | null): Point | null {
  try {
    const p = value && JSON.parse(value);
    if (
      p &&
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      p.x >= 0 &&
      p.x <= 1 &&
      p.y >= 0 &&
      p.y <= 1
    )
      return { x: p.x, y: p.y };
  } catch {
    // Invalid settings always return to the reserved strip.
  }
  return null;
}

export function constrainOrb(point: Point, frame: Box) {
  return {
    x: Math.max(frame.left, Math.min(point.x, frame.right - ORB_SIZE)),
    y: Math.max(frame.top, Math.min(point.y, frame.bottom - ORB_SIZE)),
  };
}

export function placeOrb(preference: Point, frame: Box, obstacles: Box[]): Point | null {
  const width = frame.right - frame.left - ORB_SIZE;
  const height = frame.bottom - frame.top - ORB_SIZE;
  if (width < 0 || height < 0) return null;
  const wanted = { x: frame.left + width * preference.x, y: frame.top + height * preference.y };
  const safe = ({ x, y }: Point) =>
    obstacles.every(
      (b) =>
        x >= b.right + 4 ||
        x + ORB_SIZE <= b.left - 4 ||
        y >= b.bottom + 4 ||
        y + ORB_SIZE <= b.top - 4,
    );
  if (safe(wanted)) return wanted;
  // Search the nearest free slot along either edge. Dense forms use the dock
  // outside the scrollable workspace instead of covering a control.
  let nearest: Point | null = null;
  let distance = Infinity;
  for (const x of [frame.left, wanted.x, frame.left + width]) {
    for (let d = 0; d < height + 24; d += 24) {
      for (const y of [wanted.y - d, wanted.y + d]) {
        const candidate = constrainOrb({ x, y }, frame);
        const delta = Math.hypot(candidate.x - wanted.x, candidate.y - wanted.y);
        if (delta < distance && safe(candidate)) {
          nearest = candidate;
          distance = delta;
        }
      }
      if (distance <= d) break;
    }
  }
  return nearest;
}
