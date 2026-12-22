const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pulsepilot', {
  getApiKey: () => ipcRenderer.invoke('pulsepilot:get-api-key'),
  startSdk: (apiKey) => ipcRenderer.invoke('pulsepilot:start-sdk', apiKey),
  stopSdk: () => ipcRenderer.invoke('pulsepilot:stop-sdk'),
  getDemoTrace: () => ipcRenderer.invoke('pulsepilot:get-demo-trace'),
  sendFrame: (width, height, data) =>
    ipcRenderer.send('pulsepilot:frame', { width, height, data }),
  onValidation: (cb) => ipcRenderer.on('pulsepilot:validation', (_e, p) => cb(p)),
  onError: (cb) => ipcRenderer.on('pulsepilot:error', (_e, p) => cb(p)),
  onMetrics: (cb) => ipcRenderer.on('pulsepilot:metrics', (_e, p) => cb(p)),
});
