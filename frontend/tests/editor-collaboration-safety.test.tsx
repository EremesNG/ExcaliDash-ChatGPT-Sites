import { createSceneBase, diffElements, matchesScene, prepareScenePatch } from "../src/pages/editor/sceneBase";
import { createLocalEdits } from "../src/pages/editor/localEdits";
import { getElementOrder } from "../src/pages/editor/shared";
import React, { useLayoutEffect } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/api";
import { rehydrateFilesFromUrls } from "../src/utils/rehydrateFiles";
import { getFilesDelta } from "../src/pages/editor/shared";
import { useEditorCanvasHandlers } from "../src/pages/editor/useEditorCanvasHandlers";
import { useEditorCollaboration } from "../src/pages/editor/useEditorCollaboration";
import { useEditorGridStep } from "../src/pages/editor/useEditorGridStep";
import { GridStepSelector } from "../src/components/GridStepSelector";
import { useEditorBroadcast } from "../src/pages/editor/useEditorBroadcast";
import { useEditorElementTracking } from "../src/pages/editor/useEditorElementTracking";
const { sockets } = vi.hoisted(() => ({ sockets: [] as any[] }));
vi.mock("@excalidraw/excalidraw", async () => ({
  ...(await (await import("./helpers/excalidrawRestore")).loadExcalidrawRestore()),
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER" },
  getVisibleSceneBounds: vi.fn(() => [0, 0, 100, 50]),
  zoomToFitBounds: vi.fn(() => ({
    appState: { scrollX: -10, scrollY: -20, zoom: { value: 2 } },
  })),
}));
vi.mock("../src/api/sitesSocket", () => ({
  io: vi.fn(() => {
    const handlers = new Map<string, (...args: any[]) => void>();
    const socket = {
      connected: true,
      handlers,
      ack: undefined as any,
      on: vi.fn((event, handler) => {
        handlers.set(event, handler);
      }),
      off: vi.fn((event) => handlers.delete(event)),
      disconnect: vi.fn(),
      emit: vi.fn((event, _payload, ack) => {
        if (event === "join-room") socket.ack = ack;
      }),
    };
    sockets.push(socket);
    return socket;
  }),
}));
vi.mock("../src/api", () => ({ getDrawing: vi.fn() }));
vi.mock("../src/utils/rehydrateFiles", () => ({
  filesNeedRehydration: (files: any) =>
    Object.values(files).some((file: any) => file.dataURL.startsWith("/api/")),
  rehydrateFilesFromUrls: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }));
