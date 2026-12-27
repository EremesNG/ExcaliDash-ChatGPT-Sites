import { matchesRevision, reviseElement, type SceneBase } from "./sceneBase";

type Revision = ReturnType<typeof reviseElement>;

/**
 * Tells this tab's unsaved edits apart from content that came from elsewhere.
 * Some edits keep their revision metadata, so a newer saved copy cannot be
 * accepted or rejected by comparing versions alone.
 */
export const createLocalEdits = () => {
  const peerCopies = new Map<string, Revision>();
  // What this tab sent since its last answered save, live frames included.
  const sent = new Map<string, Revision[]>();
  let unansweredBase: number | null = null;

  const recordSent = (elements: readonly any[]) => {
    for (const element of elements) {
      const revision = reviseElement(element);
      // Changed here since the peer's copy: returning to it is an edit too.
      if (!matchesRevision(peerCopies.get(element.id), element))
        peerCopies.delete(element.id);
      // Only copies that share their metadata can be mistaken for each other.
      const similar = (sent.get(element.id) ?? []).filter(
        ({ version, versionNonce }) =>
          version === revision.version &&
          versionNonce === revision.versionNonce,
      );
      sent.set(element.id, [...similar, revision]);
    }
  };

  return {
    reset: () => {
      peerCopies.clear();
      sent.clear();
      unansweredBase = null;
    },
    /** Elements taken from a peer that are now on the canvas. */
    paintedFromPeer: (elements: readonly any[]) => {
      for (const element of elements) {
        peerCopies.set(element.id, reviseElement(element));
        sent.delete(element.id);
      }
    },
    recordSent,
    /** Starts a save, which may be committed before it is answered. */
    startSave: (baseVersion: number, elements: readonly any[]) => {
      unansweredBase = baseVersion;
      recordSent(elements);
      const included = new Set([...sent.values()].flat());
      return function onAnswered() {
        unansweredBase = null;
        // Peers build on this save now, so they cannot echo what preceded it.
        for (const [id, revisions] of sent) {
          const later = revisions.filter((revision) => !included.has(revision));
          if (later.length > 0) sent.set(id, later);
          else sent.delete(id);
        }
      };
    },
    /** Whether a save from this version may have been committed unanswered. */
    hasUnanswered: (baseVersion: number): boolean =>
      unansweredBase === baseVersion,
    /** Whether the canvas copy must stay instead of a newer saved one. */
    isUnsaved: (
      base: SceneBase | null | undefined,
      live: any,
      saved: any,
    ): boolean => {
      const isSame = (revision: Revision | undefined) =>
        matchesRevision(revision, live);
      if (isSame(reviseElement(saved))) return true;
      // Reading back something this tab sent: the canvas holds a later edit.
      if (sent.get(live.id)?.some((revision) => matchesRevision(revision, saved)))
        return true;
      return (
        !isSame(base?.elements.get(live.id)) && !isSame(peerCopies.get(live.id))
      );
    },
  };
};

export type LocalEdits = ReturnType<typeof createLocalEdits>;
