// Scene rules ported from upstream-backend/src/routes/dashboard/{sceneDelta,sceneUpdate}.ts.
import {
  BOARD_DEFAULT_STYLE_KEY,
  normalizeDefaultElementStyle,
} from "../frontend/src/utils/defaultElementStyle";

export type SceneElement = Record<string, unknown> & { id: string };
export type SceneMove = [id: string, after: string | null];
export type SceneChanges = {
  upserts: SceneElement[];
  removedIds: string[];
  moves?: SceneMove[];
};
export type ScenePatch = SceneChanges & {
  baseVersion: number;
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  check?: { count: number; versions: number };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

export const isScenePatch = (value: unknown): value is ScenePatch => {
  if (!isRecord(value)) return false;
  const { baseVersion, upserts, removedIds, moves, check } = value;
  return (
    Number.isInteger(baseVersion) &&
    Array.isArray(upserts) &&
    upserts.every((element) => isRecord(element) && isId(element.id)) &&
    Array.isArray(removedIds) &&
    removedIds.every(isId) &&
    (moves === undefined ||
      (Array.isArray(moves) &&
        moves.every(
          (move) =>
            Array.isArray(move) &&
            move.length === 2 &&
            isId(move[0]) &&
            (move[1] === null || isId(move[1])),
        ))) &&
    (check === undefined ||
      (isRecord(check) &&
        Number.isInteger(check.count) &&
        typeof check.versions === "number"))
  );
};

const indexById = (
  elements: readonly SceneElement[],
): Map<string, SceneElement> | null => {
  const byId = new Map<string, SceneElement>();
  for (const element of elements) {
    if (!isId(element?.id) || byId.has(element.id)) return null;
    byId.set(element.id, element);
  }
  return byId;
};

const applyMoves = (
  elements: ReadonlyMap<string, SceneElement>,
  moves: readonly SceneMove[],
): SceneElement[] | null => {
  const moving = new Set(moves.map(([id]) => id));
  if (moving.size !== moves.length) return null;
  const next = new Map<string | null, string | null>();
  let tail: string | null = null;
  for (const id of elements.keys()) {
    if (moving.has(id)) continue;
    next.set(tail, id);
    tail = id;
  }
  next.set(tail, null);
  for (const [id, after] of moves) {
    const following = next.get(after);
    if (!elements.has(id) || following === undefined) return null;
    next.set(id, following);
    next.set(after, id);
  }
  const ordered: SceneElement[] = [];
  for (let id = next.get(null); id; id = next.get(id)) {
    ordered.push(elements.get(id)!);
  }
  return ordered;
};

const matchesCheck = (
  elements: readonly SceneElement[],
  check: ScenePatch["check"],
): boolean => {
  if (!check) return true;
  const versions = elements.reduce(
    (sum, { version }) => (typeof version === "number" ? sum + version : sum),
    0,
  );
  return elements.length === check.count && versions === check.versions;
};

/** The patched elements, or null when the patch does not fit the saved scene. */
export const applyScenePatch = (
  base: readonly SceneElement[],
  { upserts, removedIds, moves, check }: ScenePatch,
): SceneElement[] | null => {
  const merged = indexById(base);
  const changed = indexById(upserts);
  if (!merged || !changed) return null;
  for (const id of removedIds) {
    if (changed.has(id) || !merged.delete(id)) return null;
  }
  for (const [id, element] of changed) merged.set(id, element);
  const elements = moves?.length
    ? applyMoves(merged, moves)
    : [...merged.values()];
  return elements && matchesCheck(elements, check) ? elements : null;
};

/**
 * A restored scene must win over the copies peers hold, so every element gets a
 * newer version and elements missing from it become deletion tombstones.
 */
export const buildRestoredElements = (
  restored: readonly SceneElement[],
  current: readonly SceneElement[],
): SceneElement[] => {
  const version =
    [...restored, ...current].reduce(
      (highest, element) =>
        typeof element.version === "number"
          ? Math.max(highest, element.version)
          : highest,
      0,
    ) + 1;
  const updated = Date.now();
  const supersede = (element: SceneElement) => ({
    ...element,
    version,
    versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
    updated,
  });
  const restoredIds = new Set(restored.map(({ id }) => id));
  return [
    ...restored.map(supersede),
    ...current
      .filter(({ id }) => !restoredIds.has(id))
      .map((element) => ({ ...supersede(element), isDeleted: true })),
  ];
};

/** Null clears a default style; anything else must be entirely valid. */
export const isDefaultElementStyle = (value: unknown): boolean =>
  value === null ||
  (isRecord(value) &&
    Object.keys(normalizeDefaultElementStyle(value) ?? {}).length ===
      Object.keys(value).length &&
    Object.keys(value).length > 0);

/**
 * The board's default style changes only through a save that names it: omitting
 * the key keeps the stored value and null clears it. A history restore passes
 * `keepCurrent` because it must not roll back a board setting.
 */
export const carryBoardDefaultStyle = (
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
  keepCurrent = false,
): Record<string, unknown> => {
  const { [BOARD_DEFAULT_STYLE_KEY]: named, ...appState } = incoming;
  const style =
    keepCurrent || !(BOARD_DEFAULT_STYLE_KEY in incoming)
      ? current[BOARD_DEFAULT_STYLE_KEY]
      : named;
  return style ? { ...appState, [BOARD_DEFAULT_STYLE_KEY]: style } : appState;
};

export const hasValidBoardDefaultStyle = (
  appState: Record<string, unknown>,
): boolean =>
  !(BOARD_DEFAULT_STYLE_KEY in appState) ||
  isDefaultElementStyle(appState[BOARD_DEFAULT_STYLE_KEY]);
