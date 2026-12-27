import { getDrawing } from "../api";
import { accountDrawingKey, getDrawingCacheUserId } from "./authSession";

type PendingDrawing = {
  request: ReturnType<typeof getDrawing>;
  controller: AbortController;
  speculative: boolean;
};

const STARTUP_PREFETCH_TTL_MS = 30_000;

const pendingDrawings = new Map<string, PendingDrawing>();
let generation = 0;

const requestDrawing = (
  id: string,
  signal?: AbortSignal,
  speculative = false,
) => {
  const started = generation;
  return getDrawing(id, {
    omitPreview: true,
    signal,
    ...(speculative ? { speculative } : {}),
  }).then((drawing) => {
    signal?.throwIfAborted();
    if (started !== generation) {
      throw new DOMException("The drawing session changed", "AbortError");
    }
    return drawing;
  });
};

export const loadDrawing = (id: string) => {
  const key = accountDrawingKey(id);
  const pending = pendingDrawings.get(key);
  if (!pending) return requestDrawing(id);
  if (!pending.speculative) return pending.request;
  pendingDrawings.delete(key);
  return pending.request.catch(() => requestDrawing(id));
};

// A card click can hand an in-flight request to the editor. Completed
// responses are removed so each subsequent open checks access again.
export const prefetchDrawing = (id: string, speculative = false) => {
  // Requests are held per account, so nothing is prefetched before sign-in.
  if (!getDrawingCacheUserId()) return;
  const key = accountDrawingKey(id);
  if (pendingDrawings.has(key)) return;
  const controller = new AbortController();
  const release = () => {
    if (pendingDrawings.get(key)?.controller === controller) {
      pendingDrawings.delete(key);
    }
  };
  const request = requestDrawing(id, controller.signal, speculative);
  pendingDrawings.set(key, { request, controller, speculative });
  request.then(() => {
    if (!speculative) release();
    else window.setTimeout(release, STARTUP_PREFETCH_TTL_MS);
  }, release);
};

export const invalidatePrefetchedDrawing = (id: string) => {
  const key = accountDrawingKey(id);
  pendingDrawings.get(key)?.controller.abort();
  pendingDrawings.delete(key);
};

export const clearDrawingPrefetchCache = () => {
  generation++;
  for (const { controller } of pendingDrawings.values()) controller.abort();
  pendingDrawings.clear();
};
