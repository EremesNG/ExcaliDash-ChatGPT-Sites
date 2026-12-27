import React, { useLayoutEffect, useState } from "react";
import ShallowRenderer from "react-test-renderer/shallow";
import { Editor } from "../src/pages/Editor";
import { restoreAppState } from "@excalidraw/excalidraw";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/api";
import { reloadAndReconcile } from "../src/pages/editor/reconcileSave";
import { createLocalEdits } from "../src/pages/editor/localEdits";
import { createSceneBase } from "../src/pages/editor/sceneBase";
import { useEditorPersistence } from "../src/pages/editor/useEditorPersistence";
import { useEditorSceneLoader } from "../src/pages/editor/useEditorSceneLoader";
import { useEditorCollaboration } from "../src/pages/editor/useEditorCollaboration";
import { api as pollingClient } from "../src/api/client";
import { reconcileElements } from "../src/utils/sync";
import { bumpAuthSessionGeneration } from "../src/utils/authSession";
const { route } = vi.hoisted(() => ({ route: { id: "drawing" } }));
vi.mock("react-router-dom", () => ({
  useParams: () => route,
  useNavigate: vi.fn(),
  useLocation: vi.fn(),
}));
vi.mock("@excalidraw/excalidraw", async () => ({
  ...(await (await import("./helpers/excalidrawRestore")).loadExcalidrawRestore()),
  exportScene: vi.fn(),
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER" },
}));
vi.mock("../src/api/client", () => ({
  api: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("../src/api", () => ({
  getDrawing: vi.fn(),
  saveDrawing: vi.fn(),
  // Scene patches are covered against the Worker in adapter.integration.mjs.
  isScenePatchSupported: vi.fn(() => false),
  patchDrawingScene: vi.fn(),
  classifyScenePatchError: vi.fn(),
  isAxiosError: (error: any) => Boolean(error.response),
}));
vi.mock("../src/utils/imageCompression", () => ({
  compressExcalidrawFiles: vi.fn(async (files) => ({ files, changed: false })),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const ref = <T,>(current: T) => ({ current });
const element = (id: string, version = 1, extra = {}) => ({
  id,
  type: "rectangle",
  version,
  versionNonce: version,
  updated: version,
  ...extra,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};
const appState = { viewBackgroundColor: "#ffffff" };
let renderer: ReactTestRenderer | undefined;
const makeHarness = (initial = [element("local")]) => {
  let live: any[] = initial;
  const editor = {
    getSceneElementsIncludingDeleted: () => live,
    getFiles: () => ({}),
    getAppState: () => appState,
    addFiles: vi.fn(),
    updateScene: vi.fn(({ elements }) => {
      live = elements;
    }),
  };
  const refs = {
    localEdits: createLocalEdits(),
    sceneBase: ref(createSceneBase(1, initial, appState, {})),
    currentDrawingVersion: ref<number | null>(1),
    debouncedSave: ref(null),
    excalidrawAPI: ref<any>(editor),
    isSyncing: ref(false),
    isUnmounting: ref(false),
    localSceneRevision: ref(1),
    savedSceneRevision: ref(0),
    lastPersistedElements: ref<readonly any[]>(initial),
    lastPersistedFiles: ref({}),
    lastSyncedFiles: ref({}),
    latestAppState: ref(appState),
    latestElements: ref<readonly any[]>(initial),
    latestFiles: ref<any>({}),
    saveQueue: ref(Promise.resolve()),
    socket: ref<any>(null),
    suspiciousBlankLoad: ref(false),
    uploadedRefs: ref({}),
  };
  let persistence!: ReturnType<typeof useEditorPersistence>;
  function Harness({
    drawingId = "drawing",
    canEdit = true,
  }: {
    drawingId?: string;
    canEdit?: boolean;
  }) {
    const nextPersistence = useEditorPersistence({
      drawingId,
      canEdit,
      refs,
      user: null,
      normalizeImageElementStatus: (elements = []) => elements,
      resolveSafeSnapshot: (snapshot = []) => ({
        snapshot,
        prevented: false,
        staleEmptySnapshot: false,
        staleNonRenderableSnapshot: false,
      }),
    });
    useLayoutEffect(() => {
      persistence = nextPersistence;
    });
    return null;
  }
  return {
    refs,
    editor,
    Harness,
    setLive: (elements: any[], localEdit = true) => {
      live = elements;
      refs.latestElements.current = elements;
      if (localEdit) refs.localSceneRevision.current++;
    },
    attachSocket: (socket: unknown) => {
      refs.socket.current = socket;
    },
    get persistence() {
      return persistence;
    },
  };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(api.saveDrawing).mockResolvedValue({ version: 2 } as never);
});
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const mount = async (Harness: React.ComponentType) => {
  await act(async () => {
    renderer = create(<Harness />);
  });
};
const stubCollaborationGlobals = () => {
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    location: { origin: "http://localhost" },
    setTimeout, clearTimeout,
  }));
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
    setTimeout(() => run(Date.now()), 16),
  );
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
};
const me = { id: "same-user", name: "User", initials: "U", color: "red" };
function CollaborationSession({ h }: { h: ReturnType<typeof makeHarness> }) {
  const { socketRef } = useEditorCollaboration({
    drawingId: "drawing", me, isReady: true,
    excalidrawAPI: h.refs.excalidrawAPI,
    latestElementsRef: h.refs.latestElements,
    latestFilesRef: h.refs.latestFiles,
    lastSyncedFilesRef: h.refs.lastSyncedFiles,
    lastSyncedElementOrderRef: React.useRef(null),
    recordElementVersion: React.useCallback(() => {}, []),
    onAccessDenied: React.useCallback(() => {}, []),
    currentDrawingVersionRef: h.refs.currentDrawingVersion,
    latestAppStateRef: h.refs.latestAppState,
    sceneBaseRef: h.refs.sceneBase,
    localEdits: h.refs.localEdits,
  });
  React.useLayoutEffect(() => {
    h.attachSocket(socketRef.current);
  });
  return <h.Harness />;
}
const makeLoader = (h: ReturnType<typeof makeHarness>): Parameters<typeof useEditorSceneLoader>[0] => ({
  id: "drawing",
  user: null,
  isReady: false,
  canEdit: true,
  debouncedSaveLibrary: vi.fn(),
  location: { pathname: "/editor/drawing", hash: "", search: "" },
  navigate: vi.fn(),
  refs: {
    ...h.refs,
    elementVersionMap: ref(new Map()),
    initialSceneElements: ref([]),
    lastSyncedElementOrder: ref(null),
    hasSceneChangesSinceLoad: ref(false),
    isBootstrappingScene: ref(true),
    hasHydratedInitialScene: ref(false),
  },
  setAccessLevel: vi.fn(),
  setDrawingName: vi.fn(),
  setIsReady: vi.fn(),
  setIsSceneLoading: vi.fn(),
  setLoadError: vi.fn(),
  recordElementVersion: vi.fn(),
  normalizeImageElementStatus: (elements = []) => elements,
  setInitialData: (scene) => {
    if (!scene) return;
    const restored = restoreAppState(scene.appState, null);
    h.editor.getAppState = () => restored;
    h.refs.excalidrawAPI.current = h.editor;
  },
});
// The Worker as two tabs see it: CAS saves, and polling for events and version.
const makeServer = (initial: any) => {
  const state = {
    scene: structuredClone({ version: 1, files: {}, accessLevel: "owner", ...initial }),
    events: [] as any[],
    commits: [] as Array<[number | undefined, number]>,
    beforeAck: undefined as Promise<unknown> | undefined,
  };
  vi.mocked(api.getDrawing).mockImplementation(
    async () => structuredClone(state.scene) as never,
  );
  vi.mocked(pollingClient.get).mockImplementation(async () => ({
    data: { events: structuredClone(state.events), version: state.scene.version },
  }));
  vi.mocked(api.saveDrawing).mockImplementation(async (_id, write, options) => {
    if (write.version !== state.scene.version) {
      state.commits.push([write.version, 409]);
      throw { response: { status: 409, data: { currentVersion: state.scene.version } } };
    }
    state.commits.push([write.version, 200]);
    const version = state.scene.version + 1;
    state.scene = structuredClone({
      ...state.scene, version, elements: write.elements, appState: write.appState,
    });
    state.events.push({
      id: version, sessionId: options?.socketId ?? "server", event: "scene-saved",
      payload: { version }, createdAt: Date.now(),
    });
    await state.beforeAck;
    return { version } as never;
  });
  return state;
};
const openTab = (elements: any[], initial: Record<string, unknown>) => {
  const h = makeHarness(elements);
  const local = { ...initial };
  h.refs.sceneBase.current = createSceneBase(1, elements, initial, {});
  h.editor.getAppState = () => local as never;
  h.editor.updateScene.mockImplementation((scene: any) => {
    if (scene.elements) h.setLive(scene.elements, false);
    Object.assign(local, scene.appState);
  });
  const save = () => h.persistence.debouncedSave(
    "drawing", h.editor.getSceneElementsIncludingDeleted(), local, {},
  );
  return Object.assign(h, { local, save });
};
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("collaborative saves on the Sites transport", () => {
  const canvas = { viewBackgroundColor: "#ffffff", gridSize: 20, gridModeEnabled: false };

  it("keeps changes made while its own save is still unacknowledged", async () => {
    stubCollaborationGlobals();
    const original = element("local", 1, { x: 0 });
    const edited = { ...original, x: 100 };
    const server = makeServer({ elements: [original], appState: canvas });
    const ack = deferred<void>();
    server.beforeAck = ack.promise;
    const h = openTab([original], canvas);
    await mount(() => <CollaborationSession h={h} />);
    await tick(50);

    h.local.gridModeEnabled = true;
    h.save();
    await tick(1100);
    expect(server.scene).toMatchObject({ version: 2, appState: { gridModeEnabled: true } });

    h.local.gridModeEnabled = false;
    h.setLive([edited]);
    h.save();
    await tick(6000);
    expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([edited]);
    expect(h.local.gridModeEnabled).toBe(false);

    server.beforeAck = undefined;
    ack.resolve();
    await tick(100);
    await act(async () => { await h.refs.saveQueue.current; });
    expect(server.commits).toEqual([[1, 200], [2, 200]]);
    expect(server.scene.elements).toEqual([edited]);
    expect(server.scene.appState).toMatchObject({ gridModeEnabled: false });
    expect(h.refs.savedSceneRevision.current).toBe(h.refs.localSceneRevision.current);
  });

  it("applies settings a peer reset to their defaults, and keeps them on the next save", async () => {
    stubCollaborationGlobals();
    const rectangle = element("initial");
    const custom = { viewBackgroundColor: "#ff0000", gridSize: 40, gridModeEnabled: true };
    const server = makeServer({ elements: [rectangle], appState: custom });
    const h = openTab([rectangle], custom);
    await mount(() => <CollaborationSession h={h} />);
    await tick(50);
    // What restoring an old version with no stored settings leaves behind.
    server.scene = { ...server.scene, version: 2, appState: {} };
    await tick(6000);
    expect(h.local).toMatchObject(canvas);

    h.setLive([rectangle, element("next")]);
    h.save();
    await tick(2000);
    expect(server.scene).toMatchObject({ version: 3, appState: { viewBackgroundColor: "#ffffff", gridSize: 20 } });
  });

  it("converges two tabs that changed different settings and shapes at once", async () => {
    stubCollaborationGlobals();
    const rectangle = element("initial");
    const ellipse = element("from-b", 1, { type: "ellipse" });
    const diamond = element("from-a", 1, { type: "diamond" });
    const server = makeServer({ elements: [rectangle], appState: canvas });
    const a = openTab([rectangle], { ...canvas, gridStep: 5 });
    const b = openTab([rectangle], { ...canvas, gridStep: 8 });
    await mount(() => <><CollaborationSession h={a} /><CollaborationSession h={b} /></>);
    await tick(50);

    a.local.viewBackgroundColor = "#fffce8";
    a.setLive([rectangle, diamond]);
    a.save();
    Object.assign(b.local, { gridModeEnabled: true, gridSize: 40 });
    b.setLive([rectangle, ellipse]);
    b.save();
    await tick(15_000);

    const settled = { viewBackgroundColor: "#fffce8", gridModeEnabled: true, gridSize: 40 };
    expect(server.commits.filter(([, status]) => status === 200)).toHaveLength(2);
    expect(server.scene.appState).toMatchObject(settled);
    expect(server.scene.elements).toHaveLength(3);
    for (const [tab, gridStep] of [[a, 5], [b, 8]] as const) {
      expect(tab.local).toMatchObject({ ...settled, gridStep });
      expect(tab.editor.getSceneElementsIncludingDeleted()).toHaveLength(3);
      expect(tab.editor.getSceneElementsIncludingDeleted()).toEqual(
        expect.arrayContaining([rectangle, ellipse, diamond]),
      );
    }
  });
});
describe("conflict reconciliation", () => {
  it.each([
    { kind: "missing", remote: undefined },
    { kind: "null", remote: null },
    { kind: "primitive", remote: "invalid" },
    { kind: "array", remote: [] },
    { kind: "non-plain object", remote: new Date(0) },
  ])(
    "leaves the local settings unchanged for $kind remote appState",
    async ({ remote }) => {
      const h = makeHarness();
      const local = { viewBackgroundColor: "#ff0000", gridModeEnabled: true };
      h.editor.getAppState = () => local;
      vi.mocked(api.getDrawing).mockResolvedValueOnce({
        version: 2,
        elements: [element("local")],
        files: {},
        appState: remote,
      } as never);

      const merged = await reloadAndReconcile(
        h.refs, "drawing", [element("local")], {},
      );

      expect(merged?.appState).toEqual(local);
    },
  );
  it.each([
    ["stickynote", "baseHeight", 100, 140],
    ["text", "baseFontSize", 20, 28],
  ])(
    "preserves a live %s %s edit made during a conflict reload",
    async (type, field, before, after) => {
      const original = element("local", 1, { type, [field]: before });
      const edited = { ...original, [field]: after };
      const h = makeHarness([original]);
      const response = deferred<any>();
      vi.mocked(api.getDrawing).mockReturnValueOnce(response.promise);
      const read = reloadAndReconcile(h.refs, "drawing", [original], {});
      h.setLive([edited]);
      response.resolve({ version: 2, elements: [original], files: {} });
      expect((await read)!.elements).toEqual([edited]);
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([edited]);
    },
  );
  it("keeps edits and peer additions received while the HTTP read is pending", async () => {
    const h = makeHarness();
    const response = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValue(response.promise);
    const reconciling = reloadAndReconcile(
      h.refs,
      "drawing",
      [element("local")],
      {},
    );
    h.setLive([element("local", 3), element("arrived-during-read")]);
    response.resolve({ version: 4, elements: [element("remote")], files: {} });
    const merged = await reconciling;
    expect(merged!.elements).toEqual(
      expect.arrayContaining([
        element("local", 3),
        element("arrived-during-read"),
        element("remote"),
      ]),
    );
    expect(h.refs.latestElements.current).toEqual(merged!.elements);
  });
  it("takes the saved copy of an element without unsaved changes even when revision metadata is unchanged", async () => {
    const original = element("local", 1, { x: 0 });
    const h = makeHarness([original]);
    const saved = element("local", 1, { x: 100 });
    vi.mocked(api.getDrawing).mockResolvedValueOnce({ version: 2, elements: [saved], files: {} } as never);
    expect((await reloadAndReconcile(h.refs, "drawing", [original], {}))!.elements).toEqual([saved]);
  });
  it("keeps the canvas when a slow read finishes after newer saves were applied", async () => {
    const at = (x: number) => element("local", 1, { x });
    const h = makeHarness([at(0)]);
    const slow = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValueOnce(slow.promise);
    const read = reloadAndReconcile(h.refs, "drawing", [at(0)], {});
    h.setLive([at(200)], false);
    const newer = createSceneBase(3, [at(200)], appState, {});
    h.refs.sceneBase.current = newer;
    h.refs.currentDrawingVersion.current = 3;
    slow.resolve({ version: 2, elements: [at(100)], files: {}, appState: { viewBackgroundColor: "#ff0000" } });
    expect(await read).toMatchObject({ elements: [at(200)], appState });
    expect(h.refs.currentDrawingVersion.current).toBe(3);
    expect(h.refs.sceneBase.current).toBe(newer);
    expect(h.editor.updateScene).not.toHaveBeenCalled();
  });
  it("keeps an unsaved return to a value a peer had set before this tab's last save", () => {
    const at = (x: number) => element("local", 1, { x });
    const { localEdits } = makeHarness([at(0)]).refs;
    localEdits.paintedFromPeer([at(100)]);
    localEdits.startSave(2, [at(150)])();
    const base = createSceneBase(3, [at(150)], appState, {});
    expect(localEdits.isUnsaved(base, at(100), at(150))).toBe(true);
  });
  it("no longer treats an element as its own once it adopts the saved copy", async () => {
    const at = (x: number) => element("local", 1, { x });
    const h = makeHarness([at(0)]);
    h.refs.localEdits.recordSent([at(50)]);
    vi.mocked(api.getDrawing).mockResolvedValueOnce({ version: 2, elements: [at(100)], files: {} } as never);
    await reloadAndReconcile(h.refs, "drawing", [at(0)], {});
    expect(h.refs.localEdits.isUnsaved(h.refs.sceneBase.current, at(100), at(50))).toBe(false);
  });
  it("keeps a change undone after a save that was committed without an answer", async () => {
    stubCollaborationGlobals();
    const at = (x: number) => element("local", 1, { x });
    const h = makeHarness([at(0)]);
    await act(async () => {
      renderer = create(<h.Harness />);
    });
    vi.mocked(api.saveDrawing).mockRejectedValueOnce({ request: {} });
    const save = () =>
      act(async () => h.persistence.enqueueSceneSave("drawing", h.editor.getSceneElementsIncludingDeleted(), appState));
    h.setLive([at(50)]);
    await save();
    h.setLive([at(0)]);
    vi.mocked(api.getDrawing).mockResolvedValueOnce({ version: 2, elements: [at(50)], files: {} } as never);
    expect((await reloadAndReconcile(h.refs, "drawing", [at(0)], {}))!.elements).toEqual([at(0)]);
  });
  it("preserves live geometry changed during an HTTP read even when revision metadata is unchanged", async () => {
    const original = element("local", 1, { x: 0 });
    const h = makeHarness([original]);
    const response = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValue(response.promise);
    const read = reloadAndReconcile(h.refs, "drawing", [original], {});
    const moved = element("local", 1, { x: 100 });
    h.setLive([moved]);
    response.resolve({ version: 2, elements: [original], files: {} });
    expect((await read)!.elements).toEqual([moved]);
  });
  it("keeps a newer deletion tombstone over an old HTTP response", async () => {
    const h = makeHarness();
    vi.mocked(api.getDrawing).mockImplementation(async () => {
      h.setLive([element("local", 3, { isDeleted: true })]);
      return {
        version: 4,
        elements: [element("local", 2)],
        files: {},
      } as never;
    });
    expect(
      (await reloadAndReconcile(h.refs, "drawing", [element("local")], {}))!
        .elements,
    ).toEqual([element("local", 3, { isDeleted: true })]);
  });
});
describe("serialized saves", () => {
  it("asks the server when a change is undone after an unanswered save", async () => {
    stubCollaborationGlobals();
    vi.mocked(api.isScenePatchSupported).mockReturnValue(true);
    vi.mocked(api.classifyScenePatchError).mockReturnValue(null);
    vi.mocked(api.patchDrawingScene)
      .mockRejectedValueOnce({ request: {} })
      .mockResolvedValue({ version: 2 } as never);
    const h = makeHarness([element("local"), element("other")]);
    await act(async () => {
      renderer = create(<h.Harness />);
    });
    const save = () =>
      act(async () => h.persistence.enqueueSceneSave("drawing", h.editor.getSceneElementsIncludingDeleted(), appState));
    h.setLive([element("local", 1, { x: 50 }), element("other")]);
    await save();
    h.setLive([element("local"), element("other")]);
    await save();
    expect(vi.mocked(api.patchDrawingScene).mock.calls.map(([, { baseVersion, upserts }]) => [baseVersion, upserts.length]))
      .toEqual([[1, 1], [1, 0]]);
    vi.mocked(api.isScenePatchSupported).mockReturnValue(false);
  });
  it.each([
    ["never falls back to a full save after the account changed", true, 0],
    ["finishes a rejected delta with a full save after leaving the editor", false, 1],
  ])("%s", async (_name, switchAccount, fullSaves) => {
    vi.mocked(api.isScenePatchSupported).mockReturnValue(true);
    vi.mocked(api.classifyScenePatchError).mockReturnValue("rejected");
    const patch = deferred<never>();
    vi.mocked(api.patchDrawingScene).mockReturnValueOnce(patch.promise);
    const h = makeHarness([element("local"), element("other")]);
    await act(async () => {
      renderer = create(<h.Harness />);
    });
    h.setLive([element("local", 2), element("other")]);
    let save!: Promise<unknown>;
    await act(async () => {
      save = h.persistence.enqueueSceneSave("drawing", h.editor.getSceneElementsIncludingDeleted(), appState);
    });
    expect(api.patchDrawingScene).toHaveBeenCalledTimes(1);
    await act(async () => renderer?.unmount());
    renderer = undefined;
    if (switchAccount) bumpAuthSessionGeneration();
    await act(async () => {
      patch.reject({ response: { status: 409, data: { code: "DELTA_MISMATCH" } } });
      await save;
    });
    expect(api.saveDrawing).toHaveBeenCalledTimes(fullSaves);
    vi.mocked(api.isScenePatchSupported).mockReturnValue(false);
  });
  it("sends nothing when the scene already matches the confirmed version", async () => {
    vi.mocked(api.isScenePatchSupported).mockReturnValue(true);
    vi.mocked(api.patchDrawingScene).mockResolvedValue({ version: 2 } as never);
    const h = makeHarness([element("local"), element("other")]);
    await act(async () => {
      renderer = create(<h.Harness />);
    });
    const save = () =>
      h.persistence.enqueueSceneSave("drawing", h.editor.getSceneElementsIncludingDeleted(), appState);
    await act(async () => save());
    expect(api.patchDrawingScene).not.toHaveBeenCalled();
    expect(api.saveDrawing).not.toHaveBeenCalled();
    expect(h.refs.currentDrawingVersion.current).toBe(1);
    expect(h.refs.savedSceneRevision.current).toBe(h.refs.localSceneRevision.current);

    h.setLive([element("local", 2), element("other")]);
    await act(async () => save());
    expect(api.patchDrawingScene).toHaveBeenCalledTimes(1);
    expect(h.refs.currentDrawingVersion.current).toBe(2);
    vi.mocked(api.isScenePatchSupported).mockReturnValue(false);
  });
  it.each([
    ["empty", {}, "#ffffff", 20],
    ["partially sparse", { gridSize: 40 }, "#ffffff", 40],
    [
      "explicit",
      { viewBackgroundColor: "#00ff00", gridSize: 40, gridModeEnabled: false },
      "#00ff00",
      40,
    ],
  ])("preserves remote settings from the %s snapshot and the local grid toggle on retry", async (_label, remote, background, gridSize) => {
    const h = makeHarness();
    const base = { viewBackgroundColor: "#ff0000", gridSize: 30, gridModeEnabled: false };
    const local = { ...base, gridModeEnabled: true };
    h.refs.sceneBase.current = createSceneBase(1, [element("local")], base, {});
    h.editor.getAppState = () => local;
    await mount(h.Harness);
    vi.mocked(api.saveDrawing).mockRejectedValueOnce({ response: { status: 409 } });
    vi.mocked(api.getDrawing).mockResolvedValueOnce({
      version: 2,
      elements: [element("local")],
      files: {},
      appState: remote,
    } as never);

    await act(async () => {
      const save = h.persistence.enqueueSceneSave("drawing", [element("local")], local, {});
      await vi.advanceTimersByTimeAsync(500);
      await save;
    });

    expect(api.saveDrawing).toHaveBeenNthCalledWith(
      2,
      "drawing",
      expect.objectContaining({
        version: 2,
        appState: expect.objectContaining({
          viewBackgroundColor: background,
          gridSize,
          gridModeEnabled: true,
        }),
      }),
    );
  });
  it("retries a legacy drawing with the local background and peer grid size, not the peer grid step", async () => {
    const h = makeHarness();
    const loader = makeLoader(h);
    vi.mocked(api.getDrawing).mockResolvedValueOnce({
      version: 1,
      accessLevel: "owner",
      elements: [element("local")],
      files: {},
      appState,
    } as never);
    function Harness() {
      useEditorSceneLoader(loader);
      return <h.Harness />;
    }
    await mount(Harness);
    const restored = h.editor.getAppState();
    expect(restored).toMatchObject({ gridSize: 20 });
    h.editor.getAppState = () => ({
      ...restored,
      viewBackgroundColor: "#ff0000",
      gridStep: 5,
    });
    vi.mocked(api.saveDrawing).mockRejectedValueOnce({
      response: { status: 409 },
    });
    vi.mocked(api.getDrawing).mockResolvedValueOnce({
      version: 2,
      elements: [element("peer")],
      files: {},
      appState: { viewBackgroundColor: "#ffffff", gridSize: 40, gridStep: 8 },
    } as never);

    await act(async () => {
      const save = h.persistence.enqueueSceneSave(
        "drawing", [element("local")], appState, {},
      );
      await vi.advanceTimersByTimeAsync(500);
      await save;
    });

    expect(api.saveDrawing).toHaveBeenNthCalledWith(
      2,
      "drawing",
      expect.objectContaining({
        version: 2,
        elements: expect.arrayContaining([element("local"), element("peer")]),
        appState: expect.objectContaining({
          viewBackgroundColor: "#ff0000",
          gridSize: 40,
          gridStep: 5,
        }),
      }),
    );
  });
  it("rebases a queued pre-conflict scene before using the advanced server version", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const firstSave = deferred<any>();
    vi.mocked(api.saveDrawing).mockReturnValueOnce(firstSave.promise);
    vi.mocked(api.getDrawing).mockResolvedValue({
      version: 2,
      elements: [element("peer")],
      files: {},
    } as never);
    const first = h.persistence.enqueueSceneSave(
      "drawing",
      [element("local")],
      appState,
      {},
    );
    await act(async () => {});
    h.setLive([element("local", 2)]);
    const second = h.persistence.enqueueSceneSave(
      "drawing",
      [element("local", 2)],
      appState,
      {},
    );
    firstSave.reject({ response: { status: 409 } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await first;
      await second;
    });
    expect(api.saveDrawing).toHaveBeenLastCalledWith(
      "drawing",
      expect.objectContaining({
        elements: expect.arrayContaining([
          element("local", 2),
          element("peer"),
        ]),
      }),
    );
  });
  it("finishes the old drawing's newest unsaved edit after direct navigation without borrowing the next drawing's state or permission", async () => {
    const sessions = new Map<string, ReturnType<typeof makeHarness>>();
    function DrawingSession({ id, canEdit }: { id: string; canEdit: boolean }) {
      const [h] = useState(() => makeHarness());
      useLayoutEffect(() => {
        sessions.set(id, h);
      });
      return <h.Harness drawingId={id} canEdit={canEdit} />;
    }
    // Use the actual route component's boundary key: removing it makes this
    // regression reuse A's hook state and lose the queued save on navigation.
    const shallow = new ShallowRenderer();
    route.id = "drawing";
    shallow.render(<Editor />);
    const firstKey = shallow.getRenderOutput().key;
    await act(async () => {
      renderer = create(<DrawingSession key={firstKey} id="drawing" canEdit />);
    });
    const a = sessions.get("drawing")!;
    const response = deferred<any>();
    vi.mocked(api.saveDrawing).mockReturnValueOnce(response.promise);
    const pending = a.persistence.enqueueSceneSave(
      "drawing",
      [element("local")],
      appState,
      {},
    );
    await act(async () => {});
    const finalEdit = [element("local", 5)];
    a.setLive(finalEdit);
    a.persistence.debouncedSave("drawing", finalEdit, appState, {});
    route.id = "other";
    shallow.render(<Editor />);
    await act(async () => {
      renderer!.update(
        <DrawingSession
          key={shallow.getRenderOutput().key}
          id="other"
          canEdit={false}
        />,
      );
    });
    const b = sessions.get("other")!;
    b.setLive([element("other", 10)]);
    b.refs.currentDrawingVersion.current = 10;
    b.refs.lastPersistedElements.current = [element("other", 10)];
    response.resolve({ version: 2 });
    await act(async () => {
      await pending;
      await a.refs.saveQueue.current;
    });
    expect(api.saveDrawing).toHaveBeenLastCalledWith(
      "drawing",
      expect.objectContaining({ elements: finalEdit, version: 2 }),
    );
    expect(
      vi.mocked(api.saveDrawing).mock.calls.every(([id]) => id === "drawing"),
    ).toBe(true);
    expect(b.refs.currentDrawingVersion.current).toBe(10);
    expect(b.refs.lastPersistedElements.current).toEqual([
      element("other", 10),
    ]);
    expect(b.refs.latestElements.current).toEqual([element("other", 10)]);
    expect(b.editor.updateScene).not.toHaveBeenCalled();
  });
  it("does not let an old drawing's response change another drawing's refs", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const response = deferred<any>();
    vi.mocked(api.saveDrawing).mockReturnValueOnce(response.promise);
    const save = h.persistence.enqueueSceneSave(
      "drawing",
      [element("local")],
      appState,
      {},
    );
    await act(async () => {});
    await act(async () => {
      renderer!.update(<h.Harness drawingId="other" />);
    });
    h.setLive([element("other")]);
    h.refs.currentDrawingVersion.current = 10;
    h.refs.lastPersistedElements.current = [element("other")];
    response.resolve({ version: 2 });
    await act(async () => {
      await save;
    });
    expect(h.refs.currentDrawingVersion.current).toBe(10);
    expect(h.refs.lastPersistedElements.current).toEqual([element("other")]);
    expect(h.editor.updateScene).not.toHaveBeenCalled();
  });
});
describe("concurrent element tie breaking", () => {
  it("converges independently of delivery order for equal version edits with different nonces", () => {
    const a = element("shape", 3, { versionNonce: 10, x: 10 });
    const b = element("shape", 3, { versionNonce: 20, x: 20 });
    expect(reconcileElements([a], [b])).toEqual(reconcileElements([b], [a]));
  });
  it("retains newer geometry when an older equal-version update arrives", () => {
    const newer = element("shape", 3, { updated: 10, x: 10 });
    expect(
      reconcileElements([newer], [element("shape", 3, { updated: 2, x: 2 })]),
    ).toEqual([newer]);
  });
});
describe("board default style saves", () => {
  const style = { strokeColor: "#1971c2", roughness: 0 };
  const sentAppStates = () =>
    vi.mocked(api.saveDrawing).mock.calls.map(([, body]) => body.appState);

  it("never sends the board default on an ordinary save, so a tab opened before it was set cannot erase it", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    await act(async () => {
      await h.persistence.enqueueSceneSave(
        "drawing",
        [element("local")],
        { ...appState, defaultElementStyle: style },
        {},
      );
    });
    expect(sentAppStates()).toEqual([
      { viewBackgroundColor: "#ffffff", gridSize: null },
    ]);
  });

  it("sends the board default only with an explicit patch and keeps it on the conflict retry", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    vi.mocked(api.saveDrawing)
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockResolvedValueOnce({ version: 3 } as never);
    vi.mocked(api.getDrawing).mockResolvedValue({
      version: 2,
      elements: [element("peer")],
      files: {},
      appState: { viewBackgroundColor: "#f8f9fa" },
    } as never);
    const save = h.persistence.enqueueSceneSave(
      "drawing",
      [element("local")],
      appState,
      {},
      { suppressErrors: false, appStatePatch: { defaultElementStyle: style } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await save;
    });
    expect(sentAppStates()).toEqual([
      {
        viewBackgroundColor: "#ffffff",
        gridSize: null,
        defaultElementStyle: style,
      },
      {
        viewBackgroundColor: "#f8f9fa",
        gridSize: null,
        defaultElementStyle: style,
      },
    ]);
  });
});
