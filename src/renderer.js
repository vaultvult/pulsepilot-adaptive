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
const exprVal = document.getElementById('exprVal');
const hintEl = document.getElementById('hint');
const retryBtn = document.getElementById('retryBtn');
const statusEl = document.getElementById('status');
const recDot = document.getElementById('recDot');
const demoBanner = document.getElementById('demoBanner');
const hrvCountdownEl = document.getElementById('hrvCountdown');
const hrvStatusEl = document.getElementById('hrvStatus');
const chkFace = document.getElementById('chk-face');
const chkFraming = document.getElementById('chk-framing');
const chkStill = document.getElementById('chk-still');
const chkLight = document.getElementById('chk-light');

const State = { CONSENT: 'consent', CALIBRATING: 'calibrating', ACTIVE: 'active' };
let state = State.CONSENT;
let mode = 'consent'; // 'live' | 'camera' | 'demo'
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
let stream = null;
let extractCanvas = null;
let extractCtx = null;
let framePumpId = null;
let sendingFrames = false;

let hrvCountdown = 60;
let hrvCountdownTimer = null;
let hrvCountdownActive = false;
let hrvValueReceived = false;
let hrvCheckState = { face: false, framing: false, still: false, light: false };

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
  if (exprVal) exprVal.textContent = '—';
}

function updateChecklistUI() {
  const c = hrvCheckState;
  if (chkFace) chkFace.classList.toggle('ok', c.face);
  if (chkFraming) chkFraming.classList.toggle('ok', c.framing);
  if (chkStill) chkStill.classList.toggle('ok', c.still);
  if (chkLight) chkLight.classList.toggle('ok', c.light);
}

function resetHrvCountdown() {
  hrvCountdown = 60;
  hrvCountdownActive = false;
  hrvValueReceived = false;
  if (hrvCountdownTimer) { clearInterval(hrvCountdownTimer); hrvCountdownTimer = null; }
  if (hrvCountdownEl) {
    hrvCountdownEl.textContent = '60s';
    hrvCountdownEl.classList.remove('ready', 'pending');
  }
  if (hrvStatusEl) hrvStatusEl.textContent = 'Waiting for stable signal…';
  updateChecklistUI();
}

function startHrvCountdown() {
  const allOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
  if (!allOk) return;
  if (hrvCountdownActive) return;
  hrvCountdownActive = true;
  if (hrvStatusEl) hrvStatusEl.textContent = 'Counting…';
  if (hrvCountdownTimer) clearInterval(hrvCountdownTimer);
  hrvCountdownTimer = setInterval(() => {
    if (!hrvCountdownActive) return;
    const stillOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
    if (!stillOk) { resetHrvCountdown(); return; }
    hrvCountdown = Math.max(0, hrvCountdown - 1);
    if (hrvCountdownEl) {
      if (hrvCountdown > 0) {
        hrvCountdownEl.textContent = hrvCountdown + 's';
        hrvCountdownEl.classList.remove('ready', 'pending');
      } else if (hrvValueReceived) {
        hrvCountdownEl.textContent = 'HRV ready';
        hrvCountdownEl.classList.add('ready');
        hrvCountdownEl.classList.remove('pending');
        if (hrvStatusEl) hrvStatusEl.textContent = 'HRV value available';
      } else {
        hrvCountdownEl.textContent = 'HRV pending';
        hrvCountdownEl.classList.add('pending');
        hrvCountdownEl.classList.remove('ready');
        if (hrvStatusEl) hrvStatusEl.textContent = "SDK needs 60s of still data at confidence ≥50 to emit HRV RMSSD — this is normal, not a fault";
      }
    }
  }, 1000);
}

function setChecklist(patch) {
  Object.assign(hrvCheckState, patch);
  updateChecklistUI();
  const allOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
  if (allOk && state === State.ACTIVE) startHrvCountdown();
  else resetHrvCountdown();
}



function extractBreathing(m) {
  const b = m.breathing || m.Breathing || m.chestBreathing || m.abdomenBreathing || m.respiration || m.respiratory;
  if (!b) return null;
  const tryNum = (v) => {
    if (v == null) return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "object") {
      if ("value" in v) return tryNum(v.value);
      if ("rate" in v) return tryNum(v.rate);
    }
    if (Array.isArray(v) && v.length) return tryNum(v[v.length - 1]);
    return null;
  };
  const direct = tryNum(b.rate) ?? tryNum(b.Rate) ?? tryNum(b.breathingRate) ?? tryNum(b.breathing_rate) ?? tryNum(b.value) ?? tryNum(b.respirationRate) ?? tryNum(b.respiratoryRate);
  if (direct != null && direct > 0) return direct;
  // fallback: scan one level deep for any numeric field > 0
  for (const k of Object.keys(b)) {
    const v = tryNum(b[k]);
    if (v != null && v > 0) return v;
  }
  return null;
}

