# Operations and incident review

For deployment, create a staging environment, set unique secrets, keep PostgreSQL and FastAPI private, persist the media volume, and enable HTTPS through Caddy using STREAMSPHERE_DOMAIN. Set COOKIE_SECURE=1 for public HTTPS. Track readiness, HTTP error rate, job age, storage usage and processing load. Rotate signing keys while budgeting for player-session interruption. Require branch protection and review for entitlement and media key changes.

Back up the PostgreSQL database and private media together. Retain encrypted off-host copies. Restore both to a disposable environment and check playable asset mappings, playlist and subscription state. A local database restore does not establish production recovery performance.

## Incident drills

- **Replayed link**. Obtain a grant, expire its subscription in a disposable environment, and repeat a byte range request. The API suite expects 403.
- **Entitlement mismatch**. Correlate the request ID, account, tier and subscription deadline. Verify publisher status and whether the grant was tied to a different session.
- **Failed transcode**. Check job status, worker lease, file availability and FastAPI readiness. Correct the problem and retry the failed job. Verify one rendition exists.
- **Media outage or playback interruption**. Check the mount and current rendition. Restore the missing asset from backup, then issue a new grant.
- **High latency**. Compare API request times, storage read times and worker load. The demo serves bytes from the origin. CDN latency measurements require a configured CDN.
