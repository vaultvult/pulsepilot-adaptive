import { API_KEY } from './config.js';
import {
  smoothPacerPeriod,
  arousalFromSignals,
  breathingPhase,
  orbRadius,
  hueFromArousal,
  BASE_PACER_PERIOD_SEC,
} from './engine.js';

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

const State = { CONSENT: 'consent', CALIBRATING: 'calibrating', ACTIVE: 'active' };
let state = State.CONSENT;

const signal = {
  breathingRate: null,
  pulseRate: null,
  hrvRmssd: null,
  lastBreathingAt: 0,
  lastPulseAt: 0,
};

let pacerPeriodSec = BASE_PACER_PERIOD_SEC;
let phase = 0;
let lastFrameTs = null;
let stream = null;
let extractCanvas = null;
let extractCtx = null;
let framePumpId = null;
let metricsCount = 0;
let hrvCountdown = 60;
let hrvCountdownTimer = null;
let hrvCountdownActive = false;
let hrvValueReceived = false;
const hrvCountdownEl = document.getElementById("hrvCountdown");
const hrvStatusEl = document.getElementById("hrvStatus");
const chkFace = document.getElementById("chk-face");
const chkFraming = document.getElementById("chk-framing");
const chkStill = document.getElementById("chk-still");
const chkLight = document.getElementById("chk-light");
let hrvCheckState = { face: false, framing: false, still: false, light: false };
let sendingFrames = false;

function setStatus(text, color = '#4f8cff', recording = false) {
  if (statusEl) { statusEl.textContent = text; statusEl.style.color = color; }
  if (recDot) recDot.classList.toggle('recording', recording);
}

function resetHrvCountdown() {
  hrvCountdown = 60;
  hrvCountdownActive = false;
  hrvValueReceived = false;
  if (hrvCountdownTimer) { clearInterval(hrvCountdownTimer); hrvCountdownTimer = null; }
  if (hrvCountdownEl) {
    hrvCountdownEl.textContent = "60s";
    hrvCountdownEl.classList.remove("ready", "pending");
  }
  if (hrvStatusEl) hrvStatusEl.textContent = "Waiting for stable signal…";
  updateChecklistUI();
}

function updateChecklistUI() {
  const c = hrvCheckState;
  if (chkFace) chkFace.classList.toggle("ok", c.face);
  if (chkFraming) chkFraming.classList.toggle("ok", c.framing);
  if (chkStill) chkStill.classList.toggle("ok", c.still);
  if (chkLight) chkLight.classList.toggle("ok", c.light);
}

function setChecklist(patch) {
  Object.assign(hrvCheckState, patch);
  updateChecklistUI();
  const allOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
  if (allOk && state === State.ACTIVE) startHrvCountdown();
  else resetHrvCountdown();
}

function startHrvCountdown() {
  const allOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
  if (!allOk) return;
  if (hrvCountdownActive) return;
  hrvCountdownActive = true;
  if (hrvStatusEl) hrvStatusEl.textContent = "Counting…";
  if (hrvCountdownTimer) clearInterval(hrvCountdownTimer);
  hrvCountdownTimer = setInterval(() => {
    if (!hrvCountdownActive) return;
    const stillOk = hrvCheckState.face && hrvCheckState.framing && hrvCheckState.still && hrvCheckState.light;
    if (!stillOk) { resetHrvCountdown(); return; }
    hrvCountdown = Math.max(0, hrvCountdown - 1);
    if (hrvCountdownEl) {
      if (hrvCountdown > 0) {
        hrvCountdownEl.textContent = hrvCountdown + "s";
        hrvCountdownEl.classList.remove("ready", "pending");
      } else {
        if (hrvValueReceived) {
          hrvCountdownEl.textContent = "HRV ready";
          hrvCountdownEl.classList.add("ready");
          hrvCountdownEl.classList.remove("pending");
          if (hrvStatusEl) hrvStatusEl.textContent = "HRV value available";
        } else {
          hrvCountdownEl.textContent = "HRV pending";
          hrvCountdownEl.classList.add("pending");
          hrvCountdownEl.classList.remove("ready");
          if (hrvStatusEl) hrvStatusEl.textContent = "Window complete — awaiting confident HRV";
        }
      }
    }
  }, 1000);
}

