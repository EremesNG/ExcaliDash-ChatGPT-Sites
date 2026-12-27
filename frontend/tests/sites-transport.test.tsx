import { afterEach, beforeEach, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  events: [] as any[],
  version: 1,
  scene: { version: 1, elements: [] as any[], files: {}, appState: {} },
}));
vi.mock("../src/api/client", () => ({
  api: {
    get: vi.fn(async (_path: string, { params }: any) => ({
      data: {
        events: server.events.filter(({ id }) => id > params.since),
        version: server.version,
      },
    })),
    post: vi.fn(async () => ({ data: { ok: true } })),
  },
}));
vi.mock("../src/api/drawings", () => ({ getDrawing: vi.fn(async () => server.scene) }));
vi.mock("../src/utils/uuid", () => ({ uuidv4: () => "test-session" }));
import { api } from "../src/api/client";
import { getDrawing } from "../src/api/drawings";
import { io } from "../src/api/sitesSocket";

let socket: any;
const event = (id: number, name: string, payload = {}, sessionId = "peer") =>
  server.events.push({ id, event: name, payload, sessionId, createdAt: Date.now() });
const join = async () => {
  socket = io();
  const joined = vi.fn();
  socket.emit("join-room", { drawingId: "drawing", user: { id: "me", name: "Me" } }, joined);
  await vi.advanceTimersByTimeAsync(1);
  return joined;
};
const nextPoll = () => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.assign(server, { events: [], version: 1 });
});
afterEach(() => {
  socket?.disconnect();
  vi.useRealTimers();
});

it("joins with the saved version and delivers only later events, once", async () => {
  event(1, "scene-delta", { baseVersion: 0, version: 1 });
  const joined = await join();
  const received = vi.fn();
  socket.on("scene-delta", received);
  expect(joined).toHaveBeenCalledExactlyOnceWith({
    user: { id: "test-session", name: "Me" },
    version: 1,
  });
  const delta = { baseVersion: 1, version: 2, upserts: [], removedIds: [] };
  event(2, "scene-delta", delta);
  server.version = 2;
  await nextPoll();
  await nextPoll();
  expect(received).toHaveBeenCalledExactlyOnceWith(delta);
  expect(getDrawing).not.toHaveBeenCalled();
});

it("reads the saved scene after a peer's save without a delta", async () => {
  await join();
  const received = vi.fn();
  socket.on("element-update", received);
  event(1, "scene-saved", { version: 2 });
  server.version = 2;
  server.scene = { version: 2, elements: [{ id: "peer" }], files: {}, appState: { gridSize: 40 } };
  await vi.advanceTimersByTimeAsync(6000);
  expect(getDrawing).toHaveBeenCalledOnce();
  expect(received).toHaveBeenCalledExactlyOnceWith({ ...server.scene, persisted: true });
});

it.each(["scene-saved", "scene-delta"])("does not read back its own %s", async (name) => {
  await join();
  const received = vi.fn();
  socket.on(name, received);
  event(1, name, { baseVersion: 1, version: 2 }, "test-session");
  server.version = 2;
  await vi.advanceTimersByTimeAsync(6000);
  expect(received).not.toHaveBeenCalled();
  expect(getDrawing).not.toHaveBeenCalled();
});

it("rejoins with the current version after losing the connection", async () => {
  const joined = await join();
  const disconnected = vi.fn();
  socket.on("disconnect", disconnected);
  socket.on("connect", () =>
    socket.emit("join-room", { drawingId: "drawing", user: { id: "me", name: "Me" } }, joined),
  );
  vi.mocked(api.get).mockRejectedValueOnce(new Error("offline"));
  await nextPoll();
  expect(disconnected).toHaveBeenCalledOnce();
  server.version = 7;
  await nextPoll();
  expect(joined).toHaveBeenLastCalledWith(expect.objectContaining({ version: 7 }));
});

it("merges queued element updates without losing their order or files", async () => {
  await join();
  let finish!: () => void;
  vi.mocked(api.post).mockImplementationOnce(
    () => new Promise((resolve) => { finish = () => resolve({ data: {} } as never); }),
  );
  const update = (elements: any[], extra = {}) =>
    socket.emit("element-update", { elements, files: undefined, elementOrder: undefined, ...extra });
  update([{ id: "a", version: 1 }]);
  update([{ id: "b", version: 1 }], { elementOrder: ["a", "b"], files: { photo: {} } });
  update([{ id: "b", version: 2 }]);
  finish();
  await vi.advanceTimersByTimeAsync(300);
  expect(api.post).toHaveBeenCalledTimes(2);
  expect((vi.mocked(api.post).mock.calls[1] as any)[1].payload).toEqual({
    elements: [{ id: "b", version: 2 }],
    elementOrder: ["a", "b"],
    files: { photo: {} },
  });
});

it("sends only the events the Worker relays", async () => {
  await join();
  socket.emit("visible-bounds", { bounds: [0, 0, 1, 1] });
  socket.emit("user-activity", { isActive: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(vi.mocked(api.post).mock.calls.map(([, body]: any) => body.event)).toEqual(["user-activity"]);
});
