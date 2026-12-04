/// <reference lib="webworker" />
import { simulate, type GrowthInput } from '../../core/sim-growth';

/** Runs the Monte Carlo off the main thread. One request in, one result out; `id` lets the page drop stale replies. */
self.onmessage = (e: MessageEvent<{ id: number; input: GrowthInput }>) => {
  const t0 = performance.now();
  const r = simulate(e.data.input);
  const ms = performance.now() - t0;
  const transfer = [...r.bands, ...r.samples, r.deterministic, r.contributed, r.finals].map((a) => a.buffer as ArrayBuffer);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id: e.data.id, result: r, ms }, transfer);
};
