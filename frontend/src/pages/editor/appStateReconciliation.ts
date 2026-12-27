import { restoreAppState } from "@excalidraw/excalidraw";
import type { SceneBase } from "./sceneBase";

// Only share drawing settings. Sites owns gridStep and theme via account
// preferences, and passes the preferred language as `langCode`, not scene data.
const RECONCILED_APP_STATE_KEYS = [
  "viewBackgroundColor",
  "gridSize",
  "gridModeEnabled",
] as const;

type AppStateRecord = Record<string, unknown>;

const isPlainObject = (value: unknown): value is AppStateRecord =>
  Object.prototype.toString.call(value) === "[object Object]";

const getCanonicalSceneAppState = (appState: AppStateRecord) => {
  const sceneSettings = Object.fromEntries(
    RECONCILED_APP_STATE_KEYS.map((key) => [key, appState[key] ?? undefined]),
  );
  const { viewBackgroundColor, gridSize, gridModeEnabled } = restoreAppState(
    sceneSettings,
    null,
  );
  return { viewBackgroundColor, gridSize, gridModeEnabled };
};

/**
 * Settings to apply from a newer saved scene. Upstream lets the saved scene
 * win; Sites keeps a setting changed locally since `base`, the last scene both
 * sides agreed on, so an unsaved background or grid edit is not undone.
 * Without usable remote settings, nothing changes.
 */
export const mergeRemoteAppState = (
  base: SceneBase | null | undefined,
  local: AppStateRecord,
  remote: unknown,
): AppStateRecord => {
  if (!isPlainObject(remote)) return {};
  const localState = getCanonicalSceneAppState(local);
  const remoteState = getCanonicalSceneAppState(remote);
  const baseState = base
    ? getCanonicalSceneAppState(JSON.parse(base.appState))
    : localState;
  return Object.fromEntries(
    RECONCILED_APP_STATE_KEYS.filter(
      (key) =>
        localState[key] === baseState[key] &&
        localState[key] !== remoteState[key],
    ).map((key) => [key, remoteState[key]]),
  );
};
