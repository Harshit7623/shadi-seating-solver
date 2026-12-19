export const CHAOS_CAPS: ReadonlyArray<number | null> = [0, 10, 20, 50, null];

export function chaosCapLabel(cap: number | null): string {
  return cap === null ? "Unlimited" : String(cap);
}

export function recoveryChaosCap(cap: number | null): number | null {
  if (cap === null) return 20;
  if (cap < 20) return 20;
  if (cap < 50) return 50;
  return null;
}
