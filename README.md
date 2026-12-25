# PulsePilot Adaptive

An Electron desktop app that reads live breathing rate and pulse rate from the camera via the Presage SmartSpectra Node SDK and drives an adaptive breathing pacer: the orb's rhythm follows your breathing, and its color shifts with pulse/HRV arousal heuristics.

This is a **wellbeing / interactive experience**, not a medical device. It makes no diagnostic or treatment claims.

---

## Challenge Alignment

- **SDK integration**: @smartspectra/node-sdk@^3.5.0 runs in the Electron main process with useCustomInput() + sendFrame().
- **Live Presage signals**: breathing rate and pulse rate stream continuously; HRV RMSSD is requested via cardioMetrics.
- **Consent & Data Handling**: explicit consent screen before camera access; telemetry disclosure below.
- **Prize categories**: overall + Best Accessibility or Wellbeing Use + Best Game or Interactive Experience.
- **Tag**: #presagechallenge

---

## Requirements

- Node.js **20+** (the SDK declares node >= 20.0.0)
- npm
- Linux with a webcam (/dev/video0), or macOS/Windows with a webcam
- A Presage SmartSpectra API key (free developer tier works)

## Setup

1. Clone and install:
   npm install

2. Create src/config.js with your API key (gitignored, never committed):
   export const API_KEY = 'YOUR_SMARTSPECTRA_API_KEY';

3. (Linux recommended) Lock the webcam to MJPG 640x480 @ 30fps before launch:
   chmod +x start-pulsepilot.sh
   ./start-pulsepilot.sh

   Or simply:
   npm start

4. Click **I consent — start session**. Keep your face and upper chest in frame with even, front lighting.

## Architecture

- **src/main.js** — Electron main process. Owns the SmartSpectra SDK, receives RGBA frames over IPC, and feeds them via useCustomInput() + sendFrame() with a **synthetic gap-free epoch-microsecond clock** (Date.now() * 1000 + frameIndex * 33333). This is required because the HP webcam's V4L2 timestamps don't align with the SDK's timestamp-gap detector.
- **src/preload.cjs** — context-isolated IPC bridge.
- **src/renderer.js** — UI: getUserMedia → OffscreenCanvas RGBA frame pump at 30fps → window.pulsepilot.sendFrame(); HUD; breathing orb; HRV readiness checklist.
- **src/engine.js** — pure heuristics (pacer smoothing, arousal palette, orb phase). No medical logic.
- **src/index.html** — layout and styles.

### Frame Pipeline

Camera (getUserMedia, 640x480 @ 30fps)
  → renderer OffscreenCanvas getImageData (RGBA)
  → IPC window.pulsepilot.sendFrame(width, height, data)
  → main process Buffer.from(data) + synthetic timestamp
  → sdk.sendFrame(buf, w, h, w*4, kRGBA, ts)
  → SmartSpectra inference
  → metrics event → decodeMetrics → IPC → renderer HUD

### Synthetic Timestamp Clock

The SDK rejects frames when the gap between consecutive frame timestamps exceeds 2 seconds. The HP webcam's V4L2 timestamps are absolute kernel clock values that don't align with the SDK's baseline, causing every frame to look like a multi-second gap. The fix is a virtual clock:

let virtualTs = BigInt(Date.now()) * 1000n;
const VIRTUAL_INTERVAL_US = 33333n; // 30 fps
// per frame:
const ts = Number(virtualTs);
virtualTs += VIRTUAL_INTERVAL_US;
sdk.sendFrame(buf, width, height, width * 4, PixelFormat.kRGBA, ts);

This produces gap-free epoch-microsecond timestamps (≈33,333 µs per frame at 30fps).

## Metrics

### Breathing rate
- Source: m.breathing.rate (array of { value, confidence, timestamp })
- HUD label: BREATHING /MIN
- Updates event-driven when the SDK produces a new cycle.
- Confidence gating: SDK internal (typically requires confidence ≥45).

### Pulse rate
- Source: m.cardio.pulseRate (array of { value, confidence, timestamp })
- HUD label: PULSE /MIN
- Updates event-driven.
- Confidence gating: SDK internal (typically requires confidence ≥40).

### HRV RMSSD
- Source: m.cardio.hrv (array of IHrv: { rmssd, meanNn, sdnn, baevsky, timestamp })
- HUD label: HRV RMSSD
- Requested via cardioMetrics (there is no separate hrvMetrics export in @smartspectra/node-sdk).
- SDK behavior: hrv is **event-driven** and can be an empty array [] between valid updates.
- Confidence gating: HRV requires **confidence ≥50** over a **60-second NN-interval window**.
- UI honesty: a top-right **HRV Readiness** checklist tracks:
  - Face detected
  - Face + chest in frame
  - Holding still
  - Lighting OK
- A 60s countdown ticks only while all four conditions are satisfied and resets immediately on any interruption (No face found, Move up/down, Place more of the chest in view, Hold still - motion may affect accuracy, lighting warnings).
- At 0s: if hrv contains a numeric rmssd > 0, the panel shows HRV ready (green) and the HUD displays the value. Otherwise it shows HRV pending (amber) — honest state, not a placeholder.

