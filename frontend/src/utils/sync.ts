const isUnset = (value: unknown) =>
  value == null || (Array.isArray(value) && value.length === 0);

/**
 * Compare the complete JSON content shared by peers, including nested bindings,
 * custom data and fields added by newer editor builds than upstream's. Object
 * keys are sorted so wire round-trips and property insertion order don't create
 * edits; arrays keep their order. Revision metadata is compared separately.
 * An element's unset properties count as absent: the editor turns null
 * `boundElements` into [] on load, which would save a drawing just by opening it.
 */
export const snapshotElementContent = (element: any): string => {
  if (!element || typeof element !== "object") return "";
  const {
    version: _version,
    versionNonce: _nonce,
    updated: _updated,
    ...content
  } = element;
  return JSON.stringify(content, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .filter((key) => value !== content || !isUnset(value[key]))
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
};

export const matchesElementContent = (
  previous: ReturnType<typeof snapshotElementContent>,
  element: any,
  status: unknown = element?.status,
): boolean =>
  previous ===
  snapshotElementContent(
    status === element?.status ? element : { ...element, status },
  );

export const reconcileElements = (
  localElements: readonly any[],
  remoteElements: readonly any[],
  localAppState?: any,
  preferLocalOnEqual:
    | boolean
    | ((localEl: any, remoteEl: any) => boolean) = false,
): any[] => {
  const localMap = new Map<string, any>();

  localElements.forEach((el) => {
    localMap.set(el.id, el);
  });

  const getVersion = (element: any) => element?.version ?? 0;
  const getVersionNonce = (element: any) => element?.versionNonce ?? 0;
  const getUpdated = (element: any) => {
    const value = element?.updated;
    return typeof value === "number" ? value : Number(value) || 0;
  };

  remoteElements.forEach((remoteEl) => {
    const localEl = localMap.get(remoteEl.id);

    if (!localEl) {
      localMap.set(remoteEl.id, remoteEl);
      return;
    }

    if (
      localEl.id === localAppState?.editingTextElement?.id ||
      localEl.id === localAppState?.resizingElement?.id ||
      localEl.id === localAppState?.newElement?.id
    ) {
      return;
    }

    const remoteVersion = getVersion(remoteEl);
    const localVersion = getVersion(localEl);
    if (remoteVersion !== localVersion) {
      if (remoteVersion > localVersion) localMap.set(remoteEl.id, remoteEl);
      return;
    }

    // Excalidraw resolves concurrent versions by the lowest nonce. Arrival
    // order and peers' wall clocks must not make equal-version edits diverge.
    const remoteNonce = getVersionNonce(remoteEl);
    const localNonce = getVersionNonce(localEl);
    if (remoteNonce !== localNonce) {
      if (remoteNonce < localNonce) localMap.set(remoteEl.id, remoteEl);
      return;
    }

    const remoteUpdated = getUpdated(remoteEl);
    const localUpdated = getUpdated(localEl);
    if (remoteUpdated !== localUpdated) {
      if (remoteUpdated > localUpdated) localMap.set(remoteEl.id, remoteEl);
      return;
    }

    // An HTTP snapshot may predate a live interaction with equal metadata.
    // Socket frames still accept changing content in their delivery order.
    if (preferLocalOnEqual === true) return;

    // If the metadata says "equal" but content differs, accept the remote element.
    // This enables live shape creation/move frames that don't bump version fields.
    if (
      !matchesElementContent(snapshotElementContent(localEl), remoteEl) &&
      !(preferLocalOnEqual && preferLocalOnEqual(localEl, remoteEl))
    ) {
      localMap.set(remoteEl.id, remoteEl);
    }
  });

  return Array.from(localMap.values());
};

export const applyElementOrder = (
  elements: readonly any[],
  elementOrder: readonly string[] | undefined | null,
): any[] => {
  if (!Array.isArray(elementOrder) || elementOrder.length === 0)
    return [...elements];

  const byId = new Map<string, any>();
  for (const el of elements) {
    if (el && typeof el.id === "string") byId.set(el.id, el);
  }

  const ordered: any[] = [];
  const seen = new Set<string>();

  for (const id of elementOrder) {
    const el = byId.get(id);
    if (!el) continue;
    ordered.push(el);
    seen.add(id);
  }

  // Preserve any elements not mentioned in the remote ordering (e.g. local-only elements)
  // by appending them in their existing order.
  for (const el of elements) {
    const id = el?.id;
    if (typeof id !== "string") continue;
    if (seen.has(id)) continue;
    ordered.push(el);
  }

  return ordered;
};

type ElementRevision = {
  version: number;
  versionNonce: number;
  updated: number | null;
};

const getElementRevision = (element: any): ElementRevision => ({
  version: element?.version || 1,
  versionNonce: element?.versionNonce ?? 0,
  updated: typeof element?.updated === "number" ? element.updated : null,
});

export const captureElementRevisions = (
  elements: readonly any[],
): Map<string, ElementRevision> =>
  new Map(
    elements
      .filter((element) => typeof element?.id === "string")
      .map((element) => [element.id, getElementRevision(element)]),
  );

export type CommittedScene = ReturnType<typeof createCommittedScene>;

export const createCommittedScene = () => {
  let committedVersion: number | null = null;
  let revisions = new Map<string, ElementRevision>();
  let removed = new Map<string, ElementRevision>();

  const reset = (version: number | null, elements: readonly any[]) => {
    committedVersion = version;
    revisions = captureElementRevisions(elements);
    removed = new Map();
  };

  const commit = (
    version: number,
    next: Map<string, ElementRevision>,
  ): boolean => {
    if (committedVersion !== null && version <= committedVersion) return false;
    let hasRemovals = false;
    revisions.forEach((revision, id) => {
      if (next.has(id)) return;
      removed.set(id, revision);
      hasRemovals = true;
    });
    next.forEach((_revision, id) => removed.delete(id));
    revisions = next;
    committedVersion = version;
    return hasRemovals;
  };

  const commitChanges = (
    version: number,
    upserts: Map<string, ElementRevision>,
    removedIds: readonly string[],
  ): boolean => {
    const next = new Map(revisions);
    removedIds.forEach((id) => next.delete(id));
    upserts.forEach((revision, id) => next.set(id, revision));
    return commit(version, next);
  };

  const withoutRemoved = <T extends readonly any[]>(
    elements: T,
    appState?: any,
  ): T | any[] => {
    if (removed.size === 0) return elements;
    const activeIds = [
      appState?.editingTextElement?.id,
      appState?.resizingElement?.id,
      appState?.newElement?.id,
    ];
    return elements.filter((element) => {
      const base = removed.get(element?.id);
      if (!base || activeIds.includes(element.id)) return true;
      const current = getElementRevision(element);
      if (current.version !== base.version)
        return current.version > base.version;
      return (
        current.versionNonce !== base.versionNonce ||
        (base.updated !== null && current.updated !== base.updated)
      );
    });
  };

  return { reset, commit, commitChanges, withoutRemoved };
};
