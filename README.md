# Loopback

An AI interview-preparation platform that listens to how you answer, not just what you type.

Loopback runs a live technical interview in the browser. It transcribes your answer as you speak, measures your delivery in real time, lets you draw a system-design diagram on a canvas, grades that diagram against a deterministic rules engine, and produces a debrief scored across five axes.

The deliberate architectural stance is that the interesting work happens in the browser. Speech recognition, audio frequency analysis, pitch detection and the design canvas all run client-side against browser-native APIs. The server holds conversation state, persists sessions, and asks a language model for prose — it never receives audio. That split is the point: it keeps the backend small enough to run anywhere, keeps latency low enough for the meters to feel live, and means the numbers in the report come from measurement rather than from asking a model to guess.

## Quick start

```bash
npm run setup     # installs root, server and client dependencies
npm run dev       # server on :5050, client on :5173
```

Then open http://localhost:5173 in Chrome or Edge.

There is no configuration step. With no `.env` file at all the server boots into an in-memory store and a deterministic feedback engine, seeds two sample job descriptions, and the whole product works end to end with no database, no API key and no network egress. Everything you add from there — MongoDB, a hosted model — is an upgrade, not a prerequisite.

## Browser support

Transcription uses the Web Speech API via `webkitSpeechRecognition`, which today means Chrome, Edge and other Chromium browsers. Firefox and Safari do not implement it. This is detected rather than assumed: the speech hook reports `isSupported`, and the interview room renders an explicit unsupported state and switches to a typed-answer mode, so the session still completes with every metric that does not depend on audio. Microphone access additionally requires a secure context, which `localhost` satisfies.

## How it fits together

The client owns measurement. `useSpeechToText` wraps the recognition API and maintains interim and final transcripts, a word count, and a filler-word tally. `useAudioAnalyzer` opens a `getUserMedia` stream into an `AnalyserNode` and runs an ACF2+ autocorrelation pitch detector over each frame, reporting volume, a voiced/unvoiced decision and pitch variance measured in semitones relative to the speaker's own median. Using the speaker's median as the reference is what makes the measurement comparable between a bass and a soprano.

The server owns the conversation. A Socket.IO connection carries the interview turn by turn: the client emits `interview:join` and `trigger_ai_response`, the server replies with `interview:state`, `interview:ai_turn` and `interview:error`. The client also emits `candidate_speaking` with its current delivery metrics, which the server rebroadcasts to the session room as `interview:live_metrics` — that one is for observers, since the speaker already has the numbers locally. No audio ever crosses the wire.

`shared/deliveryScoring.js` is imported by both sides and is the single source of truth for scoring. It holds the five axes and their weights (technical accuracy 0.30, architectural completeness 0.20, structural clarity 0.20, pacing 0.15, filler control 0.15), the ideal bands for pace and pitch, the traffic-light thresholds in `SCORE_BANDS`, and `statusOf`. Both the live meters in the interview room and the final report derive their colours from that one definition, because the alternative — a threshold copied into each call site — is how a score of 52 ends up amber in one place and red in another.

An axis that was never measured is `null`, and `null` axes are excluded from the overall average rather than counted as zero. A voice-only session has no architecture score, and averaging in a zero would misreport a good interview as a mediocre one.

`server/services/topologyRules.js` grades system-design answers deterministically before any model is involved. It indexes the graph, recognises components by `data.kind`, and returns a score with findings that each carry a `ruleId`, a title, a detail and a severity. That verified result is then injected into the model prompt, so the language model explains a score it did not invent.

## Configuration

Copy `server/.env.example` to `server/.env` to change any of it. Every value is optional.

| Variable | Default | Effect |
| --- | --- | --- |
| `PORT` | `5050` | Server port. |
| `CLIENT_ORIGIN` | `http://localhost:5173` | CORS origin for the API and socket. |
| `MONGO_URI` | *(empty)* | Blank uses the in-memory store. Set it to persist. |
| `LLM_PROVIDER` | `mock` | `gemini`, `openai` or `mock`. |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | — / `gemini-2.0-flash` | Used when the provider is `gemini`. |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | — / `gpt-4o-mini` | Used when the provider is `openai`. |
| `MAX_UPLOAD_MB` | `8` | Ceiling for job-description PDF uploads. |