### Derived UI heuristics (non-medical)
- **Pacer period**: smoothPacerPeriod(prev, breathingRate) — starts at 10s per breath (6 breaths/min target), adjusts toward breathingRate / 6 clamped to [0.7, 1.6] with smoothing 0.85*prev + 0.15*target.
- **Arousal (palette only)**: arousalFromSignals(pulseRate, hrvRmssd) — 0..1 used solely to shift orb hue from cool (calm) to warm (aroused). Not a medical or diagnostic output.
- **Orb radius**: orbRadius(phase) — sinusoidal expansion/contraction synced to the pacer period.
- **Pulse ring**: subtle expanding ring synced to pulseRate when available.

## Consent & Data Handling

- **Camera consent**: the app shows a consent screen before any camera access. No camera track is requested until the user clicks "I consent — start session".
- **No video/vital storage**: raw video frames and physiological values are not stored on disk or sent to any server by this app. The app keeps only in-memory session state.
- **Telemetry**: SmartSpectra SDK telemetry is **on by default** (enableTelemetry: true). It collects SDK version, platform/OS, device model, session shape (source kind, outcome, number of metrics requested), performance metrics, quality warning counts, and wall-clock timestamp. It does **not** collect raw video frames or measured physiological values. Authentication and service request correlation can associate requests with your Presage account, so telemetry should **not** be described as "anonymous". Reports currently have no automatic expiration; retention is governed by Presage policy.
- **Disabling telemetry**: set enableTelemetry: false in the SDK options in src/main.js.
- **Deletion**: this app stores nothing locally. Rotate/delete your Presage API key in the portal if you wish to revoke SDK access.

## Not a medical device

This is a wellbeing/interactive experience. It makes no diagnostic or treatment claims. The "arousal" heuristic only shifts visual palette; it is not a medical or diagnostic output. No covert or non-consensual monitoring is performed.

---

## Demo Mode (for reviewers without a camera or API key)

Click **Watch simulated session** on the consent screen. This replays
`demo-trace.json` through the same HUD / orb / checklist code path without
camera access, SDK startup, or API key. The UI clearly shows a yellow
**SIMULATED — no camera, no SDK** banner and a `DEMO — Simulated signal` status.
This is not a substitute for live sensing; it exists so reviewers without
hardware can see the UI respond.

Live mode (real breathing rate + pulse rate from the camera via the SmartSpectra
SDK) remains the primary path and is what the demo video shows.

## Web Preview Caveat

SmartSpectra is a native Node.js/Electron binding; it has no browser build and
cannot run inside a hosted web page or on Vercel. A hosted web preview can only
show the UI in **Simulated** or **Replay** mode. Live camera sensing requires
the local Electron app and a Presage API key. This mirrors other submissions in
this challenge (e.g., local bridge + hosted UI in simulated mode).

## Facial Expression Metric (explored, not currently requested)

`faceMetrics` (which includes `EXPRESSIONS = 14`) was explored during development
and mapped to a 0..1 expressiveness intensity for orb modulation. It was
removed from `requestedMetrics` because the SDK emitted `expression: []` under
indoor webcam lighting, and requesting it alongside breathing + cardio starved
the breathing model's window. The HUD focuses on the working metrics:
breathing rate, pulse rate, HRV RMSSD, and the derived pacer period.

## Demo Trace

`demo-trace.json` in the repo root is a recorded trace of decoded metrics used
only by Demo Mode. It contains no raw video and no personal identifiers. Replace
it with your own capture if you prefer.

### Live vs Demo metrics

- **Pulse rate** streams reliably in live mode.
- **Breathing rate** is emitted by the SDK only after its breathing window fills with
  high-confidence chest visibility; under typical webcam framing it may stay `—`
  until the user holds still with chest in frame for ~30–60s.
- **HRV RMSSD** requires confidence ≥50 over a 60s NN window; the UI shows
  `HRV pending` when the window completes without a confident value.
- **Expression** is not currently requested (`faceMetrics` removed from `requestedMetrics`);
  the HUD focuses on the working metrics. Demo Mode replays a recorded trace with
  expression values to show the visual coupling in the simulated session.

### Demo Mode

The consent screen includes **Watch simulated session (no camera / key)**. It
replays `demo-trace.json` through the full HUD + checklist + countdown path,
displays a yellow **SIMULATED — no camera, no SDK** banner, and opens the camera
preview for visual context (no SDK startup, no API key). Live mode remains the
primary path.

### Troubleshooting note: DNS for SDK API hosts

The SDK's native HTTP client resolves `cont-api.physiology.presagetech.com` and
`medical.physiology.presagetech.com` independently from the web portal. If those
hosts resolve to private IPs (e.g. via a broken ISP/router DNS), the SDK's
auth/metrics calls time out at 3 seconds with `Status code: 0` and metrics do
not emit. Fix: ensure your system resolver returns the public AWS addresses
(`awsglobalaccelerator.com` / `execute-api.us-east-1.amazonaws.com`).
