# StreamSphere architecture

```mermaid
flowchart LR
  Browser --> Next["Next.js"]
  Next --> API["Express v1 API"]
  API --> DB["PostgreSQL / PGlite"]
  API --> Media["Private test media"]
  API --> Python["FastAPI recommendations and analytics"]
  DB --> Worker["Leased SQL worker"]
  Worker --> Python
  Python --> FFmpeg
  FFmpeg --> Media
```

```mermaid
erDiagram
  ACCOUNTS ||--o{ SESSIONS : owns
  ACCOUNTS ||--o| SUBSCRIPTIONS : has
  ACCOUNTS ||--o{ DEVICES : registers
  ACCOUNTS ||--o{ PLAY_SESSIONS : grants
  ACCOUNTS ||--o{ PLAYLIST : saves
  ACCOUNTS ||--o{ PROGRESS : watches
  TITLES ||--o{ ASSETS : ingests
  ASSETS ||--o| RENDITIONS : produces
  ASSETS ||--o| JOBS : processes
  TITLES ||--o{ PLAY_SESSIONS : plays
  TITLES ||--o{ PROGRESS : tracks
```

```mermaid
sequenceDiagram
  Viewer->>API: Request playback for device
  API->>PostgreSQL: Lock account, check title, plan and device count
  API-->>Viewer: Expiring signed grant and same-origin media URL
  Viewer->>API: Request video bytes
  API->>PostgreSQL: Check session, grant, asset and current entitlement
  API-->>Viewer: Authorized bytes or 403
  Viewer->>API: Save progress
  API->>PostgreSQL: Upsert viewing position
```

Private media is served by Express with no-store and a single HTTP byte range. Signed links are bound to login and account. Each upload is hashed and duplicate detection takes place under the title lock. Jobs have unique asset ownership and a timed claim. Each attempt writes a distinct output key. Only the current worker can mark its rendition ready. A failed job can be retried. FFmpeg results are shared through a mounted private directory. Python has no account or session tables.

Recommendations rank categories by observed watch seconds capped per history row, then sort by year and stable title ID. A cold-start user receives the catalog ordering. The local processing profile makes no predictive claims.
