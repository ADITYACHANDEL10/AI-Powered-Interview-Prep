# Next steps

Written 2026-08-25, at the point where the build was paused. Everything described in `README.md` works; `npm test` passes all 8 checks. This file lists what an independent audit found afterwards, in the order worth fixing.

An important framing: nothing below is an unimplemented stub. The "zero placeholder functions" requirement was independently audited and confirmed met — no TODOs, no fake data paths, no functions pretending to work. What the audit found instead is a different failure mode: everything is implemented, but a few things are not connected to each other.

## 1. Fix first: a 500 on the default report path

`server/services/llm/mockEngine.js:301` calls `.split(',')` on `metrics.topFillers`. The client sends that field as an **array** of `"word (count)"` strings, from `client/src/pages/InterviewRoom.jsx:275`.

So any candidate whose filler rate exceeds 3 per 100 words gets a `TypeError: metrics.topFillers.split is not a function`, which surfaces as a 500 from `POST /api/interview/sessions/:id/complete`. Two things make it worse than it looks: the existing `metrics?.topFillers ?` guard does not help, because an empty array is truthy; and unlike the hosted-provider branch at `server/services/llm/index.js:76-85`, the mock branch at `index.js:67` has no try/catch, so the error propagates to `next(err)`.

This breaks "End & get report" in the zero-config setup, which is how the app will be run the first time. Fix the contract in one place and assert it — the type mismatch is the bug, the crash is the symptom.

## 2. The write-then-discard cluster

Four places where a value is collected or computed and then quietly dropped.

**Two axes stripped by Mongoose.** `server/controllers/interviewController.js:142-143` writes `metrics.pacingScore` and `metrics.fillerControlScore`, but neither path exists in the metrics sub-schema at `server/models/InterviewSession.js:30-44`. Strict mode strips them on save, so `reportFromSession()` in `ReportPage.jsx` reads `undefined` and a cold report reload shows pacing and filler control as "not measured". Note the polarity: this works in memory mode and fails only with a real MongoDB, so it will first appear in the environment you care most about.

**Dead form fields.** `client/src/pages/Dashboard.jsx:234-235` submits `roleTitle` and `company`, but `server/controllers/jobDescriptionController.js:49-50` reads only the parsed values and never touches `req.body`. Combined with the unconditional `company: ''` at `mockEngine.js:149`, every uploaded job description displays "Unspecified company" regardless of what was typed.

**Uploaded JDs never get benchmarks.** The store seeds empty arrays (`server/store/index.js:164`) and the upload path never supplies a `benchmarks` object, so the radar chart's benchmark polygon only ever appears for the two seeded roles. The UI copy at `Dashboard.jsx:87` claims otherwise.

**`speakingSeconds` is always null.** `interviewController.js:149` reads it; the client never sends it, and `InterviewRoom.jsx:235` hardcodes `durationMs: undefined`.

## 3. Smaller items

`ReportPage.jsx:196-198` renders a "Practice drills" panel from `summary.drills`, which no engine, provider or controller produces — currently unreachable. `mockEngine.js:329-330` substitutes a magic `55` for a missing `technicalScore`, which is a plausible-looking number that no logic derived. Three exports are defined and imported nowhere: `StatStrip` (`components/interview/DeliveryMeters.jsx:124`), `disconnectSocket` (`services/socket.js:35`), `isMockFeedback` (`server/config/env.js:59`).

## 4. One README correction

The browser-support section claims the interview room "switches to a typed-answer mode" when speech is unsupported. It does not: `typedMode` initialises to `false` in `InterviewRoom.jsx:49` and nothing keys off `speech.isSupported`, so the user has to click "type instead" (`InterviewRoom.jsx:383`). Either wire the automatic switch — arguably the better fix, since an unsupported browser currently shows a disabled mic button — or soften the sentence to "offers".

## 5. The gap in the test suite

The two most serious findings above are both contract violations *between* modules that each pass their own checks. The 8-check suite is static and per-module, so it structurally cannot catch that class of bug, and it should not be trusted as though it could.

If you want to close the gap, the useful addition is a small set of cross-boundary contract assertions: build the exact metrics payload the client sends, hand it to the completion controller and the mock engine, and assert every field survives the round trip through the schema. That single test would have caught both.

Also still true: `npm run setup && npm run build` on your machine remains the only real proof the client compiles. The verification suite runs without `node_modules` by design, which is useful but is not a bundle.

## Resuming with Claude Code

The fastest way back in is to state the invariant, not the edit — for example: "the metrics payload the client sends must survive the round trip through the completion controller and the Mongoose schema with no field silently dropped; add a test that fails today, then make it pass." Requiring the failing test first is what stops a fix from being cosmetic.

`npm test` is fast and dependency-free, so it works well as the inner loop. Two things worth saying out loud in any session that touches scoring: the axis weights and traffic-light thresholds live only in `shared/deliveryScoring.js`, and an unmeasured axis must stay `null` rather than becoming `0`. Both have already been broken once and both are cheap to break again.