function applyMetrics(m) {
  if (!m) return;
  metricsCount++;
  const now = Date.now();
  const cardio = m.cardio || m.Cardio;
  const face = m.face || m.Face || m.expression || m.Expression;

  const br = extractBreathing(m);
  if (br != null && br > 0) {
    signal.breathingRate = br;
    signal.lastBreathingAt = now;
    brVal.textContent = br.toFixed(1);
  }

  let pr = null;
  if (cardio) {
    const prArr = cardio.pulseRate || cardio.pulse_rate || cardio.PulseRate;
    if (Array.isArray(prArr) && prArr.length) {
      const last = prArr[prArr.length - 1];
      const v = last?.value ?? last;
      if (v != null && Number(v) > 0) pr = Number(v);
    }
  }
  if (pr != null) {
    signal.pulseRate = pr;
    signal.lastPulseAt = now;
    prVal.textContent = pr.toFixed(0);
  }

  let hrv = null;
  const hrvArr = cardio?.hrv;
  if (Array.isArray(hrvArr) && hrvArr.length) {
    const last = hrvArr[hrvArr.length - 1];
    hrv = last?.rmssd ?? last?.value ?? null;
  }
  if (hrv != null && Number(hrv) > 0) {
    signal.hrvRmssd = Number(hrv);
    hrvValueReceived = true;
    hrvVal.textContent = signal.hrvRmssd.toFixed(1);
    if (hrvCountdownEl) {
      hrvCountdownEl.textContent = "HRV ready";
      hrvCountdownEl.classList.add("ready");
    }
  }

  if (face) {
    const exp = face.expression || face.Expression || face.expressions;
    const hasScores = Array.isArray(exp) && exp.length > 0;
    if (hasScores) {
      signal.exprIntensity = expressionIntensity(face);
      if (exprVal) exprVal.textContent = signal.exprIntensity.toFixed(2);
    } else if (exprVal && (exprVal.textContent === "0.00" || exprVal.textContent === "—")) {
      if (exprVal) exprVal.textContent = "—";
    }
  }

  if (signal.breathingRate != null || signal.pulseRate != null) {
    if (state !== State.ACTIVE) {
      state = State.ACTIVE;
      hintEl.textContent = "";
      setStatus(mode === "demo" ? "DEMO — Simulated signal" : "REC — Live signal active", "#4ade80", true);
      if (mode === "demo" || mode === "live") {
        setChecklist({ face: true, framing: true, still: true, light: true });
      }
    }
  }
}



async function ensureStream() {
  if (stream && stream.active) return stream;
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cams = devices.filter((d) => d.kind === 'videoinput');
  const preferred = cams.find((c) => /webcam|hp|usb|integrated/i.test(c.label)) || cams[0];
  if (!preferred) throw new Error('No video input device found');
  stream = await navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: { exact: preferred.deviceId },
      width: { exact: 640 },
      height: { exact: 480 },
      frameRate: { exact: 30 },
    },
    audio: false,
  });
  preview.srcObject = stream;
  return stream;
}

let framePumpInterval = null;

function startFramePump() {
  if (framePumpInterval) return;
  extractCanvas = document.createElement("canvas");
  extractCanvas.width = 640;
  extractCanvas.height = 480;
  extractCtx = extractCanvas.getContext("2d", { willReadFrequently: true });

  framePumpInterval = setInterval(() => {
    if (!sendingFrames) return;
    if (!preview.videoWidth) return;
    try {
      extractCtx.drawImage(preview, 0, 0, 640, 480);
      const img = extractCtx.getImageData(0, 0, 640, 480);
      window.pulsepilot.sendFrame(640, 480, img.data.buffer);
    } catch (e) {
      console.error("[PulsePilot] frame extract error", e.message);
    }
  }, 33);
}

function stopFramePump() {
  sendingFrames = false;
  if (framePumpInterval) { clearInterval(framePumpInterval); framePumpInterval = null; }
}

function attachSdkListeners() {
  window.pulsepilot.onValidation(({ code, hint }) => {
    if (mode !== 'live') return;
    const displayHint = hint ? hint.replace(/\band record\b\.?/i, '').replace(/\s+/g, ' ').trim() : '';
    hintEl.textContent = displayHint;

    const c = { face: true, framing: true, still: true, light: true };
    switch (code) {
      case 0: break;
      case 1: c.face = false; break;
      case 7: c.framing = false; break;
      case 11:
      case 14: c.light = false; break;
      case 12: c.still = false; break;
      case 15:
      case 16: c.framing = false; break;
      default:
        if (hint) c.still = false;
    }
    setChecklist(c);
    if (code === 0) setStatus('REC — Locked on face', '#4ade80', true);
    else setStatus('Adjusting…', '#ffb84d', false);
  });

  window.pulsepilot.onError(({ code, msg }) => {
    if (mode !== 'live') return;
    setStatus(`Error ${code}`, '#ef4444', false);
    hintEl.textContent = `SDK error ${code}: ${msg}`;
    retryBtn.style.display = 'inline-block';
    stopFramePump();
    resetHrvCountdown();
  });

  let __metricsCount = 0;
  window.pulsepilot.onMetrics((m) => {
    __metricsCount++;
    if (__metricsCount <= 3 || __metricsCount % 60 === 0) {
      console.log("[PulsePilot] metrics event #" + __metricsCount, Object.keys(m || {}));
    }
    if (mode !== "live") return;
            applyMetrics(m);
  });
}

