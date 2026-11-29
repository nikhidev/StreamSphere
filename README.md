# StreamSphere

StreamSphere is a streaming assessment project with a catalog, password-based role workspaces, protected playback, watch progress, playlists, sandbox subscriptions, and a content studio.

![StreamSphere catalog with discovery filters and featured title](docs/images/catalog.png)

## Run locally on Windows

Use Node.js 20.9+, npm, Python 3.12 and PowerShell. In the project folder:

```powershell
npm.cmd ci
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r services\processing\requirements.txt
pwsh -File ops/start-local.ps1 -Processing
```

Keep FastAPI running in the first terminal. In a second terminal run:

```powershell
pwsh -File ops/start-local.ps1
```

Open [StreamSphere](http://127.0.0.1:4468/). The launcher generates distinct demo passwords in the ignored `.data/local-accounts.json` file. Choose the corresponding role at sign-in. Each environment needs its own secrets. For a compiled preview run `npm run build` and then `pwsh -File ops/start-local.ps1 -Production`.

## Walkthrough

- **Viewer** username `viewer` starts with Plus. Open **Into the Blue**, add it to My list, play it, and check **My library** for watch progress.
- **Viewer** username `guest` starts expired. Free titles work after sign-in, while Plus titles require an active sandbox subscription.
- **Content editor** username `editor` can create a draft, upload a test clip, and publish a ready rendition.
- **Media operations** username `operations` can inspect processing and retry failed jobs. **Subscription support** username `support` sees viewer subscription states. **Administrator** username `admin` can access the staff screens.

Use the bundled short MP4 files in `media-seed` to test uploads. The application seeds four fictional short titles. Their test clips animate illustrative stills and have no audio. The source photos are credited below.

## Architecture and tests

| Component | Responsibility |
| --- | --- |
| Next.js, React, TanStack Query | Catalog, role workspaces, player and library |
| Express, Zod, PostgreSQL | Sessions, records, playback grants and job ownership |
| FastAPI and FFmpeg | Media validation, 540p H.264 rendition, JPEG thumbnail, recommendations and viewing aggregates |
| PostgreSQL job queue | Duplicate detection, worker leases and controlled retry |

Each stream request verifies the HMAC signature, expiry, login session, title visibility, rendition and current entitlement. Grants last at most two minutes, are bound to the issuing session, and support at most two active device identifiers per account. A player on the same device replaces its earlier grant. The server cannot revoke bytes a client has already received.

```powershell
npm.cmd test
.venv\Scripts\python.exe -m pytest -q services/processing
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

Use `BROWSER_CHANNEL=msedge` for the installed Windows browser. For the real FFmpeg test, run FastAPI and set `PROCESSING_URL` and `SERVICE_KEY`, then run `npm run test:pipeline`. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database for native SQL checks. See [architecture](docs/architecture.md), [operations](docs/operations.md), [OpenAPI](docs/openapi.json) and [Postman](docs/streamsphere.postman_collection.json).

## Compose and scope

Copy [.env.example](.env.example) to `.env`, set unique secrets and run `docker compose up --build -d`. The web service uses native PostgreSQL and a separate worker in Compose. The local preview uses PGlite unless `DATABASE_URL` is set. FFmpeg jobs have bounded inputs, runtime and output duration. PostgreSQL job leasing is used in place of Redis for this local implementation.

Protected delivery is an origin-hosted signed URL simulation. External object storage, CDN, DRM, payment webhooks, and email are pending. There is no real billing. Public hosting, hosted GitHub Actions runs and production monitoring require separate evidence.

## Media credits

Illustrative photos and derived test clips use Unsplash images for [Above the Timberline](https://images.unsplash.com/photo-1464822759023-fed622ff2c3b), [Into the Blue](https://images.unsplash.com/photo-1473116763249-2faaef81ccda), [After the Last Train](https://images.unsplash.com/photo-1519608487953-e999c86e7455) and [The Quiet Grove](https://images.unsplash.com/photo-1448375240586-882707db888b).
