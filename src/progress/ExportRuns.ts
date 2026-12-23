import { decode } from './BestRun';

/** Runs and old tracks, of whatever terrain version: nothing else a device keeps (names, scores, settings) leaves it. */
const KEPT = /^sbx\.(best|tracks)\./;

/** Everything ridden that is kept in `storage`, as one JSON text, and how many runs are in it. */
export function runsFile(storage: Pick<Storage, 'length' | 'key' | 'getItem'>): { text: string; runs: number } {
  const kept: Record<string, string> = {};
  let runs = 0;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i), raw = k && KEPT.test(k) ? storage.getItem(k) : null;
    if (!k || !raw) continue;
    kept[k] = raw;
    if (k.startsWith('sbx.best.')) runs += decode(raw).length;
  }
  return { text: JSON.stringify({ file: 'sbx-ghosts', version: 1, kept }), runs };
}

/** Save the kept runs as a file in the browser's downloads. Returns how many (0: nothing kept, no file). */
export function exportRuns(): number {
  let file;
  try { file = runsFile(localStorage); } catch { return 0; } // no storage: nothing kept
  if (file.runs === 0) return 0;
  const url = URL.createObjectURL(new Blob([file.text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `snowboard-ghosts-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return file.runs;
}