async function startLive() {
  mode = 'live';
  state = State.CALIBRATING;
  resetSignal();
  resetHrvCountdown();
  if (demoBanner) demoBanner.style.display = 'none';
  hintEl.textContent = 'Requesting camera…';
  setStatus('Starting camera…', '#4f8cff', false);

  try { await ensureStream(); }
  catch (e) {
    setStatus('Camera failed', '#ef4444', false);
    hintEl.textContent = `Camera error: ${e.message}`;
    retryBtn.style.display = 'inline-block';
    return;
  }

  hintEl.textContent = 'Starting SDK…';
  setStatus('Starting SDK…', '#4f8cff', false);

  try { await window.pulsepilot.startSdk(API_KEY); }
  catch (e) {
    setStatus('SDK start failed', '#ef4444', false);
    hintEl.textContent = `Failed to start SDK: ${e.message}`;
    retryBtn.style.display = 'inline-block';
    return;
  }

  sendingFrames = true;
  startFramePump();
  window.__watchdog = setInterval(() => {
    const n = window.__metricsCount || 0;
    console.log("[PulsePilot] watchdog — metrics received so far:", n, "framesSent:", window.__framesSent || 0);
  }, 10000);
  setStatus('Camera live — sending frames', '#4f8cff', false);
}

async function startCameraPreview() {
  mode = 'camera';
  state = State.CALIBRATING;
  resetSignal();
  resetHrvCountdown();
  if (demoBanner) demoBanner.style.display = 'none';
  hintEl.textContent = 'Camera preview only (no SDK, no key)';
  setStatus('CAMERA — Preview only', '#4f8cff', false);
  try { await ensureStream(); }
  catch (e) {
    setStatus('Camera failed', '#ef4444', false);
    hintEl.textContent = `Camera error: ${e.message}`;
    return;
  }
  signal.breathingRate = 6;
  state = State.ACTIVE;
  setStatus('CAMERA — Preview only', '#4ade80', true);
}


async function startDemo() {
  mode = "demo";
  state = State.CALIBRATING;
  resetSignal();
  resetHrvCountdown();
  if (demoBanner) demoBanner.style.display = "block";
  hintEl.textContent = "Simulated session (camera preview + simulated metrics)";
  setStatus("DEMO — Simulated", "#facc15", false);

  // Open camera for preview (no SDK, no key)
  try {
    await ensureStream();
  } catch (e) {
    console.warn("[PulsePilot] demo camera unavailable:", e.message);
  }

  const trace = await window.pulsepilot.getDemoTrace();
  const frames = trace?.frames || [];
  if (!frames.length) {
    hintEl.textContent = "No demo-trace.json found — add one to the repo root.";
    return;
  }
  let i = 0;
  demoTimer = setInterval(() => {
    const frame = frames[i % frames.length];
    applyMetrics(frame);
    i++;
  }, 500);
  state = State.ACTIVE;
  setStatus("DEMO — Simulated signal", "#facc15", true);
  setChecklist({ face: true, framing: true, still: true, light: true });
}


function stopDemo() {
  if (demoTimer) { clearInterval(demoTimer); demoTimer = null; }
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
  if (state === State.ACTIVE) {
    if (mode === 'demo') centerText = 'Simulated — breathe with the orb';
    else centerText = 'Breathe with the orb';
  } else if (hintEl.textContent) {
    centerText = hintEl.textContent.replace(/\.$/, '');
  }

  ctx.fillStyle = '#fff';
  ctx.font = centerText.length > 16 ? '600 13px system-ui' : '600 18px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText(centerText, cx, cy + 5);
}

function wireButtons() {
  document.getElementById('consentBtn')?.addEventListener('click', () => {
    document.getElementById('consent').style.display = 'none';
    startLive();
  });
  document.getElementById('cameraBtn')?.addEventListener('click', () => {
    document.getElementById('consent').style.display = 'none';
    startCameraPreview();
  });
  document.getElementById('demoBtn')?.addEventListener('click', () => {
    document.getElementById('consent').style.display = 'none';
    startDemo();
  });
  retryBtn?.addEventListener('click', async () => {
    retryBtn.style.display = 'none';
    stopFramePump();
    stopDemo();
    try { await window.pulsepilot.stopSdk(); } catch {}
    if (mode === "demo") await startDemo();
    else await startLive();
  });
}

attachSdkListeners();
wireButtons();
requestAnimationFrame(render);
