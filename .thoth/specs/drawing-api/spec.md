# Drawing Api Specification

## Purpose

Durable behavior for drawing-api.

## Requirements

### Requirement: Conditional drawing reads

Drawing GET MUST support `omitPreview=1` with a `hasPreview` flag and return a strong ETag derived from the selected representation with `Cache-Control: private, no-cache`, evaluating `If-None-Match` only after identity and ownership checks so that 304 is returned only to the owning user.

#### Scenario: Conditional drawing reads

- **GIVEN** an owner who fetched a drawing and its ETag
- **WHEN** they re-request it with `If-None-Match` unchanged
- **THEN** the Worker returns 304 without a body, while another user replaying that ETag receives 404 and a rename changes the ETag

### Requirement: Compact and compressed drawing saves

Drawing PUT MUST accept gzip-encoded JSON bodies bounded by the 16 MiB decompressed limit and honor `Prefer: return=minimal` with a reduced response, keeping version-conflict semantics.

#### Scenario: Compact and compressed drawing saves

- **GIVEN** a gzip-encoded PUT with `Prefer: return=minimal` and the current version
- **WHEN** it is saved
- **THEN** the response is the reduced shape with the incremented version, and a stale version still yields 409

### Requirement: Drop-to-append preference

Account preferences MUST persist `appendDroppedDrawings` and report its default when unset.

#### Scenario: Drop-to-append preference

- **GIVEN** a user without stored preferences
- **WHEN** they set `appendDroppedDrawings` to true and reload preferences
- **THEN** the value is true and other users are unaffected

### Requirement: Scene delta saves

`PATCH /drawings/:id/scene` MUST apply a delta only to the owner's drawing at the stated `baseVersion`, commit it as a new immutable scene version with a history entry and one event, answer a stale base with 409 and `currentVersion`, and answer a delta that does not fit the saved scene with `DELTA_MISMATCH` without changing it.

#### Scenario: Scene delta saves

- **GIVEN** a drawing at version 3 open in two tabs
- **WHEN** one tab saves a delta based on version 3 and the other then sends another delta based on version 3
- **THEN** the first creates version 4 and the second receives 409 with `currentVersion` 4 and changes nothing

### Requirement: Metadata writes keep the scene version

Renaming, moving or saving the thumbnail of a drawing MUST NOT create a scene version or a history entry.

#### Scenario: Metadata writes keep the scene version

- **GIVEN** a drawing open in the editor at version 5
- **WHEN** it is renamed from the dashboard
- **THEN** its version stays 5 and the editor's next delta is accepted

### Requirement: History restore supersedes open copies

Restoring a snapshot MUST give every restored element a version newer than any saved one and keep the elements it removes as deletion tombstones.

#### Scenario: History restore supersedes open copies

- **GIVEN** a drawing open in a tab with elements added after a snapshot
- **WHEN** that snapshot is restored and the tab later saves an edit
- **THEN** the later elements stay deleted and the edit is saved
