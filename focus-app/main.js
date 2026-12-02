const { app, BrowserWindow, ipcMain, screen, Tray, Menu, Notification, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { startWatcher, listRunningApps } = require('./lib/watcher');
const league = require('./lib/league');

// ---------- XP rules (see the product concept doc) ----------
const XP = { minute: 1, resist: 5, complete: 20, task: 10, gaveIn: -10, early: -15 };
const RESIST_COOLDOWN_MS = 60 * 1000; // one resist award per minute, so it can't be farmed

const DEFAULT_SITES = ['Instagram', 'YouTube', 'Facebook', 'TikTok', 'Netflix', 'Reddit', 'Twitter', 'Snapchat', 'Pinterest', 'Prime Video', 'Hotstar'];
const BROWSERS = ['chrome', 'google chrome', 'msedge', 'microsoft edge', 'firefox', 'brave', 'brave browser', 'opera', 'vivaldi', 'arc', 'safari'];
const SYSTEM_APPS = ['', 'idle', 'explorer', 'searchhost', 'searchapp', 'startmenuexperiencehost', 'shellexperiencehost', 'lockapp', 'taskmgr',
  'applicationframehost', 'finder', 'loginwindow', 'dock', 'systemuiserver', 'control center', 'notification center', 'notificationcenter',
  'spotlight', 'screensaverengine', 'system settings', 'system preferences'];

let mainWin = null;
let overlayWin = null;
let tray = null;
let stopWatcher = null;
let quitting = false;
let data = null;
let active = null;        // the running work block
let overlay = null;       // what the pause screen is showing
let ignoreUntil = 0;
let lastWindow = { app: '', title: '' };
const seenApps = new Set();

// ---------- storage ----------
const dataFile = () => path.join(app.getPath('userData'), 'focus-data.json');
function defaults() {
  return {
    profile: { name: 'You' },
    settings: { blockedSites: DEFAULT_SITES.slice(), snoozeCap: 2 },
    presets: [],
    sessions: [],
    xpLog: [],
    tasks: [],
    league: { joined: false, tier: 0, weekKey: league.weekKey(), history: [], notice: null },
  };
}
function load() {
  try {
    const d = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    const base = defaults();
    data = { ...base, ...d, settings: { ...base.settings, ...d.settings }, league: { ...base.league, ...d.league } };
  } catch { data = defaults(); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(dataFile(), JSON.stringify(data, null, 1)); } catch (e) { console.error(e); }
  }, 200);
}
const id = () => crypto.randomBytes(6).toString('hex');
const lc = (s) => String(s || '').trim().toLowerCase();

// ---------- XP + league ----------
function addXp(amount, kind, note) {
  if (!amount) return;
  data.xpLog.push({ at: Date.now(), amount, kind, note: note || '' });
}
function weekXp(wkStartMs = league.weekStart().getTime(), endMs = Infinity) {
  return data.xpLog.filter((x) => x.at >= wkStartMs && x.at < endMs).reduce((s, x) => s + x.amount, 0);
}
function rollWeek() {
  const nowKey = league.weekKey();
  const L = data.league;
  if (L.weekKey === nowKey) return;
  if (L.joined) {
    const [y, m, d] = L.weekKey.split('-').map(Number);
    const start = new Date(y, m - 1, d).getTime();
    const end = start + 7 * 864e5;
    const final = league.board(L.weekKey, L.tier, weekXp(start, end), data.profile.name, 1);
    const me = final.find((p) => p.you);
    let result = 'stayed';
    if (me.rank <= league.PROMOTE && L.tier < league.TIERS.length - 1) { L.tier += 1; result = 'promoted'; }
    else if (me.rank > final.length - league.DEMOTE && L.tier > 0) { L.tier -= 1; result = 'demoted'; }
    L.history.push({ weekKey: L.weekKey, rank: me.rank, result, tier: L.tier });
    L.notice = { result, rank: me.rank, tier: league.TIERS[L.tier] };
  }
  L.weekKey = nowKey;
  save();
}

