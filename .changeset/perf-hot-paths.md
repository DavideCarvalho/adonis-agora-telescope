---
"@adonis-agora/telescope": patch
"@adonis-agora/telescope-ui": patch
---

Performance sweep across the recording, storage, and dashboard read paths: cheaper redaction fast paths and request capture, faster query/cache/log/http/redis watchers, batched ingest ALS work and heartbeat writes, Lucid duplicate-batch resolution and MAX(sequence) init, non-blocking remote store drain, projected content reads in metrics stats, optional `getMany` and compact `listRequestFacts` store reads (trace labels hydrated on demand and Pulse request cards computed from projected fields), and cached/compressed dashboard assets (with ETag/304) plus fewer redundant UI renders and polls.

Non-list JSON API endpoints (`stats`, `metrics/stats`, `metrics/timeseries`, `metrics/screens`, `metrics/ai`, `metrics/n-plus-one`, `metrics/pulse`, `architecture`, `exceptions/:id/diagnose`) now accept their options in the `@adonis-agora/filter` wire style (`filter[field]=value`, repeated/comma lists for `filter[cards]`) alongside the legacy flat params, which are deprecated and will be removed in the next iteration. The dashboard client and CLI now send the filter style, and `/api/consoles/search` accepts `search=` alongside the legacy `q=`.
