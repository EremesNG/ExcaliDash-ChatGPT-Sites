// Socket.IO-shaped transport over authenticated HTTP, which Sites supports.
// Autosave stays authoritative: lost events are recovered from the saved scene.
import { getAuthSessionGeneration } from "../utils/authSession";
import { uuidv4 } from "../utils/uuid";
import { api } from "./client";
import { getDrawing } from "./drawings";

const POLL_MS = 1000;
const RETRY_MS = 250;
const CURSOR_MS = 250;
const SCENE_READ_MS = 5000;
const PEER_TIMEOUT_MS = 15_000;
const DEFAULT_COLOR = "#6366f1";

// The Worker accepts only these; anything else, such as follow mode's
// `visible-bounds`, is dropped here.
const SENT_EVENTS = new Set(["element-update", "cursor-move", "user-activity"]);
// The Worker records one of these with every new scene version.
const SAVE_EVENTS = new Set(["scene-delta", "scene-saved"]);

type Listener = (...args: any[]) => void;
type RoomEvent = {
  id: number;
  sessionId: string;
  event: string;
  payload: any;
  createdAt: number;
};
type SeenPeer = {
  id: string;
  socketId: string;
  name: string;
  color: string;
  initials: string;
  isActive: boolean;
  lastSeen: number;
};

const mergeElementUpdates = (queued: any, next: any) => ({
  ...queued,
  ...next,
  elements: [
    ...new Map(
      [...(queued.elements ?? []), ...(next.elements ?? [])].map(
        (element: any) => [element.id, element],
      ),
    ).values(),
  ],
  files: { ...queued.files, ...next.files },
  elementOrder: next.elementOrder ?? queued.elementOrder,
});

export function io(_url?: unknown, _options?: unknown): any {
  const listeners = new Map<string, Set<Listener>>();
  const pending = new Map<string, any>();
  const people = new Map<string, SeenPeer>();
  const authGeneration = getAuthSessionGeneration();
  const sessionId = uuidv4();
  let drawingId = "";
  let me: Record<string, unknown> = {};
  // Null until the first poll, which only finds where to start: its events
  // predate the scene read that follows joining.
  let since: number | null = null;
  let acknowledgeJoin: Listener | null = null;
  let closed = false;
  let sending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastCursor = 0;
  let sceneVersion: number | null = null;
  let lastSceneRead = 0;

  const isActive = () =>
    !closed && authGeneration === getAuthSessionGeneration();
  const dispatch = (event: string, ...args: any[]) =>
    listeners.get(event)?.forEach((listener) => listener(...args));

  const send = async () => {
    if (sending || !isActive() || !drawingId) return;
    sending = true;
    try {
      for (const [event, payload] of pending) {
        if (!isActive()) break;
        pending.delete(event);
        await api.post(`/drawings/${drawingId}/events?sessionId=${sessionId}`, {
          event,
          payload,
        });
      }
    } catch {
      // Autosave and the saved-scene read recover the update.
    } finally {
      sending = false;
      if (pending.size > 0 && isActive()) setTimeout(send, RETRY_MS);
    }
  };

  const receive = (event: RoomEvent) => {
    // Our own saves are already on the canvas; reading them back could undo a
    // change made since.
    const isOwn = event.sessionId === sessionId;
    if (
      (isOwn && SAVE_EVENTS.has(event.event)) ||
      (event.event === "scene-delta" &&
        event.payload.baseVersion === sceneVersion)
    ) {
      sceneVersion = event.payload.version;
    }
    if (isOwn) return;
    if (SENT_EVENTS.has(event.event)) {
      const known = people.get(event.sessionId);
      people.set(event.sessionId, {
        id: event.sessionId,
        socketId: event.sessionId,
        name: event.payload.username || "ChatGPT",
        color: event.payload.color || known?.color || DEFAULT_COLOR,
        initials: "CH",
        isActive: true,
        lastSeen: Date.now(),
      });
    }
    dispatch(event.event, event.payload);
  };

  const updatePresence = () => {
    for (const [id, peer] of people) {
      if (Date.now() - peer.lastSeen > PEER_TIMEOUT_MS) people.delete(id);
    }
    dispatch("presence-update", [...people.values()]);
  };

  // A peer's save without a `scene-delta` (whole-scene PUTs, restores, deltas
  // too large for an event) only shows up as a newer version.
  const readSavedScene = async (version: number) => {
    if (sceneVersion === null || version <= sceneVersion) return;
    if (Date.now() - lastSceneRead < SCENE_READ_MS) return;
    lastSceneRead = Date.now();
    const scene = await getDrawing(drawingId, { omitPreview: true });
    if (!isActive()) return;
    sceneVersion = scene.version;
    dispatch("element-update", {
      elements: scene.elements,
      files: scene.files,
      appState: scene.appState,
      version: scene.version,
      persisted: true,
    });
  };

  const poll = async () => {
    if (!isActive() || !drawingId) return;
    try {
      const { data } = await api.get<{ events: RoomEvent[]; version: number }>(
        `/drawings/${drawingId}/events`,
        { params: { sessionId, since: since ?? 0 } },
      );
      if (!isActive()) return;
      if (!socket.connected) {
        socket.connected = true;
        dispatch("connect");
      }
      const isFirstPoll = since === null;
      since = data.events.reduce(
        (last, event) => Math.max(last, event.id),
        since ?? 0,
      );
      if (!isFirstPoll) data.events.forEach(receive);
      if (acknowledgeJoin) {
        // The editor compares this version with its own and reads the scene if
        // they differ, so newer saves are the only ones left to watch for.
        const acknowledge = acknowledgeJoin;
        acknowledgeJoin = null;
        sceneVersion = data.version;
        acknowledge({
          user: { ...me, id: sessionId },
          version: data.version,
        });
      }
      updatePresence();
      await readSavedScene(data.version);
    } catch {
      if (socket.connected) {
        socket.connected = false;
        dispatch("disconnect");
      }
    } finally {
      if (isActive()) timer = setTimeout(poll, POLL_MS);
    }
  };

  const joinRoom = (payload: any, onJoined?: Listener) => {
    const changed = drawingId !== payload.drawingId;
    drawingId = payload.drawingId;
    me = payload.user;
    acknowledgeJoin = onJoined ?? null;
    if (!changed) return;
    clearTimeout(timer);
    void poll();
  };

  const socket: any = {
    id: sessionId,
    connected: true,
    on(event: string, listener: Listener) {
      const registered = listeners.get(event) ?? new Set();
      listeners.set(event, registered.add(listener));
      return socket;
    },
    off(event: string, listener?: Listener) {
      if (listener) listeners.get(event)?.delete(listener);
      else listeners.delete(event);
      return socket;
    },
    emit(event: string, payload: any, onJoined?: Listener) {
      if (!isActive()) return socket;
      if (event === "join-room") {
        joinRoom(payload, onJoined);
        return socket;
      }
      if (!SENT_EVENTS.has(event)) return socket;
      if (event === "cursor-move") {
        if (Date.now() - lastCursor < CURSOR_MS) return socket;
        lastCursor = Date.now();
      }
      const queued = pending.get(event);
      pending.set(
        event,
        event === "element-update" && queued
          ? mergeElementUpdates(queued, payload)
          : payload,
      );
      void send();
      return socket;
    },
    disconnect() {
      closed = true;
      clearTimeout(timer);
      socket.connected = false;
      listeners.clear();
      pending.clear();
    },
  };
  return socket;
}