// ---------- state sent to the window ----------
function publicState() {
  rollWeek();
  const wxp = weekXp();
  const L = data.league;
  return {
    platform: process.platform,
    profile: data.profile,
    settings: data.settings,
    presets: data.presets,
    tasks: data.tasks,
    sessions: data.sessions.slice(-60),
    xpLog: data.xpLog.slice(-400),
    weekXp: wxp,
    totalXp: data.xpLog.reduce((s, x) => s + x.amount, 0),
    league: {
      joined: L.joined, tier: L.tier, tiers: league.TIERS, history: L.history, notice: L.notice,
      promote: league.PROMOTE, demote: league.DEMOTE,
      weekEndsAt: league.weekStart().getTime() + 7 * 864e5,
      board: L.joined ? league.board(L.weekKey, L.tier, wxp, data.profile.name, league.weekProgress()) : [],
    },
    active: active && {
      id: active.id, name: active.name, startedAt: active.startedAt, endsAt: active.endsAt, minutes: active.minutes,
      allowed: active.allowedDisplay.concat(active.reasonApps), resisted: active.resisted, gaveIn: active.gaveIn,
      snoozesLeft: Math.max(0, data.settings.snoozeCap - active.snoozes), snoozeUntil: active.snoozeUntil,
      taskId: active.taskId, xp: active.xp,
    },
    seenApps: [...seenApps],
    pendingMood: data.sessions.find((s) => s.end && s.mood === undefined && !s.moodSkipped) || null,
  };
}
function push() {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('state', publicState());
  updateTray();
}

// ---------- work blocks ----------
function startBlock(cfg) {
  if (active) return;
  const minutes = Math.max(1, Math.min(600, Math.round(Number(cfg.minutes) || 25)));
  const allowedDisplay = (cfg.allowedApps || []).map((s) => String(s).trim()).filter(Boolean);
  active = {
    id: id(), name: cfg.name || `${minutes}-minute block`, minutes, startedAt: Date.now(), endsAt: Date.now() + minutes * 60000,
    allowedDisplay, allowed: new Set(allowedDisplay.map(lc)), reasonApps: [], allowedSites: new Set(),
    snoozes: 0, snoozeUntil: null, snoozeMs: 0, snoozeStartedAt: null,
    resisted: 0, gaveIn: 0, reasons: [], lastResistAt: 0, taskId: cfg.taskId || null, xp: 0, test: false,
  };
  push();
}

function blockXp(amount, kind, note) {
  if (!active) return;
  active.xp += amount;
  addXp(amount, kind, note);
}

function finishBlock(early) {
  if (!active) return;
  if (active.test) { active = null; hideOverlay(); push(); return; }
  const now = Date.now();
  if (active.snoozeStartedAt) { active.snoozeMs += now - active.snoozeStartedAt; active.snoozeStartedAt = null; }
  const end = Math.min(now, active.endsAt);
  const focusedMin = Math.max(0, Math.floor((end - active.startedAt - active.snoozeMs) / 60000));
  blockXp(focusedMin * XP.minute, 'minutes', `${focusedMin} focused minutes`);
  blockXp(early ? XP.early : XP.complete, early ? 'early' : 'complete');
  data.sessions.push({
    id: active.id, name: active.name, start: active.startedAt, end: now, plannedMin: active.minutes, focusedMin,
    resisted: active.resisted, gaveIn: active.gaveIn, reasons: active.reasons, endedEarly: !!early,
    taskId: active.taskId, xp: active.xp,
  });
  active = null;
  hideOverlay();
  save();
  showMain();
  if (Notification.isSupported()) new Notification({ title: early ? 'Work block ended early' : 'Work block complete', body: 'How are you feeling? Tap to check in.' }).show();
  push();
}

function isOwnApp(name) {
  const n = lc(name);
  const exe = lc(path.basename(process.execPath, path.extname(process.execPath)));
  return n === exe || n === lc(app.getName()) || n === 'electron' || n.startsWith('focus app');
}

