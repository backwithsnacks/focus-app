const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fa', {
  state: () => ipcRenderer.invoke('state'),
  startBlock: (cfg) => ipcRenderer.invoke('start-block', cfg),
  endBlock: () => ipcRenderer.invoke('end-block'),
  savePreset: (p) => ipcRenderer.invoke('save-preset', p),
  deletePreset: (id) => ipcRenderer.invoke('delete-preset', id),
  addTask: (t) => ipcRenderer.invoke('add-task', t),
  updateTask: (t) => ipcRenderer.invoke('update-task', t),
  deleteTask: (id) => ipcRenderer.invoke('delete-task', id),
  saveMood: (m) => ipcRenderer.invoke('save-mood', m),
  settings: (s) => ipcRenderer.invoke('settings', s),
  joinLeague: (on) => ipcRenderer.invoke('join-league', on),
  dismissNotice: () => ipcRenderer.invoke('dismiss-notice'),
  runningApps: () => ipcRenderer.invoke('running-apps'),
  testIntercept: () => ipcRenderer.invoke('test-intercept'),
  resetData: () => ipcRenderer.invoke('reset-data'),
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onGoto: (fn) => ipcRenderer.on('goto', (_e, t) => fn(t)),
  // pause screen
  onOverlay: (fn) => ipcRenderer.on('overlay', (_e, o) => fn(o)),
  overlayAction: (a) => ipcRenderer.send('overlay-action', a),
});
