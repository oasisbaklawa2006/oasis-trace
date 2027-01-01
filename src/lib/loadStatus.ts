/** What the screen is still reading, and what it could not read, so nobody takes a blank for a zero. */
export interface LoadStatus { pending: number; failed: number }

let pending = 0;
const failed = new Set<string>();
const listeners = new Set<(status: LoadStatus) => void>();
const snapshot = (): LoadStatus => ({ pending, failed: failed.size });
const emit = () => { listeners.forEach((listener) => { listener(snapshot()); }); };

export function startRead(): void {
  pending += 1;
  emit();
}

export function endRead(table: string, ok: boolean): void {
  pending = Math.max(0, pending - 1);
  if (ok) failed.delete(table);
  else failed.add(table);
  emit();
}

/** A new screen starts clean; its own reads report again. */
export function clearLoadFailures(): void {
  failed.clear();
  emit();
}

export function subscribeLoad(listener: (status: LoadStatus) => void): () => void {
  listeners.add(listener);
  listener(snapshot());
  return () => { listeners.delete(listener); };
}