function blockedReason(win) {
  const n = lc(win.app);
  if (isOwnApp(n) || SYSTEM_APPS.includes(n)) return null;
  if (BROWSERS.includes(n)) {
    if (!active.allowed.has(n)) return { kind: 'app', label: win.app };
    const t = lc(win.title);
    const site = data.settings.blockedSites.find((s) => s && t.includes(lc(s)) && !active.allowedSites.has(lc(s)));
    return site ? { kind: 'site', label: site, site } : null;
  }
  if (active.allowed.has(n)) return null;
  return { kind: 'app', label: win.app };
}

function onWindow(win) {
  lastWindow = win;
  if (win.app && !SYSTEM_APPS.includes(lc(win.app)) && !isOwnApp(win.app)) seenApps.add(win.app);
  tick();
}

function tick() {
  if (!active) return;
  const now = Date.now();
  if (now >= active.endsAt) return finishBlock(false);
  if (overlay) return;
  if (active.snoozeUntil) {
    if (now < active.snoozeUntil) return;
    active.snoozeMs += now - active.snoozeStartedAt;
    active.snoozeStartedAt = null;
    active.snoozeUntil = null;
    return showOverlay({ mode: 'snooze-over' });
  }
  if (now < ignoreUntil) return;
  const why = blockedReason(lastWindow);
  if (why) showOverlay({ mode: 'intercept', ...why });
}

// ---------- the pause screen ----------
function createOverlay() {
  overlayWin = new BrowserWindow({
    show: false, frame: false, transparent: false, resizable: false, movable: false, minimizable: false,
    maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    backgroundColor: '#14121f',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlayWin.on('close', (e) => { if (!quitting) { e.preventDefault(); } });
}

function showOverlay(o) {
  if (!active) return;
  overlay = { ...o, snoozesLeft: Math.max(0, data.settings.snoozeCap - active.snoozes), blockName: active.name, endsAt: active.endsAt, test: !!(o.test || active.test) };
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  overlayWin.setBounds(d.bounds);
  overlayWin.webContents.send('overlay', overlay);
  overlayWin.show();
  overlayWin.moveTop();
  overlayWin.focus();
  if (process.platform === 'darwin') app.focus({ steal: true });
  push();
}

function hideOverlay() {
  overlay = null;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
}

function overlayAction(a) {
  if (!active || !overlay) return hideOverlay();
  const now = Date.now();
  const mode = overlay.mode;
  const test = overlay.test;
  if (a.type === 'back') {
    if (mode === 'intercept' && !test) {
      active.resisted += 1;
      if (now - active.lastResistAt > RESIST_COOLDOWN_MS) { blockXp(XP.resist, 'resist', overlay.label); active.lastResistAt = now; }
    }
    // Back on time after a snooze: neutral, 0 XP.
    hideOverlay();
    ignoreUntil = now + 1500;
    showMain();
  } else if (a.type === 'snooze' && mode === 'intercept') {
    if (active.snoozes >= data.settings.snoozeCap) return;
    const mins = [2, 3, 5].includes(Number(a.minutes)) ? Number(a.minutes) : 2;
    active.snoozes += 1;
    active.snoozeUntil = now + mins * 60000;
    active.snoozeStartedAt = now;
    hideOverlay();
  } else if (a.type === 'more' && mode === 'snooze-over') {
    // Stayed past the snooze: counts as giving in.
    if (!test) { active.gaveIn += 1; blockXp(XP.gaveIn, 'gave-in', 'stayed past snooze'); }
    active.snoozeUntil = now + 2 * 60000;
    active.snoozeStartedAt = now;
    hideOverlay();
  } else if (a.type === 'reason' && mode === 'intercept') {
    const reason = String(a.reason || '').trim().slice(0, 200);
    if (!reason) return;
    active.reasons.push({ at: now, what: overlay.label, reason });
    if (overlay.kind === 'site') active.allowedSites.add(lc(overlay.site));
    else { active.allowed.add(lc(overlay.label)); active.reasonApps.push(overlay.label); }
    hideOverlay();
    ignoreUntil = now + 1500;
  } else if (a.type === 'end') {
    hideOverlay();
    if (active.test) { active = null; push(); return; }
    if (test) { push(); return; }
    finishBlock(true);
    return;
  }
  save();
  push();
}

// ---------- tasks + reminders ----------
function dueEnd(t) { // a task is due at the end of its due date
  const [y, m, d] = t.due.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59).getTime();
}
function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  n.on('click', () => { showMain(); if (mainWin) mainWin.webContents.send('goto', 'tasks'); });
  n.show();
}
function checkReminders() {
  const now = Date.now();
  const today = new Date().toDateString();
  let changed = false;
  for (const t of data.tasks) {
    if (t.done || !t.due) continue;
    const left = dueEnd(t) - now;
    if (left < 0) {
      if (t.lastDaily !== today && new Date().getHours() >= 9) { notify(`Overdue: ${t.title}`, `${t.progress}% done.`); t.lastDaily = today; changed = true; }
    } else if (left <= 24 * 3600e3) {
      if (!t.lastHourly || now - t.lastHourly >= 3600e3) {
        const h = Math.max(1, Math.round(left / 3600e3));
        notify(`${t.title}: ${h} hour${h === 1 ? '' : 's'} left`, `${t.progress}% done. Start a work block?`);
        t.lastHourly = now; changed = true;
      }
    } else if (t.lastDaily !== today && new Date().getHours() >= 9) {
      const days = Math.ceil(left / 864e5);
      notify(`${t.title}: due in ${days} days`, `${t.progress}% done so far.`);
      t.lastDaily = today; changed = true;
    }
  }
  if (changed) save();
}

