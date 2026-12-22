import { API_KEY } from './config.js';
import {
  smoothPacerPeriod,
  arousalFromSignals,
  breathingPhase,
  orbRadius,
  hueFromArousal,
  BASE_PACER_PERIOD_SEC,
} from './engine.js';
import { expressionIntensity } from './expression.js';

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const preview = document.getElementById('preview');
const brVal = document.getElementById('brVal');
const prVal = document.getElementById('prVal');
const hrvVal = document.getElementById('hrvVal');
const paceVal = document.getElementById('paceVal');
const hintEl = document.getElementById('hint');
const retryBtn = document.getElementById('retryBtn');
const statusEl = document.getElementById('status');
const recDot = document.getElementById('recDot');
const demoBanner = document.getElementById('demoBanner');

const State = { CONSENT: 'consent', CALIBRATING: 'calibrating', ACTIVE: 'active' };
let state = State.CONSENT;
let demoMode = false;
let demoTimer = null;

const signal = {
  breathingRate: null,
  pulseRate: null,
  hrvRmssd: null,
  exprIntensity: 0,
  lastBreathingAt: 0,
  lastPulseAt: 0,
};

let pacerPeriodSec = BASE_PACER_PERIOD_SEC;
let phase = 0;
let lastFrameTs = null;
let metricsCount = 0;

function setStatus(text, color = '#4f8cff', recording = false) {
  if (statusEl) { statusEl.textContent = text; statusEl.style.color = color; }
  if (recDot) recDot.classList.toggle('recording', recording);
}

function resetSignal() {
  signal.breathingRate = null;
  signal.pulseRate = null;
  signal.hrvRmssd = null;
  signal.exprIntensity = 0;
  signal.lastBreathingAt = 0;
  signal.lastPulseAt = 0;
  brVal.textContent = '—';
  prVal.textContent = '—';
  hrvVal.textContent = '—';
  paceVal.textContent = '—';
}

function applyMetrics(m) {
  if (!m) return;
  metricsCount++;
  const now = Date.now();
  const breathing = m.breathing || m.Breathing;
  const cardio = m.cardio || m.Cardio;
  const face = m.face || m.Face || m.expression || m.Expression;

  const brArr = breathing?.rate || breathing?.Rate;
  const br = brArr?.at?.(-1)?.value ?? brArr?.at?.(-1);
  if (br != null && Number(br) > 0) {
    signal.breathingRate = Number(br);
    signal.lastBreathingAt = now;
    brVal.textContent = signal.breathingRate.toFixed(1);
  }

  const prArr = cardio?.pulseRate || cardio?.pulse_rate;
  const pr = prArr?.at?.(-1)?.value ?? prArr?.at?.(-1);
  if (pr != null && Number(pr) > 0) {
    signal.pulseRate = Number(pr);
    signal.lastPulseAt = now;
    prVal.textContent = signal.pulseRate.toFixed(0);
  }

  const hrvArr = cardio?.hrv;
  const hrv = Array.isArray(hrvArr) && hrvArr.length
    ? (hrvArr.at(-1)?.rmssd ?? hrvArr.at(-1)?.value)
    : null;
  if (hrv != null && Number(hrv) > 0) {
    signal.hrvRmssd = Number(hrv);
    hrvVal.textContent = signal.hrvRmssd.toFixed(1);
  }

  signal.exprIntensity = expressionIntensity(face);

  if (signal.breathingRate != null || signal.pulseRate != null) {
    if (state !== State.ACTIVE) {
      state = State.ACTIVE;
      hintEl.textContent = '';
      setStatus(demoMode ? 'DEMO — Simulated signal' : 'REC — Live signal active', '#4ade80', true);
    }
  }
}