const ref = <T,>(current: T) => ({ current });
const element = (id: string, version: number, extra = {}) => ({
  id,
  type: "rectangle",
  version,
  versionNonce: version,
  updated: version,
  ...extra,
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
type ElementEdit = [
  name: string,
  initial: Record<string, unknown>,
  patch: Record<string, unknown>,
];
const changedFields: ElementEdit[] = [
  ["sticky-note type", { type: "rectangle" }, { type: "stickynote" }],
  [
    "sticky-note baseHeight",
    { type: "stickynote", baseHeight: 100 },
    { baseHeight: 140 },
  ],
  ["text baseFontSize", { type: "text", baseFontSize: 20 }, { baseFontSize: 28 }],
  ["creation time", { created: null }, { created: 1700000000000 }],
  [
    "bound-text labelPosition",
    { type: "text", labelPosition: 0.5 },
    { labelPosition: 0.75 },
  ],
  ["line polygon", { type: "line", polygon: false }, { polygon: true }],
  [
    "freedraw streamline",
    { type: "freedraw", strokeOptions: { variability: "variable", streamline: 0.5 } },
    { strokeOptions: { variability: "variable", streamline: 0.8 } },
  ],
  [
    "freedraw variability",
    { type: "freedraw", strokeOptions: { variability: "variable", streamline: 0.5 } },
    { strokeOptions: { variability: "constant", streamline: 0.5 } },
  ],
  ...["startBinding", "endBinding"].flatMap((binding): ElementEdit[] => [
    [
      `${binding} mode`,
      {
        type: "arrow",
        [binding]: { elementId: "target", fixedPoint: [0.5, 0], mode: "orbit" },
      },
      { [binding]: { elementId: "target", fixedPoint: [0.5, 0], mode: "inside" } },
    ],
    [
      `${binding} fixedPoint`,
      {
        type: "arrow",
        [binding]: { elementId: "target", fixedPoint: [0.5, 0], mode: "orbit" },
      },
      { [binding]: { elementId: "target", fixedPoint: [0.75, 0], mode: "orbit" } },
    ],
  ]),
  ["fill color", { backgroundColor: "transparent" }, { backgroundColor: "#ff0000" }],
  [
    "interior point",
    { type: "line", points: [[0, 0], [10, 10], [20, 0]] },
    { points: [[0, 0], [10, 20], [20, 0]] },
  ],
  [
    "long text suffix",
    { type: "text", text: `${"a".repeat(64)}b` },
    { text: `${"a".repeat(64)}c` },
  ],
  [
    "custom data",
    { customData: { plugin: { value: 1 } } },
    { customData: { plugin: { value: 2 } } },
  ],
];
const me = { id: "me", name: "Me", initials: "M", color: "red" };
let renderer: ReactTestRenderer | undefined;
let rafs: Map<number, FrameRequestCallback>;
const flushFrames = async () => {
  await act(async () => {
    const scheduled = [...rafs.values()];
    rafs.clear();
    scheduled.forEach((run) => run(0));
  });
};
const makeHarness = () => {
  let live: any[] = [];
  let appState: any = { collaborators: new Map() };
  const refs = {
    latestElementsRef: ref<readonly any[]>(live),
    latestFilesRef: ref<any>({}),
    lastSyncedFilesRef: ref({}),
    lastSyncedElementOrderRef: ref<readonly string[] | null>(null),
  };
  const editor = {
    getSceneElementsIncludingDeleted: () => live,
    getAppState: () => appState,
    getFiles: () => ({}),
    addFiles: vi.fn(),
    onUserFollow: vi.fn(() => vi.fn()),
    onScrollChange: vi.fn(() => vi.fn()),
    updateScene: vi.fn((scene) => {
      if (scene.elements) live = scene.elements;
      if (scene.collaborators) {
        appState = { ...appState, collaborators: scene.collaborators };
      }
      if (scene.appState) appState = { ...appState, ...scene.appState };
    }),
  };
  const input = {
    ...refs,
    me,
    isReady: true,
    excalidrawAPI: ref(editor),
    recordElementVersion: vi.fn(),
    onAccessDenied: vi.fn(),
    localEdits: createLocalEdits(),
  };
  function Harness({ drawingId = "drawing" }: { drawingId?: string }) {
    useEditorCollaboration({ ...input, drawingId });
    return null;
  }
  return {
    refs,
    editor,
    input,
    Harness,
    setAppState: (patch: any) => {
      appState = { ...appState, ...patch };
    },
    setLive: (els: any[]) => {
      live = els;
      refs.latestElementsRef.current = els;
    },
  };
};
const makeBroadcastHarness = () => {
  const socket = { emit: vi.fn() };
  const save = vi.fn();
  const savePreview = vi.fn();
  const markSceneChanged = vi.fn();
  const lastOrder = ref<readonly string[] | null>(null);
  let tracking!: ReturnType<typeof useEditorElementTracking>;
  let broadcast!: ReturnType<typeof useEditorBroadcast>;
  function Harness() {
    const nextTracking = useEditorElementTracking();
    const nextBroadcast = useEditorBroadcast({
      ...nextTracking,
      drawingId: "drawing",
      excalidrawAPI: ref(null),
      lastSyncedElementOrderRef: lastOrder,
      lastSyncedFilesRef: ref({}),
      latestAppStateRef: ref({}),
      latestFilesRef: ref({}),
      socketMeRef: ref(me),
      socketRef: ref(socket),
      uploadedRefs: ref({}),
      debouncedSave: save,
      debouncedSavePreview: savePreview,
      markSceneChanged,
    });
    useLayoutEffect(() => {
      tracking = nextTracking;
      broadcast = nextBroadcast;
    });
    return null;
  }
  return {
    Harness,
    socket,
    save,
    savePreview,
    markSceneChanged,
    record: (original: any) => {
      tracking.recordElementVersion(original);
      lastOrder.current = getElementOrder([original]);
    },
    broadcast: (next: any, files = {}) => broadcast.broadcastChanges([next], files),
  };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sockets.length = 0;
  rafs = new Map();
  let nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    rafs.set(++nextFrame, run);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => rafs.delete(id));
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      location: { origin: "http://example.test", reload: vi.fn() },
      setInterval,
      clearInterval,
    }),
  );
  vi.stubGlobal("document", new EventTarget());
  vi.mocked(api.getDrawing).mockResolvedValue({
    elements: [],
    files: {},
  } as never);
  vi.mocked(rehydrateFilesFromUrls).mockImplementation(
    async (files) => files || {},
  );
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
describe("outgoing element changes", () => {
  it("does not mistake the first sticky-note edit for an unchanged hydration snapshot", async () => {
    const original = element("local", 1, { type: "stickynote", baseHeight: 100 });
    const edited = { ...original, baseHeight: 140 };
    const h = makeHarness();
    const broadcast = vi.fn();
    let change!: ReturnType<typeof useEditorCanvasHandlers>["handleCanvasChange"];
    function HydratingHarness() {
      const { handleCanvasChange } = useEditorCanvasHandlers({
        canEdit: true,
        drawingId: "drawing",
        isReady: true,
        debouncedSavePreview: vi.fn(),
        emitFilesDeltaIfNeeded: () => false,
        refs: {
          excalidrawAPI: h.input.excalidrawAPI,
          isSyncing: ref(false),
          isUnmounting: ref(false),
          hasHydratedInitialScene: ref(false),
          hasSceneChangesSinceLoad: ref(false),
          initialSceneElements: ref([original]),
          isBootstrappingScene: ref(true),
          lastLocalChangeAt: ref(0),
          latestAppState: ref({}),
          latestElements: h.refs.latestElementsRef,
          latestFiles: h.refs.latestFilesRef,
          debouncedSave: ref(null),
          suspiciousBlankLoad: ref(false),
        },
        resolveSafeSnapshot: () => ({
          prevented: false,
          staleEmptySnapshot: false,
          staleNonRenderableSnapshot: false,
        }),
        broadcastChanges: broadcast,
      });
      useLayoutEffect(() => {
        change = handleCanvasChange;
      });
      return null;
    }
    await mount(HydratingHarness);
    h.setLive([edited]);
    await act(async () => change([edited], {}, {}));
    expect(broadcast).toHaveBeenCalledWith([edited], {});
  });
  it("ignores repeated frames with the same effective image status but broadcasts status changes", async () => {
    const h = makeBroadcastHarness();
    await mount(h.Harness);
    const image = element("local", 1, {
      type: "image",
      fileId: "file",
      status: "pending",
    });
    const files = { file: { dataURL: "data:image/png;base64,AA==" } };
    await act(async () => h.broadcast(image, files));
    expect(h.socket.emit).toHaveBeenLastCalledWith(
      "element-update",
      expect.objectContaining({ elements: [{ ...image, status: "saved" }] }),
    );

    for (let frame = 0; frame < 2; frame++) {
      vi.advanceTimersByTime(100);
      await act(async () => h.broadcast({ ...image }, { ...files }));
    }
    expect(h.socket.emit).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.savePreview).toHaveBeenCalledTimes(1);
    expect(h.markSceneChanged).toHaveBeenCalledTimes(1);

    // Without the file, the same element is effectively pending again.
    vi.advanceTimersByTime(100);
    await act(async () => h.broadcast(image));
    expect(h.socket.emit).toHaveBeenCalledTimes(2);
    expect(h.socket.emit).toHaveBeenLastCalledWith(
      "element-update",
      expect.objectContaining({ elements: [image], files: undefined }),
    );
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(h.savePreview).toHaveBeenCalledTimes(2);
    expect(h.markSceneChanged).toHaveBeenCalledTimes(2);
  });
  it("ignores object key order and absent optional JSON properties", async () => {
    const h = makeBroadcastHarness();
    await mount(h.Harness);
    const original = element("local", 1, {
      type: "arrow",
      startBinding: { elementId: "target", fixedPoint: [0.5, 0], mode: "orbit" },
      customData: { plugin: { enabled: true, count: 2 } },
    });
    h.record(original);
    await act(async () => h.broadcast({
      customData: { plugin: { count: 2, enabled: true } },
      ...element("local", 1, {
        type: "arrow",
        startBinding: { mode: "orbit", fixedPoint: [0.5, 0], elementId: "target" },
        labelPosition: undefined,
      }),
    }));
    expect(h.socket.emit).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("ignores the empty values the editor fills in when a drawing opens", async () => {
    const h = makeBroadcastHarness();
    await mount(h.Harness);
    const { link: _link, ...stored } = element("local", 1, { boundElements: null, link: null });
    h.record(stored);
    await act(async () => h.broadcast({ ...stored, boundElements: [], groupIds: [], link: null }));
    expect(h.socket.emit).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("detects nested edits even when an element object is reused", async () => {
    const h = makeBroadcastHarness();
    await mount(h.Harness);
    const original = { ...element("local", 1), customData: { plugin: { value: 1 } } };
    h.record(original);
    original.customData.plugin.value = 2;
    await act(async () => h.broadcast(original));
    expect(h.socket.emit).toHaveBeenCalledWith(
      "element-update",
      expect.objectContaining({ elements: [original] }),
    );
  });
  it.each(["version", "versionNonce", "updated"])(
    "still broadcasts a %s-only revision",
    async (field) => {
      const h = makeBroadcastHarness();
      await mount(h.Harness);
      const original = element("local", 1);
      h.record(original);
      const revised = { ...original, [field]: 2 };
      await act(async () => h.broadcast(revised));
      expect(h.socket.emit).toHaveBeenCalledWith(
        "element-update",
        expect.objectContaining({ elements: [revised] }),
      );
    },
  );
  it.each(changedFields)(
    "broadcasts an equal-metadata edit to %s",
    async (_name, initial, patch) => {
      const h = makeBroadcastHarness();
      await mount(h.Harness);
      const original = element("local", 1, initial);
      const edited = { ...original, ...patch };
      h.record(original);
      await act(async () => h.broadcast(edited));
      expect(h.socket.emit).toHaveBeenCalledWith(
        "element-update",
        expect.objectContaining({ elements: [edited] }),
      );
      expect(h.save).toHaveBeenCalledWith("drawing", [edited], {}, {});
    },
  );
});
describe("remote collaboration staging", () => {
  it("retains the local object when an equal remote element only reorders nested keys", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const original = element("peer", 1, {
      type: "freedraw",
      strokeOptions: { variability: "variable", streamline: 0.5 },
    });
    h.setLive([original]);
    sockets[0].handlers.get("element-update")({
      elements: [{
        ...original,
        strokeOptions: { streamline: 0.5, variability: "variable" },
      }],
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current[0]).toBe(original);
    expect(h.input.recordElementVersion).not.toHaveBeenCalled();
  });
  it.each(changedFields)(
    "applies an equal-metadata remote edit to %s",
    async (_name, initial, patch) => {
      const h = makeHarness();
      await mount(h.Harness);
      const original = element("peer", 1, initial);
      const edited = { ...original, ...patch };
      h.setLive([original]);
      sockets[0].handlers.get("element-update")({ elements: [original] });
      sockets[0].handlers.get("element-update")({ elements: [edited] });
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([edited]);
    },
  );
  it.each([
    ["adopts the order of a peer's new element", ["local"], ["local", "peer"]],
    ["keeps an unsent local reorder pending", ["other", "local"], ["other", "local"]],
  ])("%s", async (_name, synced, expected) => {
    const h = makeHarness();
    await mount(h.Harness);
    h.setLive([element("local", 1)]);
    h.refs.lastSyncedElementOrderRef.current = synced;
    sockets[0].handlers.get("element-update")({ elements: [element("peer", 1)] });
    await flushFrames();
    expect(getElementOrder(h.refs.latestElementsRef.current)).toEqual(["local", "peer"]);
    expect(h.refs.lastSyncedElementOrderRef.current).toEqual(expected);
  });
  it("keeps the newest delta when an older packet arrives before the animation flush", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    sockets[0].handlers.get("element-update")({
      elements: [element("peer", 3)],
    });
    sockets[0].handlers.get("element-update")({
      elements: [element("peer", 1)],
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([element("peer", 3)]);
    expect(h.input.recordElementVersion).toHaveBeenCalledWith(
      element("peer", 3),
    );
  });
  it("preserves realtime geometry staged before an equal-metadata persisted echo in the same frame", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const realtime = element("peer-new", 1, { x: 100 });
    sockets[0].handlers.get("element-update")({ elements: [realtime] });
    sockets[0].handlers.get("element-update")({
      elements: [element("peer-new", 1, { x: 0 })],
      persisted: true,
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([realtime]);
    expect(h.input.recordElementVersion).toHaveBeenCalledWith(realtime);
  });
  it("preserves realtime geometry staged while HTTP catchup resolves before the same frame", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const response = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValueOnce(response.promise);
    sockets[0].ack({ user: me });
    const realtime = element("peer-new", 1, { x: 100 });
    sockets[0].handlers.get("element-update")({ elements: [realtime] });
    await act(async () => {
      response.resolve({
        elements: [element("peer-new", 1, { x: 0 })],
        files: {},
      });
      await response.promise;
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([realtime]);
    expect(h.input.recordElementVersion).toHaveBeenCalledWith(realtime);
  });
  it("accepts realtime geometry staged after an equal-metadata persisted echo in the same frame", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    sockets[0].handlers.get("element-update")({
      elements: [element("peer-new", 1, { x: 0 })],
      persisted: true,
    });
    const realtime = element("peer-new", 1, { x: 100 });
    sockets[0].handlers.get("element-update")({ elements: [realtime] });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([realtime]);
  });
  it.each([
    element("peer-new", 2, { x: 200 }),
    element("peer-new", 1, { versionNonce: 0, x: 200 }),
  ])(
    "accepts a persisted revision winner over a pending realtime element: %j",
    async (persisted) => {
      const h = makeHarness();
      await mount(h.Harness);
      sockets[0].handlers.get("element-update")({
        elements: [element("peer-new", 1, { x: 100 })],
      });
      sockets[0].handlers.get("element-update")({
        elements: [persisted],
        persisted: true,
      });
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([persisted]);
    },
  );
  it("compares saved image echoes against retained editor bytes so the file poll does not enqueue another save", async () => {
    const h = makeHarness();
    const original = { id: "image", dataURL: "data:image/png;base64,original" };
    let editorFiles: Record<string, any> = { image: original };
    h.editor.getFiles = () => editorFiles;
    h.editor.addFiles.mockImplementation((files: any[]) => {
      // Match Excalidraw.addMissingFiles: an existing content ID keeps its bytes.
      const next = { ...editorFiles };
      files.forEach((file) => {
        if (!next[file.id]) next[file.id] = file;
      });
      editorFiles = next;
    });
    h.refs.lastSyncedFilesRef.current = editorFiles;
    h.refs.latestFilesRef.current = editorFiles;
    const save = vi.fn();
    const fileEmit = vi.fn(
      (files: Record<string, any>) =>
        Object.keys(getFilesDelta(h.refs.lastSyncedFilesRef.current, files))
          .length > 0,
    );
    function PollingHarness() {
      const { isSyncing } = useEditorCollaboration({
        ...h.input,
        drawingId: "drawing",
      });
      useEditorCanvasHandlers({
        canEdit: true,
        drawingId: "drawing",
        isReady: true,
        markSceneChanged: vi.fn(),
        debouncedSavePreview: vi.fn(),
        emitFilesDeltaIfNeeded: fileEmit,
        refs: {
          excalidrawAPI: h.input.excalidrawAPI,
          isSyncing,
          isUnmounting: ref(false),
          hasHydratedInitialScene: ref(true),
          initialSceneElements: ref([]),
          isBootstrappingScene: ref(false),
          latestAppState: ref({}),
          latestElements: h.refs.latestElementsRef,
          latestFiles: h.refs.latestFilesRef,
          debouncedSave: ref(save),
          suspiciousBlankLoad: ref(false),
        },
        resolveSafeSnapshot: () => ({
          prevented: false,
          staleEmptySnapshot: false,
          staleNonRenderableSnapshot: false,
        }),
        broadcastChanges: vi.fn(),
      });
      return null;
    }
    await mount(PollingHarness);
    const incoming = {
      image: { ...original, dataURL: "data:image/png;base64,compressed" },
      added: { id: "added", dataURL: "data:image/png;base64,new" },
    };
    sockets[0].handlers.get("element-update")({
      elements: [],
      files: incoming,
      persisted: true,
    });
    await flushFrames();
    expect(editorFiles.image).toEqual(original);
    expect(editorFiles.added).toEqual(incoming.added);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7500);
    });
    expect(fileEmit).toHaveBeenCalledTimes(3);
    expect(save).not.toHaveBeenCalled();
    expect(h.refs.latestFilesRef.current).toEqual(incoming);
    expect(h.refs.lastSyncedFilesRef.current).toEqual(editorFiles);
  });
  it("keeps live equal-metadata geometry over a delayed persisted packet while accepting ordinary realtime frames", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    h.setLive([element("live", 1, { x: 100 })]);
    sockets[0].handlers.get("element-update")({
      elements: [element("live", 1, { x: 0 })],
      persisted: true,
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([
      element("live", 1, { x: 100 }),
    ]);
    sockets[0].handlers.get("element-update")({
      elements: [element("live", 1, { x: 150 })],
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([
      element("live", 1, { x: 150 }),
    ]);
  });
  it.each(["persisted", "catchup"])(
    "reuses known inline images across repeated %s snapshots and hydrates new IDs",
    async (source) => {
      const h = makeHarness();
      const known = { id: "image", dataURL: "data:image/png;base64,original" };
      let editorFiles: Record<string, any> = { image: known };
      h.editor.getFiles = () => editorFiles;
      h.editor.addFiles.mockImplementation((files: any[]) => {
        for (const file of files) {
          if (!editorFiles[file.id])
            editorFiles = { ...editorFiles, [file.id]: file };
        }
      });
      h.refs.latestFilesRef.current = editorFiles;
      h.refs.lastSyncedFilesRef.current = editorFiles;
      await mount(h.Harness);
      const deliver = async (files: Record<string, any>) => {
        await act(async () => {
          if (source === "persisted") {
            sockets[0].handlers.get("element-update")({
              elements: [],
              files,
              persisted: true,
            });
          } else {
            vi.mocked(api.getDrawing).mockResolvedValue({
              elements: [],
              files,
            } as never);
            sockets[0].ack({ user: me });
          }
        });
        await flushFrames();
      };
      const knownRef = {
        image: { id: "image", dataURL: "/api/files/drawing/image" },
      };
      for (let i = 0; i < 3; i++) await deliver(knownRef);
      expect(rehydrateFilesFromUrls).not.toHaveBeenCalled();
      const newRef = { id: "added", dataURL: "/api/files/drawing/added" };
      const hydrated = { id: "added", dataURL: "data:image/png;base64,added" };
      vi.mocked(rehydrateFilesFromUrls).mockResolvedValueOnce({
        added: hydrated,
      });
      await deliver({ ...knownRef, added: newRef });
      expect(rehydrateFilesFromUrls).toHaveBeenCalledExactlyOnceWith({
        added: newRef,
      });
      expect(editorFiles).toEqual({ image: known, added: hydrated });
      expect(h.refs.latestFilesRef.current).toEqual({
        image: known,
        added: hydrated,
      });
      expect(h.refs.lastSyncedFilesRef.current).toEqual(editorFiles);
    },
  );
  it("does not acknowledge unrelated unsent local files when applying saved file echoes", async () => {
    const h = makeHarness();
    const local = { id: "local", dataURL: "data:image/png;base64,unsent" };
    const remote = { id: "remote", dataURL: "data:image/png;base64,received" };
    let editorFiles: Record<string, any> = { local };
    h.editor.getFiles = () => editorFiles;
    h.editor.addFiles.mockImplementation((files: any[]) => {
      files.forEach((file) => {
        editorFiles = {
          ...editorFiles,
          [file.id]: editorFiles[file.id] || file,
        };
      });
    });
    h.refs.latestFilesRef.current = editorFiles;
    await mount(h.Harness);
    sockets[0].handlers.get("element-update")({
      elements: [],
      files: { remote },
      persisted: true,
    });
    await flushFrames();
    expect(h.refs.latestFilesRef.current).toEqual({ local, remote });
    expect(h.refs.lastSyncedFilesRef.current).toEqual({ remote });
    expect(
      getFilesDelta(h.refs.lastSyncedFilesRef.current, editorFiles),
    ).toEqual({ local });
  });
  it("does not erase or acknowledge an unsent local reorder when an older persisted order arrives", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const first = element("first", 1);
    const second = element("second", 1);
    h.input.lastSyncedElementOrderRef.current = ["first", "second"];
    h.setLive([second, first]);
    sockets[0].handlers.get("element-update")({
      elements: [first, second],
      elementOrder: ["first", "second"],
      persisted: true,
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([second, first]);
    expect(h.input.lastSyncedElementOrderRef.current).toEqual([
      "first",
      "second",
    ]);
    expect(h.refs.latestElementsRef.current.map((el) => el.id)).not.toEqual(
      h.input.lastSyncedElementOrderRef.current,
    );
    sockets[0].handlers.get("element-update")({
      elements: [],
      elementOrder: ["first", "second"],
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([first, second]);
  });
  it("ignores an old drawing's delayed image hydration after navigation", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const files = deferred<any>();
    vi.mocked(rehydrateFilesFromUrls).mockReturnValueOnce(files.promise);
    sockets[0].handlers.get("element-update")({
      elements: [],
      files: { old: { id: "old", dataURL: "/api/files/drawing/old" } },
    });
    await act(async () => {
      renderer!.update(<h.Harness drawingId="other" />);
    });
    await act(async () => {
      files.resolve({ old: { id: "old", dataURL: "data:old" } });
      await files.promise;
    });
    await flushFrames();
    expect(h.refs.latestFilesRef.current).toEqual({});
    expect(h.editor.addFiles).not.toHaveBeenCalled();
  });
  it("keeps newer inline bytes when an earlier hydration finishes later", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const files = deferred<any>();
    vi.mocked(rehydrateFilesFromUrls).mockReturnValueOnce(files.promise);
    sockets[0].handlers.get("element-update")({
      elements: [],
      files: { image: { id: "image", dataURL: "/api/files/drawing/image" } },
    });
    const newer = { image: { id: "image", dataURL: "data:new" } };
    sockets[0].handlers.get("element-update")({ elements: [], files: newer });
    await flushFrames();
    await act(async () => {
      files.resolve({ image: { id: "image", dataURL: "data:old" } });
      await files.promise;
    });
    await flushFrames();
    expect(h.refs.latestFilesRef.current).toEqual(newer);
  });
  it("keeps the canvas and selector on the account grid step after a peer save", async () => {
    const h = makeHarness();
    Object.assign(h.input, { currentDrawingVersionRef: ref(1) });
    function Harness() {
      const [gridStep, setGridStep] = React.useState(5);
      useEditorGridStep({ ...h.input, gridStep });
      return (
        <>
          <h.Harness />
          <GridStepSelector gridStep={gridStep} onChange={setGridStep} />
        </>
      );
    }
    await mount(Harness);
    const selector = () => renderer!.root.findByType("input");
    expect(h.editor.getAppState().gridStep).toBe(selector().props.value);
    h.editor.updateScene.mockClear();

    await act(async () => {
      sockets[0].handlers.get("element-update")({
        persisted: true,
        version: 2,
        elements: [element("peer", 2)],
        appState: {
          gridStep: 8, theme: "dark", langCode: "es-ES",
          viewBackgroundColor: "#aabbcc", gridSize: 40, gridModeEnabled: true,
        },
      });
    });
    await flushFrames();

    expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([element("peer", 2)]);
    // The peer's canvas settings apply; its account preferences do not.
    expect(h.editor.getAppState()).toMatchObject({
      viewBackgroundColor: "#aabbcc", gridSize: 40, gridModeEnabled: true,
    });
    expect(selector().props.value).toBe(5);
    expect(h.editor.getAppState().gridStep).toBe(5);
    expect(h.editor.getAppState()).not.toHaveProperty("theme");
    expect(h.editor.getAppState()).not.toHaveProperty("langCode");
  });
  it("keeps an unsaved local canvas setting while catching up the peer's on join", async () => {
    const h = makeHarness();
    Object.assign(h.input, {
      currentDrawingVersionRef: ref(1),
      sceneBaseRef: ref(createSceneBase(1, [], { viewBackgroundColor: "#ffffff", gridSize: 20 }, {})),
    });
    await mount(h.Harness);
    h.setAppState({ viewBackgroundColor: "#ff0000", gridSize: 20 });
    vi.mocked(api.getDrawing).mockResolvedValueOnce({
      version: 2,
      elements: [element("peer", 2)],
      files: {},
      appState: { viewBackgroundColor: "#ffffff", gridSize: 40 },
    } as never);

    await act(async () => {
      sockets[0].ack({ user: me });
    });
    await flushFrames();

    expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([element("peer", 2)]);
    expect(h.editor.getAppState()).toMatchObject({
      viewBackgroundColor: "#ff0000", gridSize: 40,
    });
  });
  it("catches up missed persisted peer edits on each room join while preserving unsaved local work", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    h.setLive([element("local", 2)]);
    vi.mocked(api.getDrawing).mockResolvedValue({
      elements: [element("peer", 3)],
      files: {},
    } as never);
    await act(async () => {
      sockets[0].ack({ user: me });
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual(
      expect.arrayContaining([element("peer", 3), element("local", 2)]),
    );
    vi.mocked(api.getDrawing).mockResolvedValue({
      elements: [element("peer", 4, { isDeleted: true })],
      files: {},
    } as never);
    sockets[0].handlers.get("connect")();
    await act(async () => {
      sockets[0].ack({ user: me });
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual(
      expect.arrayContaining([
        element("peer", 4, { isDeleted: true }),
        element("local", 2),
      ]),
    );
    expect(api.getDrawing).toHaveBeenCalledTimes(2);
  });
  it("keeps local live geometry and newly received image bytes over a delayed catchup snapshot", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const response = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValueOnce(response.promise);
    sockets[0].ack({ user: me });
    h.setLive([element("live", 1, { x: 100 })]);
    const files = { image: { id: "image", dataURL: "data:new" } };
    sockets[0].handlers.get("element-update")({ elements: [], files });
    await flushFrames();
    await act(async () => {
      response.resolve({
        elements: [element("live", 1, { x: 0 })],
        files: { image: { id: "image", dataURL: "data:old" } },
      });
      await response.promise;
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([
      element("live", 1, { x: 100 }),
    ]);
    expect(h.refs.latestFilesRef.current).toEqual(files);
  });
  describe("saved edits that keep their revision metadata", () => {
    const at = (x: number, extra = {}) => element("shape", 1, { x, ...extra });
    const openAtVersionOne = async (elements: any[], live = elements) => {
      const h = makeHarness();
      const sceneBaseRef = ref(createSceneBase(1, elements, {}, {}));
      const currentDrawingVersionRef = ref<number | null>(1);
      Object.assign(h.input, { sceneBaseRef, currentDrawingVersionRef });
      await mount(h.Harness);
      h.setLive(live);
      return { ...h, sceneBaseRef, currentDrawingVersionRef };
    };
    const deliver = (baseVersion: number, upserts: any[], extra = {}) =>
      sockets[0].handlers.get("scene-delta")({
        drawingId: "drawing", baseVersion, version: baseVersion + 1, upserts, removedIds: [], ...extra,
      });

    it("applies the peer's delta when its live frame was lost, so the next save cannot undo it", async () => {
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)]);
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([at(100)]);
      expect(h.currentDrawingVersionRef.current).toBe(2);
      expect(
        prepareScenePatch("drawing", h.sceneBaseRef.current!, [at(100), element("a", 1), element("b", 1)], {}, {})
          ?.patch.upserts ?? [],
      ).not.toContainEqual(expect.objectContaining({ id: "shape" }));
    });
    it("applies consecutive deltas received before one frame", async () => {
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)]);
      deliver(2, [at(200)]);
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([at(200)]);
    });
    it("applies a delta while an earlier one still waits for its images", async () => {
      vi.mocked(rehydrateFilesFromUrls).mockReturnValueOnce(new Promise(() => {}));
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)], { files: { photo: { id: "photo", dataURL: "/api/files/drawing/photo" } } });
      await flushFrames();
      expect(h.currentDrawingVersionRef.current).toBe(1);
      deliver(2, [at(200)]);
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([at(200)]);
    });
    it("ends on the last saved copy when a change is undone before one frame", async () => {
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)]);
      deliver(2, [at(0)]);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(0)]);
      expect(h.currentDrawingVersionRef.current).toBe(3);
    });
    it.each([["before", "after"], ["after", "before"]])(
      "keeps an unsaved local change made %s the peer's delta arrives (not %s)",
      async (moment) => {
        const h = await openAtVersionOne([at(0)]);
        if (moment === "before") h.setLive([at(50)]);
        deliver(1, [at(100)]);
        if (moment === "after") h.setLive([at(50)]);
        await flushFrames();
        expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(50)]);
        // The next save still sends it.
        expect(diffElements(h.sceneBaseRef.current!, [at(50)])!.upserts).toEqual([at(50)]);
      },
    );
    it("replaces a peer's older live frame, painted or not, with what the peer saved", async () => {
      const h = await openAtVersionOne([at(0)]);
      const frame = (x: number) =>
        sockets[0].handlers.get("element-update")({ elements: [at(x)] });
      frame(60);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(60)]);
      deliver(1, [at(100)]);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(100)]);
      frame(120);
      deliver(2, [at(200)]);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(200)]);
      deliver(3, [at(210)]);
      frame(220);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(220)]);
    });
    it("ignores a slow catch-up read that finishes after a newer version was applied", async () => {
      const h = await openAtVersionOne([at(0)]);
      const read = deferred<any>();
      vi.mocked(api.getDrawing).mockReturnValueOnce(read.promise);
      await act(async () => sockets[0].ack({ user: me, version: 2 }));
      sockets[0].handlers.get("element-update")({
        persisted: true, version: 3, elements: [at(200)], files: {}, appState: {},
      });
      await flushFrames();
      await act(async () => read.resolve({
        version: 2, elements: [at(100)], appState: {},
        files: { photo: { id: "photo", dataURL: "data:image/png;base64,old" } },
      }));
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(200)]);
      expect(h.refs.latestFilesRef.current).toEqual({});
      expect(h.currentDrawingVersionRef.current).toBe(3);
    });
    it("keeps an undone change when a peer saves the live frame that showed it", async () => {
      const h = await openAtVersionOne([at(0)]);
      h.input.localEdits.recordSent([at(50)]);
      h.input.localEdits.recordSent([at(0)]);
      deliver(1, [at(50)]);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(0)]);
    });
    it("accepts a peer's change back to a value this tab saved earlier", async () => {
      const h = await openAtVersionOne([at(0)]);
      h.input.localEdits.startSave(1, [at(50)])();
      h.setLive([at(50)]);
      h.sceneBaseRef.current = createSceneBase(2, [at(50)], {}, {});
      h.currentDrawingVersionRef.current = 2;
      for (const [base, x] of [[2, 70], [3, 50]]) {
        deliver(base, [at(x)]);
        await flushFrames();
        expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(x)]);
      }
    });
    it("drops a delta overtaken by a conflict reload before it is painted", async () => {
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)]);
      h.setLive([at(200)]);
      h.sceneBaseRef.current = createSceneBase(3, [at(200)], {}, {});
      h.currentDrawingVersionRef.current = 3;
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(200)]);
      expect(h.sceneBaseRef.current!.version).toBe(3);
    });
    it("drops saves overtaken by a conflict reload when another one arrives before the next frame", async () => {
      const settings = (viewBackgroundColor: string) => ({ viewBackgroundColor, gridSize: 20, gridModeEnabled: false });
      const other = element("other", 1);
      const h = await openAtVersionOne([at(0)]);
      h.sceneBaseRef.current = createSceneBase(1, [at(0)], settings("#ffffff"), {});
      h.setAppState(settings("#ffffff"));
      deliver(1, [at(100)], { appState: settings("#0000ff") });
      h.setLive([at(200)]);
      h.setAppState(settings("#ff0000"));
      h.sceneBaseRef.current = createSceneBase(3, [at(200)], settings("#ff0000"), {});
      h.currentDrawingVersionRef.current = 3;
      deliver(3, [other]);
      await flushFrames();
      const elements = h.editor.getSceneElementsIncludingDeleted();
      expect(elements).toEqual([at(200), other]);
      expect(h.editor.getAppState().viewBackgroundColor).toBe("#ff0000");
      expect(
        matchesScene(h.sceneBaseRef.current, { version: 4, elements, appState: settings("#ff0000"), files: {} }),
      ).toBe(true);
    });
    it("keeps the base when a conflict reload applies part of the saves waiting for a frame", async () => {
      const h = await openAtVersionOne([at(0)]);
      deliver(1, [at(100)]);
      deliver(2, [at(200)]);
      h.setLive([at(100)]);
      h.sceneBaseRef.current = createSceneBase(2, [at(100)], {}, {});
      h.currentDrawingVersionRef.current = 2;
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(200)]);
      expect(h.sceneBaseRef.current?.version).toBe(3);
    });
    it("does not read its own unanswered save over a change undone since", async () => {
      const h = await openAtVersionOne([at(0)]);
      h.input.localEdits.startSave(1, [at(50)]);
      vi.mocked(api.getDrawing).mockResolvedValueOnce(
        { version: 2, elements: [at(50)], files: {}, appState: {} } as never,
      );
      await act(async () => sockets[0].ack({ user: me, version: 2 }));
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([at(0)]);
      expect(diffElements(h.sceneBaseRef.current!, [at(0)])!.upserts).toEqual([at(0)]);
    });
    it("keeps a loaded image on the canvas when the saved copy only differs in its status", async () => {
      const image = { type: "image", fileId: "photo" };
      const loaded = at(0, { ...image, status: "saved" });
      const h = await openAtVersionOne([at(0, { ...image, status: "pending" })], [loaded]);
      deliver(1, [at(0, { ...image, status: "pending" })]);
      await flushFrames();
      expect(h.editor.getSceneElementsIncludingDeleted()).toEqual([loaded]);
      expect(h.currentDrawingVersionRef.current).toBe(2);
    });
    it.each(["pending", "saved"])(
      "applies a peer's image edit sent as %s although this tab has already loaded the image",
      async (status) => {
        const image = { type: "image", fileId: "photo" };
        const h = await openAtVersionOne(
          [at(0, { ...image, status: "pending" })],
          [at(0, { ...image, status: "saved" })],
        );
        deliver(1, [at(100, { ...image, status })]);
        await flushFrames();
        expect(h.refs.latestElementsRef.current).toMatchObject([{ x: 100 }]);
      },
    );
    it("applies them from a catch-up read, which is retried after a network failure", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const h = await openAtVersionOne([at(0)]);
      Object.assign(window, { setTimeout, clearTimeout });
      vi.mocked(api.getDrawing)
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ version: 2, elements: [at(100)], files: {}, appState: {} } as never);
      await act(async () => sockets[0].ack({ user: me, version: 2 }));
      expect(h.currentDrawingVersionRef.current).toBe(1);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      await flushFrames();
      expect(h.refs.latestElementsRef.current).toEqual([at(100)]);
      expect(h.currentDrawingVersionRef.current).toBe(2);
      warn.mockRestore();
    });
  });
  it("ignores room catchup reads that finish after switching drawings", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const response = deferred<any>();
    vi.mocked(api.getDrawing).mockReturnValueOnce(response.promise);
    sockets[0].ack({ user: me });
    await act(async () => {
      renderer!.update(<h.Harness drawingId="other" />);
    });
    await act(async () => {
      response.resolve({ elements: [element("old", 2)], files: {} });
      await response.promise;
    });
    await flushFrames();
    expect(h.refs.latestElementsRef.current).toEqual([]);
  });
});
describe("follow mode", () => {
  const emitted = (socket: any, event: string) =>
    socket.emit.mock.calls
      .filter(([name]: [string]) => name === event)
      .map(([, payload]: [string, any]) => payload);
  it("keys collaborators by person and keeps them as away until their last tab leaves", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    // A cursor alone adds the person, keyed by their user id.
    sockets[0].handlers.get("cursor-move")({
      userId: "user-b",
      username: "B",
      color: "blue",
      pointer: { x: 1, y: 2 },
    });
    await flushFrames();
    const collaborators = () => h.editor.getAppState().collaborators;
    expect([...collaborators().keys()]).toEqual(["user-b"]);
    const tab = (socketId: string, isActive: boolean) => ({
      id: "user-b",
      socketId,
      name: "B",
      isActive,
    });
    // Two tabs of one person stay one entry, active while either tab is.
    await act(async () => {
      sockets[0].handlers.get("presence-update")([
        tab("socket-b1", false),
        tab("socket-b2", true),
      ]);
    });
    expect([...collaborators().keys()]).toEqual(["user-b"]);
    expect(collaborators().get("user-b")).toMatchObject({
      userState: "active",
    });
    // With only the inactive tab left they are away, not gone.
    await act(async () => {
      sockets[0].handlers.get("presence-update")([tab("socket-b1", false)]);
    });
    expect(collaborators().get("user-b")).toMatchObject({
      userState: "away",
    });
    // They are removed once their last tab leaves.
    await act(async () => {
      sockets[0].handlers.get("presence-update")([]);
    });
    expect(collaborators().size).toBe(0);
  });
  it("lists connected peers as followable before their cursor is seen", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    await act(async () => {
      sockets[0].handlers.get("presence-update")([
        {
          id: "user-c",
          socketId: "socket-c",
          name: "C",
          color: "#00ff00",
          isActive: false,
        },
      ]);
    });
    expect(h.editor.getAppState().collaborators.get("user-c")).toEqual({
      username: "C",
      color: { background: "#00ff00", stroke: "#00ff00" },
      id: "user-c",
      userState: "away",
    });
  });
  // Excalidraw calls its follow target socketId; ours is the user id.
  const follow = (h: any, userId: string) =>
    h.setAppState({ userToFollow: { socketId: userId, username: userId } });
  it("applies viewports only from the followed person in this drawing", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    follow(h, "user-b");
    const bounds = [10, 20, 110, 70];
    const handler = sockets[0].handlers.get("visible-bounds");
    // Someone else, and the followed person in another drawing, are ignored.
    handler({ drawingId: "drawing", userId: "user-c", bounds });
    handler({ drawingId: "other", userId: "user-b", bounds });
    expect(h.editor.updateScene).not.toHaveBeenCalled();
    // The followed person's viewport is fitted to ours.
    handler({ drawingId: "drawing", userId: "user-b", bounds });
    expect(h.editor.updateScene).toHaveBeenCalledWith({
      appState: { scrollX: -10, scrollY: -20, zoom: { value: 2 } },
      captureUpdate: "NEVER",
    });
  });
  it("ignores malformed or out-of-range viewports from the followed person", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    follow(h, "user-b");
    const handler = sockets[0].handlers.get("visible-bounds");
    for (const bounds of [
      [10, 20, 110],
      ["10", "20", "110", "70"],
      [10, NaN, 110, 70],
      [10, 20, Infinity, 70],
      [110, 20, 10, 70],
      [0, 0, 1e300, 1e300],
      [1e308, 0, 1.7e308, 70],
      null,
    ]) {
      handler({ drawingId: "drawing", userId: "user-b", bounds });
    }
    expect(h.editor.updateScene).not.toHaveBeenCalled();
    // A later valid viewport still applies.
    handler({
      drawingId: "drawing",
      userId: "user-b",
      bounds: [10, 20, 110, 70],
    });
    expect(h.editor.updateScene).toHaveBeenCalledTimes(1);
  });
  it("broadcasts its viewport on scroll and when a peer joins, keeping the last scroll of a burst", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const socket = sockets[0];
    const [[onScrollChange]] = h.editor.onScrollChange.mock.calls as any;
    // The first scroll is sent at once, saying we follow nobody.
    onScrollChange();
    expect(emitted(socket, "visible-bounds")).toEqual([
      { drawingId: "drawing", bounds: [0, 0, 100, 50], following: null },
    ]);
    // A burst of scrolls sends one trailing update after the throttle.
    onScrollChange();
    onScrollChange();
    expect(emitted(socket, "visible-bounds")).toHaveLength(1);
    vi.advanceTimersByTime(50);
    expect(emitted(socket, "visible-bounds")).toHaveLength(2);
    const peer = { id: "user-b", socketId: "socket-b", name: "B" };
    vi.advanceTimersByTime(50);
    // A newcomer gets our viewport without waiting for us to scroll.
    await act(async () => {
      socket.handlers.get("presence-update")([{ ...peer, isActive: true }]);
    });
    expect(emitted(socket, "visible-bounds")).toHaveLength(3);
    vi.advanceTimersByTime(50);
    // A presence change that adds nobody sends nothing.
    await act(async () => {
      socket.handlers.get("presence-update")([{ ...peer, isActive: false }]);
    });
    vi.advanceTimersByTime(50);
    expect(emitted(socket, "visible-bounds")).toHaveLength(3);
  });
  it("stays quiet while following and reports its viewport after unfollowing", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const socket = sockets[0];
    const userToFollow = { socketId: "user-b", username: "B" };
    h.setAppState({ userToFollow });
    // While following, our scrolls only mirror the leader; nothing is sent.
    const [[onScrollChange]] = h.editor.onScrollChange.mock.calls as any;
    onScrollChange();
    vi.advanceTimersByTime(50);
    expect(emitted(socket, "visible-bounds")).toEqual([]);
    // Unfollowing tells peers where we are now, and that we follow nobody.
    h.setAppState({ userToFollow: null });
    const [[onUserFollow]] = h.editor.onUserFollow.mock.calls as any;
    onUserFollow({ userToFollow, action: "UNFOLLOW" });
    expect(emitted(socket, "visible-bounds")).toHaveLength(1);
  });
  it("jumps to a person's last known viewport when following them", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    // A viewport arriving while we follow nobody is only remembered.
    sockets[0].handlers.get("visible-bounds")({
      drawingId: "drawing",
      userId: "user-b",
      bounds: [10, 20, 110, 70],
    });
    expect(h.editor.updateScene).not.toHaveBeenCalled();
    // Following them applies it straight away.
    follow(h, "user-b");
    const [[onUserFollow]] = h.editor.onUserFollow.mock.calls as any;
    onUserFollow({
      userToFollow: { socketId: "user-b", username: "B" },
      action: "FOLLOW",
    });
    expect(h.editor.updateScene).toHaveBeenCalledWith({
      appState: { scrollX: -10, scrollY: -20, zoom: { value: 2 } },
      captureUpdate: "NEVER",
    });
  });
  it("keeps following a person while any of their tabs remain", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const tab = (socketId: string) => ({
      id: "user-b",
      socketId,
      name: "B",
      color: "#00ff00",
      isActive: true,
    });
    await act(async () => {
      sockets[0].handlers.get("presence-update")([
        tab("socket-b1"),
        tab("socket-b2"),
      ]);
    });
    follow(h, "user-b");
    // One of their two tabs closes; the person, and so the follow, remain.
    await act(async () => {
      sockets[0].handlers.get("presence-update")([tab("socket-b2")]);
    });
    expect([...h.editor.getAppState().collaborators.keys()]).toEqual([
      "user-b",
    ]);
  });
  it("follows a chain to its leader and re-resolves when the chain changes", async () => {
    const h = makeHarness();
    await mount(h.Harness);
    const handler = sockets[0].handlers.get("visible-bounds");
    const view = (userId: string, following: string | null) =>
      handler({
        drawingId: "drawing",
        userId,
        bounds: [10, 20, 110, 70],
        following,
      });
    // We follow B, who follows A, so B's own viewport is not what we show.
    follow(h, "user-b");
    view("user-b", "user-a");
    expect(h.editor.updateScene).not.toHaveBeenCalled();
    // A leads the chain, so A's viewport is applied.
    view("user-a", null);
    expect(h.editor.updateScene).toHaveBeenCalledTimes(1);
    // Someone outside the chain changes nothing.
    view("user-x", null);
    expect(h.editor.updateScene).toHaveBeenCalledTimes(1);
    // B stops following, so B now leads and B's viewport is applied.
    view("user-b", null);
    expect(h.editor.updateScene).toHaveBeenCalledTimes(2);
    // A and B following each other leaves no leader, so nothing applies.
    view("user-a", "user-b");
    view("user-b", "user-a");
    expect(h.editor.updateScene).toHaveBeenCalledTimes(2);
    // Applying a viewport scrolls us, but a follower never re-broadcasts, so
    // a loop of followers cannot echo messages between each other.
    const [[onScrollChange]] = h.editor.onScrollChange.mock.calls as any;
    onScrollChange();
    vi.advanceTimersByTime(50);
    expect(emitted(sockets[0], "visible-bounds")).toEqual([]);
  });
});
describe("board default style from saved scenes", () => {
  const style = { strokeColor: "#1971c2", roughness: 0 };
  const mountWithStyleListener = async () => {
    const h = makeHarness();
    const onBoardDefaultStyle = vi.fn();
    Object.assign(h.input, {
      currentDrawingVersionRef: ref<number | null>(1),
      onBoardDefaultStyle,
    });
    await mount(h.Harness);
    return { h, onBoardDefaultStyle };
  };

  it("reports a peer's new board default without changing this editor's pen", async () => {
    const { h, onBoardDefaultStyle } = await mountWithStyleListener();
    sockets[0].handlers.get("element-update")({
      elements: [],
      persisted: true,
      version: 2,
      appState: {
        viewBackgroundColor: "#f8f9fa",
        defaultElementStyle: style,
      },
    });
    await flushFrames();
    expect(onBoardDefaultStyle).toHaveBeenLastCalledWith(style);
    const appliedAppState = h.editor.updateScene.mock.calls
      .map(([scene]: any[]) => scene.appState)
      .filter(Boolean);
    expect(appliedAppState).toEqual([{ viewBackgroundColor: "#f8f9fa" }]);
  });

  it("treats a saved scene without the key as a cleared board default", async () => {
    const { onBoardDefaultStyle } = await mountWithStyleListener();
    sockets[0].handlers.get("element-update")({
      elements: [],
      persisted: true,
      version: 2,
      appState: { viewBackgroundColor: "#ffffff" },
    });
    await flushFrames();
    expect(onBoardDefaultStyle).toHaveBeenLastCalledWith(null);
  });

  it("ignores the board default in an older saved scene", async () => {
    const { onBoardDefaultStyle } = await mountWithStyleListener();
    sockets[0].handlers.get("element-update")({
      elements: [],
      persisted: true,
      version: 1,
      appState: { defaultElementStyle: style },
    });
    await flushFrames();
    expect(onBoardDefaultStyle).not.toHaveBeenCalled();
  });
});
