# Editor Integration Specification

## Purpose

Durable behavior for editor-integration.

## Requirements

### Requirement: Pinned editor build

The frontend MUST depend on the exact published editor version `0.18.0-6917251`, with full commit, integrity and production provenance recorded in `upstream.json`; offline consistency validation MUST reject disagreement among the manifest, lockfile and provenance.

#### Scenario: Pinned editor build

- **GIVEN** the current production editor is `0.18.0-6917251`
- **WHEN** the update is installed and built
- **THEN** the exact version and matching full commit/integrity are recorded and the offline consistency check passes

### Requirement: Editor upstream drift status

Authenticated users MUST be able to see the built editor version and production drift status through Settings Advanced and the server-side comparison, preserving equal/newer/different/unavailable behavior for the updated pin without browser requests to third-party hosts.

#### Scenario: Editor upstream drift status

- **GIVEN** the pinned editor is `0.18.0-6917251`
- **WHEN** excalidraw.com reports a later build with another hash
- **THEN** `/api/system/editor` returns `newer` and Advanced shows an update

### Requirement: Collaboration between sessions of one account

Sessions of the same account MUST converge on elements and canvas settings through the HTTP transport while keeping unsaved local changes, and MUST NOT create a version when the scene equals the confirmed one.

#### Scenario: Collaboration between sessions of one account

- **GIVEN** two tabs with the same drawing
- **WHEN** one adds a shape and the other only receives it
- **THEN** both show the shape and exactly one new version exists

### Requirement: Account-scoped scene cache and drafts

Cached scenes and unsaved drafts MUST be readable only by the account that created them and MUST be removed when another account signs in.

#### Scenario: Account-scoped scene cache and drafts

- **GIVEN** a drawing edited offline by one account
- **WHEN** another account signs in on the same browser
- **THEN** it cannot see or save that draft
