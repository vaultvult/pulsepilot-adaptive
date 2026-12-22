import { app, BrowserWindow, session, ipcMain } from 'electron';
import {
  SmartSpectraSDK,
  PixelFormat,
  breathingMetrics,
  cardioMetrics,
  faceMetrics,
} from '@smartspectra/node-sdk';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let win = null;
let sdk = null;
let virtualTs = 0n;
const VIRTUAL_INTERVAL_US = 33333n; // 30 fps

function sendToRenderer(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, cb) => cb(permission === 'media')
  );

  // Demo trace loader (root demo-trace.json)
  const demoPath = path.join(__dirname, '..', 'demo-trace.json');
  ipcMain.handle('pulsepilot:get-demo-trace', () => {
    try {
      if (fs.existsSync(demoPath)) return JSON.parse(fs.readFileSync(demoPath, 'utf8'));
    } catch (e) {
      console.error('[PulsePilot] demo trace read error', e.message);
    }
    return null;
  });

  ipcMain.on('pulsepilot:frame', (_evt, payload) => {
    if (!sdk) return;
    try {
      const buf = Buffer.from(payload.data);
      const ts = Number(virtualTs);
      virtualTs += VIRTUAL_INTERVAL_US;
      sdk.sendFrame(buf, payload.width, payload.height, payload.width * 4, PixelFormat.kRGBA, ts);
    } catch (e) {
      console.error('[PulsePilot] sendFrame error', e.message);
    }
  });

  ipcMain.handle('pulsepilot:start-sdk', async (_evt, apiKey) => {
    if (sdk) {
      try { await sdk.stop(); } catch {}
      sdk = null;
    }
    virtualTs = BigInt(Date.now()) * 1000n;

    sdk = new SmartSpectraSDK({
      apiKey,
      requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
      enableTelemetry: true,
    });

    sdk.on('validationStatus', (code, ts, hint) =>
      sendToRenderer('pulsepilot:validation', { code, ts, hint })
    );
    sdk.on('error', (code, msg, retryable) =>
      sendToRenderer('pulsepilot:error', { code, msg, retryable })
    );
    sdk.on('metrics', (buf) => {
      try {
        const decoded = decodeMetrics(buf);
        if (!decoded || Buffer.isBuffer(decoded)) return;
        sendToRenderer('pulsepilot:metrics', decoded);
      } catch (e) {
        console.error('[PulsePilot] decode error', e.message);
      }
    });

    sdk.useCustomInput();
    await sdk.start();
    return { ok: true };
  });

  ipcMain.handle('pulsepilot:stop-sdk', async () => {
    if (sdk) { try { await sdk.stop(); } catch {} sdk = null; }
    return { ok: true };
  });

  win = new BrowserWindow({
    width: 1280,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'index.html'));
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
