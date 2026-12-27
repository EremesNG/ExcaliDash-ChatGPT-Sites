# ExcaliDash v0.8.0 in Sites

Upstream: [ZimengXiong/ExcaliDash v0.8.0](https://github.com/ZimengXiong/ExcaliDash/releases/tag/v0.8.0), published December 24, 2026, commit `24a6137f57e8cfa67abf8054e2bb8bd44eb176d9`. See the [full comparison from v0.7.0](https://github.com/ZimengXiong/ExcaliDash/compare/v0.7.0...v0.8.0).

## Adapted for Sites

- **Slides:** frames become slides, with a panel, a presenter view for a second screen and PDF/PowerPoint export. They render through `exportScene` because the pinned editor does not export `exportToSvg` or `exportToCanvas`.
- **Delta saves:** the Worker implements `PATCH /drawings/:id/scene` on D1/R2, including `DELTA_MISMATCH`, `currentVersion` in conflicts and the scene deltas other tabs apply. Canvas settings saved in another tab now apply live unless they have an unsaved local change.
- **Local cache and drafts:** scenes and unsaved edits are kept in IndexedDB per account, so a drawing opens faster and edits survive a crash or an offline tab. Signing in with another account removes them.
- **Default style for new shapes:** per account in Settings and per board from the editor menu ([#357 by @kr8vka0z](https://github.com/ZimengXiong/ExcaliDash/pull/357)).
- **Translations:** upstream's English, French, Spanish, German, Japanese and Chinese replace the Sites dictionaries ([#327 by @3zmana](https://github.com/ZimengXiong/ExcaliDash/pull/327)). Sites-only text and API errors live in `frontend/src/i18n/sites/`, in all six languages.
- **History:** restoring supersedes the copies other tabs hold instead of asking them to reload, and preview fixes apply ([#227 by @evandrocoan](https://github.com/ZimengXiong/ExcaliDash/pull/227)).
- Renaming, moving or saving a thumbnail no longer creates a drawing version or a history entry.
- Dashboard, rename, accessibility and import fixes, including case-insensitive extensions ([#356](https://github.com/ZimengXiong/ExcaliDash/pull/356), [#374](https://github.com/ZimengXiong/ExcaliDash/pull/374), [#375](https://github.com/ZimengXiong/ExcaliDash/pull/375)).

## Differences from upstream

- Follow mode stays excluded: the HTTP transport does not carry viewports.
- Thumbnails are shown in an `<img>` with embedded fonts instead of inline SVG, because the Worker does not sanitize SVG. They now also follow the dark theme, as upstream's do.
- Element changes are detected from their full content, so fields added by the newer pinned editor are not missed. A save with nothing new is not sent, so opening a drawing with images does not add a version.
- In-memory caches and conditional reads are scoped by account and cleared on identity changes.
- Upstream's "Extra bold" default stroke has no equivalent preset in the pinned editor and leaves its stroke width unchanged.
- The backup recovery export (`recovery=1`) is not offered.
- Some import and export messages are only available in English, as in upstream.

## Reference only

Sites does not port moving drawings into shared collections, API-key file access, local registration changes, Socket.IO, Docker or nginx changes. The Node backend and upstream documentation are retained as references, not run by Sites. The [upstream release notes](https://github.com/ZimengXiong/ExcaliDash/releases) retain contributor credits; the original LGPL-3.0 license is in [LICENSE](../LICENSE).