function resetSignal() {
  signal.breathingRate = null;
  signal.pulseRate = null;
  signal.hrvRmssd = null;
  signal.lastBreathingAt = 0;
  signal.lastPulseAt = 0;
  brVal.textContent = '—';
  prVal.textContent = '—';
  hrvVal.textContent = '—';
  paceVal.textContent = '—';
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

function startFramePump() {
  if (framePumpId) return;
  extractCanvas = document.createElement('canvas');
  extractCanvas.width = 640;
  extractCanvas.height = 480;
  extractCtx = extractCanvas.getContext('2d', { willReadFrequently: true });

  let lastSend = 0;
  const minIntervalMs = 1000 / 30; // 30fps cap

  const pump = (now) => {
    framePumpId = requestAnimationFrame(pump);
    if (!sendingFrames) return;
    if (!preview.videoWidth) return;
    if (now - lastSend < minIntervalMs) return;
    lastSend = now;

    try {
      extractCtx.drawImage(preview, 0, 0, 640, 480);
      const img = extractCtx.getImageData(0, 0, 640, 480);
      window.pulsepilot.sendFrame(640, 480, img.data.buffer);
    } catch (e) {
      console.error('[PulsePilot] frame extract error', e.message);
    }
  };
  framePumpId = requestAnimationFrame(pump);
}

function stopFramePump() {
  sendingFrames = false;
  if (framePumpId) {
    cancelAnimationFrame(framePumpId);
    framePumpId = null;
  }
}

function attachSdkListeners() {
  window.pulsepilot.onValidation(({ code, hint }) => {
    console.log("[PulsePilot] validationStatus", code, hint);
    const displayHint = hint ? hint.replace(/\band record\b\.?/i, "").replace(/\s+/g, " ").trim() : "";
    hintEl.textContent = displayHint;

    // Map SDK validation codes to checklist items
    // 0: Hold still and record (all good)
    // 1: No face found
    // 7: Place more of the chest in view (framing)
    // 11/14: Increase light on face
    // 12: Hold still — motion
    // 15/16: Move down/up (framing)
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
    if (code === 0) setStatus("REC — Locked on face", "#4ade80", true);
    else setStatus("Adjusting…", "#ffb84d", false);
  });

  window.pulsepilot.onError(({ code, msg, retryable }) => {
    console.error('[PulsePilot] SDK error', code, msg, retryable);
    state = State.CONSENT;
    hintEl.textContent = `SDK error ${code}: ${msg}${retryable ? ' — click Retry' : ''}`;
    setStatus(`Error ${code}`, '#ef4444', false);
    if (retryable) retryBtn.style.display = 'inline-block';
    stopFramePump();
  });


  window.pulsepilot.onMetrics((m) => {
    if (!m) return;
    metricsCount++;
    if (metricsCount <= 3) {
      console.log("[PulsePilot] raw metrics #" + metricsCount, m);
      try { console.log("[PulsePilot] raw JSON #" + metricsCount, JSON.stringify(m)); } catch {}
    }

    const now = Date.now();
    const breathing = m.breathing || m.Breathing;
    const cardio = m.cardio || m.Cardio;

    // Helper: extract last numeric value, ignoring 0 placeholder if a real value already exists
    const lastNum = (arr, key) => {
      if (!Array.isArray(arr) || arr.length === 0) return null;
      for (let i = arr.length - 1; i >= 0; i--) {
        const item = arr[i];
        const v = key ? item?.[key] : item;
        if (v != null && !Number.isNaN(Number(v))) return Number(v);
      }
      return null;
    };

    // Breathing rate
    const brArr = breathing?.rate || breathing?.Rate || breathing?.breathing_rate;
    const br = lastNum(brArr, "value") ?? lastNum(brArr) ?? breathing?.rate_value;
    if (br != null && br > 0) {
      signal.breathingRate = br;
      signal.lastBreathingAt = now;
      brVal.textContent = br.toFixed(1);
    }

    // Pulse rate
    const prArr = cardio?.pulseRate || cardio?.pulse_rate || cardio?.PulseRate;
    const pr = lastNum(prArr, "value") ?? lastNum(prArr);
    if (pr != null && pr > 0) {
      signal.pulseRate = pr;
      signal.lastPulseAt = now;
      prVal.textContent = pr.toFixed(0);
    }

    // HRV (RMSSD) — event-driven; stays sticky; show accumulating state before first real value
    const hrvArr = cardio?.hrv || cardio?.Hrv;
    if (hrvArr && (Array.isArray(hrvArr) ? hrvArr.length > 0 : Object.keys(hrvArr).length > 0)) {
      console.log("[PulsePilot] hrv raw:", JSON.stringify(hrvArr));
    }
    let hrv = null;
    if (Array.isArray(hrvArr) && hrvArr.length > 0) {
      hrv = lastNum(hrvArr, "rmssd") ?? lastNum(hrvArr, "value") ?? lastNum(hrvArr);
    } else if (hrvArr && typeof hrvArr === "object") {
      hrv = hrvArr.rmssd ?? hrvArr.value ?? null;
    }
    if (hrv != null && Number(hrv) > 0) {
      signal.hrvRmssd = Number(hrv);
      hrvValueReceived = true;
      hrvVal.textContent = signal.hrvRmssd.toFixed(1);
      if (hrvCountdownEl) {
        hrvCountdownEl.textContent = "HRV ready";
        hrvCountdownEl.classList.add("ready");
      }
    } else if (signal.hrvRmssd == null && state === State.ACTIVE) {
      hrvVal.textContent = "…"; // accumulating 60s window
    }

    if (signal.breathingRate != null || signal.pulseRate != null) {
      if (state !== State.ACTIVE) {
        state = State.ACTIVE;
        hintEl.textContent = "";
        setStatus("REC — Live signal active", "#4ade80", true);
        console.log("[PulsePilot] state -> ACTIVE");
        startHrvCountdown();
      }
    } else {
      setStatus("REC — Receiving data (" + metricsCount + ")", "#4ade80", true);
    }
  });

}

async function startSession() {
  state = State.CALIBRATING;
  resetSignal();
  resetHrvCountdown();
  metricsCount = 0;
  hintEl.textContent = 'Requesting camera…';
  setStatus('Starting camera…', '#4f8cff', false);

  try {
    await ensureStream();
  } catch (e) {
    console.error('[PulsePilot] camera error', e);
    hintEl.textContent = `Camera error: ${e.message}`;
    setStatus('Camera failed', '#ef4444', false);
    retryBtn.style.display = 'inline-block';
    return;
  }

  hintEl.textContent = 'Starting SDK…';
  setStatus('Starting SDK…', '#4f8cff', false);

  try {
    await window.pulsepilot.startSdk(API_KEY);
  } catch (e) {
    console.error('[PulsePilot] SDK start failed', e);
    hintEl.textContent = `Failed to start SDK: ${e.message}`;
    setStatus('SDK start failed', '#ef4444', false);
    retryBtn.style.display = 'inline-block';
    return;
  }

  sendingFrames = true;
  startFramePump();
  setStatus('Camera live — sending frames', '#4f8cff', false);
}

async function retrySession() {
  retryBtn.style.display = 'none';
  stopFramePump();
  try { await window.pulsepilot.stopSdk(); } catch {}
  await startSession();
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
  const radius = orbRadius(phase);
  const hue = hueFromArousal(arousal);

  ctx.clearRect(0, 0, 600, 600);
  const cx = 300, cy = 300;

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = `hsla(${hue}, 70%, 55%, 0.85)`;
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
  if (state === State.ACTIVE) centerText = 'Breathe with the orb';
  else if (metricsCount > 0) centerText = 'Stabilizing…';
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
  startSession();
});

retryBtn.addEventListener('click', retrySession);
