# AIYOUcodex canvas host

This module adapts AIYOUDSH 0.8.5's recovered PLUS 1.3.1 canvas to the Codex host. The original renderer/executor is the only graph. It is served as static UI, never concatenated into Codex's injected runtime.

`lib/canvas-controller.mjs` exports `createCanvasController`, `CANVAS_BASE_PATH`, `CANVAS_CONNECTION_PATH`.

Options: `stateRoot`, `assetConnection: {origin,token} | async function`, `llm(request,context)` with optional `llm.capabilities(context)`, `mediaTools:{ffmpegPath,ffprobePath}`, `credentials`, `onEvent`, `connectionPath`, `commandTimeoutMs`.

`start()` returns `{origin,url,token,connectionPath}`. The token is private host transport state. Inject it as `x-aiyou-canvas-token` for owned frontend requests, or use `Authorization: Bearer ...` on `POST /request`. The descriptor is written atomically at mode 0600. Never insert it into product UI, screenshots or prompts. `GET /health` only exposes process health.

`request(payload)` actions: status; view (no implicit project); projects with list/create/rename; open with optional projectId/documentId; capabilities; snapshot; apply; assets; models with config/catalog/jobs/capabilities. Every bound request derives sessionId from threadId. For apply use `{action:'apply',canvasAction:'write_text',threadId,requestId,expectedRevision,payload}` or `{action:'apply',threadId,command:{action:'write_text',requestId,expectedRevision,payload}}`.

Subscribe receives `{type:'open',threadId,projectId,documentId}` when a native tool asks to open a project or list. The host owns which right workspace is visible. Closing an editor releases its registered panel without deleting its project. A requested open is not proof the renderer has connected.

The original frontend protocol remains under `/aiyoucodex-dsh/canvas`. The Codex project shell is served from `/workspace/` (implemented separately). `/ui/` serves the actual original canvas. `/model-settings/` serves the adapted native media settings. The frontend must select a project, call `/join` for an owned panelId, and pass the returned writerToken to the writer iframe. Follower panels must use collaboration state rather than execute writer RPC. `/panel` no longer accepts implicit legacy writers. Snapshot before an actual heartbeat reports closed instead of inventing an empty ready graph.

Original save receipts verify payload path, realpath, SHA, bytes, native document ID and autosave-patch SHA. All writes are confined to the controller's own project roots; shared canonical originals are only read through the existing asset service. No DSH projects, accounts, settings or credentials are imported.

Media models require explicit configuration and actual capability mappings. The default custom-media descriptor is explicitly unconfigured, with no fabricated model IDs or request contracts. DSH-specific service profiles and private defaults are not imported into Codex. The host credentials API can be injected; absent that, only explicit session-only keys are supported. No test submits supplier generation.

Origins/licenses and exact upstream/current hashes are in `migration.json`; original notices are in `aiyou/vendor/aiyouplus-canvas/notices/`, Three's license in its public/vendor directory, and YAML's license in aiyou/vendor/yaml.

Timeline source selection uses `{type:'aiyou-canvas:pick-asset',requestId,projectId,sessionId,panelId,kinds:['video','audio']}` to the same-origin parent. The owned workspace replies `{type:'aiyou-canvas:pick-asset-result',requestId,projectId,sessionId,panelId,assetId}`. Exact source, origin and identities must match. `assetId:null` cancels. The recovered timeline function resolves and probes the canonical original through Node RPC before returning its actual source; it does not auto-import another graph node. Closing/unmounting resolves cancellation.

Completed exports are downloaded through public/download.js using HEAD and authenticated contiguous ranges of at most 2MiB. Every 206 response, Content-Range, total size and actual chunk length must match; only a complete verified Blob becomes a download. The browser path has an explicit 512MiB cap with an honest error, never a truncated success. This only reads an existing completed output; it never repeats exports, generation or media writes. Image preview reads remain unchanged.