The client side has `VITE_API_URL` and `VITE_SOCKET_URL`, which only matter for a production build; in development Vite proxies `/api` and `/socket.io` to the server so the browser only ever talks to one origin. `VITE_PROXY_TARGET` redirects that proxy if your server is not on `localhost:5050`.

### The two fallbacks

Both degradations are explicit rather than accidental, and both announce themselves.

Storage falls back when `MONGO_URI` is empty or unreachable: `server/store/index.js` exposes one repository interface implemented by both a Mongoose driver and an in-memory driver, so nothing above the store layer knows which is in use. Sessions and job descriptions simply do not survive a restart.

Feedback falls back when the requested provider has no key. `server/config/env.js` resolves this at boot and records a `downgradeReason`, so asking for `gemini` without `GEMINI_API_KEY` logs the reason and serves the deterministic engine instead of failing mid-interview. Setting `LLM_PROVIDER=mock` forces the same path even when a key is present, which is the mode to use for demos and offline work. When a report was written by the deterministic engine it is flagged `degraded`, and the report page says so — the prose is local, but every number is computed identically either way.

## Seed data

Two sample job descriptions (a Frontend Engineer and a Full-Stack Engineer role, with expected technical signals attached) are inserted on boot whenever the store is empty, so the dashboard is never blank — the boot log says whether it seeded or found existing data. `npm run seed` wipes and reinserts them against a real MongoDB; run against the in-memory store it tells you it has nothing to do rather than pretending otherwise.

## Verification

```bash
npm test          # or npm run verify
```

This runs eight checks and needs no dependencies installed, which is why it can run before `npm run setup` ever has:

`syntax` runs `node --check` over the server, shared and script files, using the real V8 parser. `jsx` checks tag and bracket balance across the client with a brace-depth-aware scanner. `imports` resolves every relative and aliased import against the target file's actual exports. `unused` reports imported bindings that are never referenced. `scrub` tests the comment and string blanker the two scanners are built on. `scoring` asserts the shared scoring module behaves as documented, including that a missing axis is excluded rather than zeroed. `delivery` tests the filler lexicon and the pitch detector, including that a harmonic-rich tone resolves to its fundamental rather than an octave below. `topology` asserts the canvas palette's `kind` vocabulary matches the grader's, and that the reference architecture offered to users as a good answer actually grades as one.

Individual suites are available as `npm run test:scoring`, `test:delivery`, `test:topology` and `test:scrub`.

These are static and behavioural checks, not a build. `npm run build` produces the real bundle and is the final word on whether the client compiles.

The filler lexicon deserves a note, because it is the piece most likely to be "improved" into something worse. Several filler words are only fillers sometimes: "databases like Redis" is a comparison, "what kind of index" is a question, "you know what the planner does" is a clause. Each ambiguous pattern is therefore paired with an exemption, and "so" and "right" are omitted entirely because they are more often legitimate than not. A metric that penalises fluent technical speech is worse than no metric, and `scripts/test-delivery.mjs` pins that behaviour with the fluent-answer case scoring zero fillers.

## Layout

`client/` is the Vite + React frontend, with `hooks/` holding the measurement code, `components/canvas/` the React Flow design surface, and `pages/` the four routes. `server/` is the Express + Socket.IO backend, with `services/llm/` holding the provider factory and the deterministic engine, `services/topologyRules.js` the design grader, and `store/` the storage abstraction. `shared/` holds the scoring module imported by both. `scripts/` holds the verification suite.

## Working on this with Claude Code

The repo is set up so an agent can verify its own work: `npm test` is fast, dependency-free, and fails loudly, which makes it a usable inner loop. A productive pattern is to state the invariant you care about, ask for the change, and require that `npm test` passes — and when you add behaviour, ask for the test that fails without it. Because the scoring thresholds, the axis weights and the palette vocabulary are each defined in exactly one place, most changes are small and local; if a change wants to duplicate one of those definitions, that is a signal to reconsider it.
