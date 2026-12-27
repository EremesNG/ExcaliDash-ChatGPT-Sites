# Change: upstream-0-8-0

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

- User request (verbatim): "Actualiza todo".
- User choices: adopt upstream's i18n system (en, fr, es, de, ja, zh) and layer the Sites strings on top; dependencies "Tratemos de respetar el upstream lo mas posible"; push and open PRs on the fork without merging. Publishing the Site is separate.
- The editor bump to `0.18.0-6917251` is a separate change and PR; this branch is stacked on it.
- Upstream v0.8.0 = `24a6137f57e8cfa67abf8054e2bb8bd44eb176d9`, merged with real git ancestry through `git merge`, mapping `backend/` to `upstream-backend/` and `docs/` to `upstream-docs/`.
- Browser QA on the local Worker found and fixed: a drawing saved just by opening it (`boundElements: null` turned into `[]`; image status turned from pending to saved), an empty save in a tab that received a peer's new element, and black strokes invisible in dark dashboard thumbnails (already present in `main`).
- Final review, round 1 (650bbd9): FAIL with three findings, all repaired by root: name or collection sent with a thumbnail created a scene version (S-2); a peer's saved edit with unchanged revision metadata was rejected and later overwritten (S-3); a delta rejected after an account switch fell back to a full save under the new account (S-4). A failed catch-up read is now retried. Accepted caution: closing a tab just after undoing an unsaved change may still add one empty version, as upstream does, because skipping that request could lose the undo while an earlier save is in flight.
- Final review, round 2 (95549f4): FAIL. The S-2 and S-4 repairs were confirmed; three cases of saved edits with unchanged revision metadata still failed (S-3): a slow read finishing after a newer version, decisions taken on receipt instead of when painting, and an image whose status also changed. Root replaced the receipt-time check instead of patching it: saved copies are kept apart from live frames and resolved when painted, and `localEdits.ts` tells unsaved local edits from content painted from a peer or sent by this tab. A temporary randomized simulation of two tabs (lost answers, slow reads, live frames, undone edits, deltas checked by the Worker's own `applyScenePatch`) failed 23 of 300 runs before and none of 2,200 after; it also exposed and fixed a conflict reload applying an older scene and an unanswered save followed by an undo. With the editor's normal revision bumps, 1,120 runs in which both tabs edit the same elements also converged. Remaining limit: if both tabs change the same element within the same second without any revision bump, one tab may show its own value until the next change.
- Final review, round 3 (172e795): FAIL with three findings (S-3). The user chose "Corregir y volver a revisar". Comparing with the v0.8.0 source, the first two also exist upstream; the third was in the Sites-only `localEdits.ts`. Repairs: staged saves are dropped as soon as a conflict reload has applied the same or a newer version, and the base only advances through versions above the confirmed one; a conflict read older than the canvas is discarded and the save retries from the canvas; sending a different value ends the peer's claim on an element. The simulation was extended with canvas settings, frames delayed up to 12 s and edits whose live frame is not sent. With normal revision bumps, every run converged when both tabs edit the same elements (300, was 298) and moving shapes lost nothing (400).
- Accepted limits: (a) if the answer to a save is lost and the user returns a canvas setting to its earlier value before the retry, the setting ends on the value that was saved, equal in both tabs (10 of 600 simulated runs with lost answers, none of 700 without them; upstream always takes the server's setting). (b) Edits that keep version and nonce can still diverge or lose the later value (about 2 to 4% of simulated runs, unchanged by this repair); this corrects the round 2 claim, whose simulation always sent live frames. The pinned editor bumps both in `mutateElement` and `newElementWith`, so ordinary edits do not reach it.

## Specs

### Intent

Synchronize the fork with ExcaliDash v0.8.0, keeping upstream's code as the base of every conflict and reapplying only the real Sites adaptations, and port to the Worker the API contracts that the 0.8.0 frontend uses.

### Non-goals

Publishing, hosted migrations or production data changes; follow mode; Socket.IO, Docker or nginx; API keys; shared collections with other people; the backup recovery export; changing the editor pin.

### Acceptance

- S-1: `frontend/` is upstream v0.8.0 plus the documented Sites adaptations; `upstream-backend/` and `upstream-docs/` equal the v0.8.0 trees minus the four `.env*.example` files; provenance and docs record v0.8.0.
- S-2: The Worker implements `PATCH /drawings/:id/scene` with upstream semantics on D1/R2: ownership, origin checks, optimistic concurrency with `currentVersion` in conflicts, `DELTA_MISMATCH` when the delta does not fit, an immutable scene per version and one event per commit. History restore supersedes the copies other tabs hold.
- S-3: Several tabs of one account converge through the HTTP transport without losing unsaved edits; canvas settings saved in another tab apply live unless there is an unsaved local change to the same setting; opening a drawing or receiving a peer's change does not create a version.
- S-4: Scene caches, drafts and in-memory caches belong to one account: another account never reads them, and pending saves never run under a different account.
- S-5: Application text comes from upstream's six languages with the Sites overlay complete in all six, and adapter errors are translated by their `code`.
- S-6: Slides, the presenter view, PDF/PowerPoint export, default element styles and dashboard thumbnails work with the pinned editor, which only exports `exportScene`.

## Decisions

**Review base tree**: 36a4db074e65e442334a067b9c1cb631b761addc
**Review candidate**: sha256:2bb5a40b3540f0cd49555b607dbf0967458b00b53bf3bce3c568d44663728876

- Live canvas settings reverse the user's 2026-11-24 decision for 0.7.0 (peer settings only on reload). The reason for that decision, a poll reapplying the client's own unacknowledged save, no longer applies: upstream's `SceneBase` keeps the last confirmed state for a three-way comparison and the transport ignores the session's own events. The user must be told at delivery.
- Metadata and thumbnail writes keep the scene version, as upstream does; competing renames are last-writer-wins unless the request sends a `version`.
- Full-scene saves and deltas over 512 KB emit `scene-saved` without content; peers then read the saved scene.
- A save whose patch is empty against the confirmed version is not sent.
- Thumbnails stay in an `<img>` because the Worker does not sanitize SVG; fonts are embedded and the dark filter is applied by `SitesPreviewImage`.

## Risks

- R-1: The new scene PATCH, metadata, preview and restore paths could weaken ownership, origin or optimistic-concurrency guarantees, or lose scene data under concurrent writes (S-2).
- R-2: Delta collaboration over polling could lose, resurrect or silently overwrite edits between tabs, or mark unsaved edits as saved (S-3).
- R-3: Persistent IndexedDB scenes and drafts could leak to, or be saved under, another account in the same browser (S-4).

## Deltas

- `ADDED drawing-api` **Scene delta saves** — `PATCH /drawings/:id/scene` MUST apply a delta only to the owner's drawing at the stated `baseVersion`, commit it as a new immutable scene version with a history entry and one event, answer a stale base with 409 and `currentVersion`, and answer a delta that does not fit the saved scene with `DELTA_MISMATCH` without changing it.
  - GIVEN a drawing at version 3 open in two tabs; WHEN one tab saves a delta based on version 3 and the other then sends another delta based on version 3; THEN the first creates version 4 and the second receives 409 with `currentVersion` 4 and changes nothing.
- `ADDED drawing-api` **Metadata writes keep the scene version** — Renaming, moving or saving the thumbnail of a drawing MUST NOT create a scene version or a history entry.
  - GIVEN a drawing open in the editor at version 5; WHEN it is renamed from the dashboard; THEN its version stays 5 and the editor's next delta is accepted.
- `ADDED drawing-api` **History restore supersedes open copies** — Restoring a snapshot MUST give every restored element a version newer than any saved one and keep the elements it removes as deletion tombstones.
  - GIVEN a drawing open in a tab with elements added after a snapshot; WHEN that snapshot is restored and the tab later saves an edit; THEN the later elements stay deleted and the edit is saved.
- `ADDED editor-integration` **Collaboration between sessions of one account** — Sessions of the same account MUST converge on elements and canvas settings through the HTTP transport while keeping unsaved local changes, and MUST NOT create a version when the scene equals the confirmed one.
  - GIVEN two tabs with the same drawing; WHEN one adds a shape and the other only receives it; THEN both show the shape and exactly one new version exists.
- `ADDED editor-integration` **Account-scoped scene cache and drafts** — Cached scenes and unsaved drafts MUST be readable only by the account that created them and MUST be removed when another account signs in.
  - GIVEN a drawing edited offline by one account; WHEN another account signs in on the same browser; THEN it cannot see or save that draft.
- `ADDED localization` **Supported languages** — The interface MUST offer English, French, Spanish, German, Japanese and Chinese, and every Sites-only text and adapter error MUST exist in all six.
  - GIVEN a user who selects Japanese; WHEN they open the Sites share notice or receive an adapter error; THEN the text is Japanese.

## Plan

Merge upstream, resolve each conflict from upstream's version, port the Worker contracts, adapt the tests, then verify in the browser against the local Worker.

- [x] S-1: Merge v0.8.0, replace the reference trees and update provenance and docs
  - Owner: root
  - Writes: `frontend/`, `upstream-backend/`, `upstream-docs/`, `docs/`, `upstream.json`, `README.md`, `AGENTS.md`
  - Check: tree comparison with v0.8.0, public-source and editor-upstream checks, build and both TypeScript projects
- [x] S-2: Port the scene PATCH, metadata, preview, events and restore contracts to the Worker
  - Owner: root
  - Writes: `server/`, `tests/adapter.integration.mjs`
  - Check: `npm run test:adapter`
- [x] S-3: Adapt the polling transport and the delta collaboration
  - Owner: root
  - Writes: `frontend/src/api/sitesSocket.ts`, `frontend/src/pages/editor/`, `frontend/src/utils/sync.ts`, `frontend/tests/`
  - Check: `sites-transport`, `editor-save-safety` and `editor-collaboration-safety` tests, plus two-tab browser QA with event traces
- [x] S-4: Keep caches, drafts and saves scoped to one account
  - Owner: root
  - Writes: `frontend/src/utils/`, `frontend/src/context/AuthContext.tsx`, `frontend/src/pages/editor/useEditorPersistence.ts`
  - Check: `sites-drawing-cache`, scene cache and save-safety tests
- [x] S-5: Layer the Sites strings and error translations on upstream's six languages
  - Owner: root
  - Writes: `frontend/src/i18n/`, `frontend/src/api/client.ts`, `server/error-codes.ts`
  - Check: `sites-i18n` tests and TypeScript completeness
- [x] S-6: Adapt slides, exports, previews and default styles to `exportScene`
  - Owner: root
  - Writes: `frontend/src/pages/editor/slides/`, `frontend/src/utils/renderPreview.ts`, `frontend/src/components/SitesPreviewImage.tsx`
  - Check: rendering tests and browser QA of the presenter, both exports, default styles and light and dark thumbnails

## Authorization

The user asked for the update and chose delivery by unmerged PRs. No separate plan review was requested.

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

## Verification

**Oracle envelope**:

```thoth-result
PENDING
```

- S-1: PENDING | check | evidence
- S-2: PENDING | check | evidence
- S-3: PENDING | check | evidence
- S-4: PENDING | check | evidence
- S-5: PENDING | check | evidence
- S-6: PENDING | check | evidence
- Source: server/api.ts | sha256:1d999d04f3b1b972cb69588735a34942ccc9bc366b728fb200780a68adb16cde
- Source: server/scene.ts | sha256:318f5d0d1070b381cb28b4172bcfeb7a4122a66d1050c7b3b8eeeae295a5e79d
- Source: frontend/src/api/sitesSocket.ts | sha256:d4faa788cd0eb5e2f5fb93c2b07985f4219a7bcd4ff1bb825fa1c011d7ad6cd5
- Source: frontend/src/pages/editor/useEditorPersistence.ts | sha256:af579554968c8afd49e81eb8541b1322f625e969b235a67dc45c19809969fd65
- Source: frontend/src/pages/editor/useEditorCollaboration.ts | sha256:d67b7411a5c5b5998159a499a7c1b88af3cb4a82f914554f44dc999903f116f8
- Source: .thoth/specs/drawing-api/spec.md | sha256:5c24b2a8ae90e708e7dfae3c1a97022ce91e08f1c0019eb4149998150f5fa52f
- Source: .thoth/specs/editor-integration/spec.md | sha256:eebb1bb9dcd032da408b44599750a3718c2d8b30079145e7e9649368c400af1b
- Source: .thoth/specs/localization/spec.md | sha256:404be216b3ce25be5cd5ae2a8bab0583a2753de15f43704036d6d4f4eda97d74

**Archive**: PENDING