// ---------- tray (menu bar on Mac) ----------
function fmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function trayText() {
  const now = Date.now();
  if (active) return active.snoozeUntil ? `Snooze ${fmt(active.snoozeUntil - now)}` : `Focus ${fmt(active.endsAt - now)}`;
  const soon = data.tasks.filter((t) => !t.done && t.due && dueEnd(t) - now > 0 && dueEnd(t) - now <= 24 * 3600e3)
    .sort((a, b) => dueEnd(a) - dueEnd(b))[0];
  if (soon) return `${soon.title.slice(0, 18)} · ${Math.max(1, Math.round((dueEnd(soon) - now) / 3600e3))}h left`;
  return '';
}
function updateTray() {
  if (!tray) return;
  const t = trayText();
  if (process.platform === 'darwin') tray.setTitle(t ? ` ${t}` : '');
  tray.setToolTip(t ? `Focus App: ${t}` : 'Focus App');
}
function createTray() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')).resize({ width: 18, height: 18 });
  if (process.platform === 'darwin') img.setTemplateImage(true);
  tray = new Tray(img);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Focus App', click: showMain },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showMain);
  updateTray();
}

// ---------- main window ----------
function createMain() {
  mainWin = new BrowserWindow({
    width: 1120, height: 760, minWidth: 900, minHeight: 620, title: 'Focus App', icon: path.join(__dirname, 'assets', 'icon.png'), backgroundColor: '#f6f4ef', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  mainWin.removeMenu();
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.on('close', (e) => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
}
function showMain() {
  if (!mainWin) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  if (process.platform === 'darwin') app.focus({ steal: true });
}

// ---------- IPC ----------
ipcMain.handle('state', () => publicState());
ipcMain.handle('start-block', (_e, cfg) => { startBlock(cfg); return publicState(); });
ipcMain.handle('end-block', () => { if (active && active.test) { active = null; hideOverlay(); } else finishBlock(true); return publicState(); });
ipcMain.handle('save-preset', (_e, p) => {
  const preset = { id: p.id || id(), name: String(p.name || 'Preset').slice(0, 40), minutes: Number(p.minutes) || 25, allowedApps: p.allowedApps || [] };
  data.presets = data.presets.filter((x) => x.id !== preset.id).concat(preset);
  save(); push(); return publicState();
});
ipcMain.handle('delete-preset', (_e, pid) => { data.presets = data.presets.filter((x) => x.id !== pid); save(); push(); return publicState(); });
ipcMain.handle('add-task', (_e, t) => {
  data.tasks.push({ id: id(), title: String(t.title || '').slice(0, 80), due: t.due || '', progress: 0, maxProgress: 0, createdAt: Date.now(), done: false });
  save(); checkReminders(); push(); return publicState();
});
ipcMain.handle('update-task', (_e, t) => {
  const task = data.tasks.find((x) => x.id === t.id);
  if (task) {
    if (typeof t.title === 'string') task.title = t.title.slice(0, 80);
    if (typeof t.due === 'string') { task.due = t.due; task.lastDaily = null; task.lastHourly = null; }
    if (typeof t.progress === 'number') {
      const p = Math.max(0, Math.min(100, Math.round(t.progress / 10) * 10));
      if (p > (task.maxProgress || 0)) { addXp(XP.task, 'task', task.title); task.maxProgress = p; }
      task.progress = p;
      task.done = p >= 100;
    }
    save(); push();
  }
  return publicState();
});
ipcMain.handle('delete-task', (_e, tid) => { data.tasks = data.tasks.filter((x) => x.id !== tid); save(); push(); return publicState(); });
ipcMain.handle('save-mood', (_e, m) => {
  const s = data.sessions.find((x) => x.id === m.sessionId);
  if (s) { if (m.mood) s.mood = m.mood; else s.moodSkipped = true; save(); push(); }
  return publicState();
});
ipcMain.handle('settings', (_e, s) => {
  if (Array.isArray(s.blockedSites)) data.settings.blockedSites = s.blockedSites.map((x) => String(x).trim()).filter(Boolean).slice(0, 60);
  if (typeof s.snoozeCap === 'number') data.settings.snoozeCap = Math.max(0, Math.min(5, s.snoozeCap));
  if (typeof s.name === 'string' && s.name.trim()) data.profile.name = s.name.trim().slice(0, 24);
  save(); push(); return publicState();
});
ipcMain.handle('join-league', (_e, on) => { data.league.joined = !!on; data.league.weekKey = league.weekKey(); save(); push(); return publicState(); });
ipcMain.handle('dismiss-notice', () => { data.league.notice = null; save(); push(); return publicState(); });
ipcMain.handle('running-apps', async () => {
  const list = await listRunningApps();
  return [...new Set(list.concat([...seenApps]))].filter((n) => !SYSTEM_APPS.includes(lc(n)) && !isOwnApp(n)).sort((a, b) => a.localeCompare(b));
});
ipcMain.handle('test-intercept', () => {
  if (!active) {
    startBlock({ minutes: 5, name: 'Test block', allowedApps: [] });
    active.test = true;
  }
  showOverlay({ mode: 'intercept', kind: 'app', label: 'Instagram', test: true });
  return publicState();
});
ipcMain.handle('reset-data', async () => {
  const r = await dialog.showMessageBox(mainWin, { type: 'warning', buttons: ['Cancel', 'Erase everything'], defaultId: 0, cancelId: 0, message: 'Erase all blocks, tasks, XP and league progress?' });
  if (r.response === 1) { active = null; data = defaults(); save(); push(); }
  return publicState();
});
ipcMain.on('overlay-action', (_e, a) => overlayAction(a || {}));

// ---------- app lifecycle ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('com.focusapp.desktop');
    load();
    rollWeek();
    createMain();
    createOverlay();
    createTray();
    stopWatcher = startWatcher(onWindow);
    setInterval(() => { tick(); updateTray(); }, 1000);
    setInterval(checkReminders, 60 * 1000);
    setTimeout(checkReminders, 5000);
    setInterval(() => { if (data.league.weekKey !== league.weekKey()) push(); }, 60 * 1000);
  });
  app.on('activate', showMain);
  app.on('before-quit', () => {
    quitting = true;
    if (stopWatcher) stopWatcher();
    try { fs.writeFileSync(dataFile(), JSON.stringify(data, null, 1)); } catch { /* ignore */ }
  });
  app.on('window-all-closed', () => { /* keep running in the tray */ });
}
