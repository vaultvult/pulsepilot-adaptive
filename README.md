# PulsePilot Adaptive

An Electron app that reads live breathing rate, pulse rate, and HRV via the
Presage SmartSpectra Node SDK and drives an adaptive breathing pacer.

## Setup

1. Install Node.js 18+.
2. `npm install`
3. Get an API key from the Presage developer portal and paste it into
   `src/renderer.js` (replace `YOUR_API_KEY_HERE`).
4. `npm start`

## Consent & Data Handling

See the DEV submission post. Summary: the app shows a consent screen before
camera activation; no video frames or physiological values are stored by the
app; SmartSpectra telemetry is on by default and can be disabled via
`enableTelemetry: false` in the SDK config.

## Not a medical device

This is a wellbeing/interactive experience. It makes no diagnostic or
treatment claims.