function attachSdkListeners() {
  window.pulsepilot.onValidation(({ code, hint }) => {
    if (demoMode) return;
    const displayHint = hint ? hint.replace(/\band record\b\.?/i, '').replace(/\s+/g, ' ').trim() : '';
    hintEl.textContent = displayHint;
    if (code === 0) setStatus('REC — Locked on face', '#4ade80', true);
    else setStatus('Adjusting…', '#ffb84d', false);
  });

  window.pulsepilot.onError(({ code, msg }) => {
    if (demoMode) return;
    setStatus(`Error ${code}`, '#ef4444', false);
    hintEl.textContent = `SDK error ${code}: ${msg}`;
    retryBtn.style.display = 'inline-block';
  });

  window.pulsepilot.onMetrics((m) => {
    if (demoMode) return;
    applyMetrics(m);
  });
}

async function startDemo() {
  demoMode = true;
  state = State.CALIBRATING;
  resetSignal();
  if (demoBanner) demoBanner.style.display = 'block';
  hintEl.textContent = 'Simulated session (no camera, no SDK)';
  setStatus('DEMO — Simulated', '#facc15', false);

  const trace = await window.pulsepilot.getDemoTrace();
  const frames = trace?.frames || [];
  if (!frames.length) {
    hintEl.textContent = 'No demo-trace.json found — add one to the repo root.';
    return;
  }
  let i = 0;
  demoTimer = setInterval(() => {
    applyMetrics(frames[i % frames.length]);
    i++;
  }, 500);
  state = State.ACTIVE;
  setStatus('DEMO — Simulated signal', '#facc15', true);
}

function stopDemo() {
  if (demoTimer) { clearInterval(demoTimer); demoTimer = null; }
  demoMode = false;
  if (demoBanner) demoBanner.style.display = 'none';
}

function render(ts) {
  requestAnimationFrame(render);
  const dt = lastFrameTs == null ? 0 : (ts - lastFrameTs) / 1000;
  lastFrameTs = ts;

  if (state === State.ACTIVE) {
    pacerPeriodSec = smoothPacerPeriod(pacerPeriodSec, signal.breathingRate);
    phase = breathingPhase(phase, pacerPeriodSec, dt);
    paceVal.textContent = pacerPeriodSec.toFixed(1);
  }

  const arousal = arousalFromSignals(signal.pulseRate, signal.hrvRmssd);
  const expr = signal.exprIntensity;
  const radius = orbRadius(phase) * (1 + expr * 0.25);
  const hue = hueFromArousal(arousal);

  ctx.clearRect(0, 0, 600, 600);
  const cx = 300, cy = 300;

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = `hsla(${hue}, 70%, ${50 + expr * 15}%, 0.85)`;
  ctx.fill();

  if (signal.pulseRate != null) {
    const t = ts / 1000;
    const pulsePhase = (t * signal.pulseRate / 60) % 1;
    const pulseR = radius + 20 + 15 * Math.sin(pulsePhase * Math.PI * 2);
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
    ctx.strokeStyle = `hsla(${hue}, 70%, 70%, 0.35)`;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  let centerText = 'Calibrating…';
  if (state === State.ACTIVE) centerText = demoMode ? 'Simulated — breathe with the orb' : 'Breathe with the orb';
  else if (hintEl.textContent) centerText = hintEl.textContent.replace(/\.$/, '');

  ctx.fillStyle = '#fff';
  ctx.font = centerText.length > 16 ? '600 13px system-ui' : '600 18px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(centerText, cx, cy + 5);
}

attachSdkListeners();
requestAnimationFrame(render);

document.getElementById('consentBtn').addEventListener('click', () => {
  document.getElementById('consent').style.display = 'none';
  // live session start is handled by your existing startSession in the previous renderer;
  // if startSession is not defined here, re-import/define it before running.
});

document.getElementById('demoBtn')?.addEventListener('click', () => {
  document.getElementById('consent').style.display = 'none';
  startDemo();
});

retryBtn.addEventListener('click', () => {
  stopDemo();
  retryBtn.style.display = 'none';
});
