/* global fa */
const api = window.fa;
let S = null;            // state from the main process
let view = 'focus';
const draft = { minutes: 30, custom: '', name: '', allowed: null, taskId: '', addApp: '', presetName: '', taskTitle: '', taskDue: '', newSite: '' };
let runningApps = [];
let moodPick = null;
let moodProgress = null;
let timerHandle = null;

const MOODS = [
  { key: 'charged', label: 'Charged', color: '#e8a33d' },
  { key: 'good', label: 'Good', color: '#1f9d6b' },
  { key: 'steady', label: 'Steady', color: '#4b7bd6' },
  { key: 'drained', label: 'Drained', color: '#8a7fa6' },
  { key: 'low', label: 'Low', color: '#c45a6a' },
];
const TIER_COLORS = ['#b0703c', '#9aa3ad', '#e0ac2b', '#2f6fd6', '#1f9d6b', '#8b5cf6', '#cfc3b0', '#3b3446', '#45bfe0'];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function fmtClock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function fmtLeft(ms) {
  if (ms <= 0) return 'now';
  const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
function dueEnd(due) { const [y, m, d] = due.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59).getTime(); }
function dayLabel(due) { const [y, m, d] = due.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); }
function todayStr() { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; }

function badge(tier, size = 44) {
  const c = TIER_COLORS[tier] || '#999';
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">
    <path d="M24 3l18 10v22L24 45 6 35V13z" fill="${c}"/>
    <path d="M24 3l18 10v22L24 45 6 35V13z" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/>
    <path d="M24 12l9 5v12l-9 5-9-5V17z" fill="rgba(255,255,255,.28)"/>
  </svg>`;
}

// ---------- rendering ----------
function render() {
  if (!S) return;
  const focused = document.activeElement && document.activeElement.id;
  const sel = focused && document.activeElement.selectionStart;
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  renderSide();
  const v = $('#view');
  v.innerHTML = `<div class="page">${({ focus: viewFocus, tasks: viewTasks, league: viewLeague, insights: viewInsights, settings: viewSettings })[view]()}</div>`;
  bind(v);
  renderModal();
  if (focused) {
    const el = document.getElementById(focused);
    if (el) { el.focus(); try { if (sel != null) el.setSelectionRange(sel, sel); } catch { /* not a text field */ } }
  }
  startTimer();
}

function renderSide() {
  const L = S.league;
  $('#sideFoot').innerHTML = `<div class="xpcard" data-go="league">
    ${badge(L.tier, 38)}
    <div><div class="big">${S.weekXp} XP</div><div class="small">this week · ${esc(L.tiers[L.tier])}${L.joined ? '' : ' (not joined)'}</div></div>
  </div>`;
  $('#sideFoot .xpcard').onclick = () => go('league');
}

function viewFocus() {
  if (S.active) return viewActive();
  if (draft.allowed === null) draft.allowed = [];
  const taskOpts = S.tasks.filter((t) => !t.done).map((t) => `<option value="${esc(t.id)}" ${draft.taskId === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('');
  const apps = [...new Set(runningApps.concat(draft.allowed))];
  const lengths = [25, 30, 45, 60, 90];
  return `
  <div class="head"><div><h1>Start a work block</h1><p class="lede">Pick how long, and the only apps this work needs. Everything else gets a pause screen.</p></div></div>
  <div class="card">
    <div class="field">
      <label>How long</label>
      <div class="row">
        ${lengths.map((m) => `<button class="chip ${!draft.custom && draft.minutes === m ? 'on' : ''}" data-len="${m}">${m} min</button>`).join('')}
        <input type="number" id="customLen" min="1" max="600" placeholder="Custom" value="${esc(draft.custom)}" style="width:110px">
      </div>
    </div>
    <div class="field">
      <label>Allowed apps</label>
      <div class="chips">
        ${apps.length ? apps.map((a) => `<button class="chip ${draft.allowed.includes(a) ? 'on' : ''}" data-app="${esc(a)}">${esc(a)}</button>`).join('') : '<span class="muted">Looking for open apps…</span>'}
      </div>
      <div class="row" style="margin-top:10px">
        <input type="text" id="addApp" placeholder="Add an app by name, e.g. Spotify" value="${esc(draft.addApp)}" style="width:280px">
        <button class="btn" data-act="add-app">Add</button>
        <button class="btn ghost" data-act="refresh-apps">Refresh list</button>
      </div>
      <p class="hint">If you allow your browser, it stays usable but these sites are paused: ${esc(S.settings.blockedSites.join(', '))}. Change the list in Settings.</p>
    </div>
    <div class="grid2">
      <div class="field"><label>Working on (optional)</label>
        <select id="taskPick" style="width:100%"><option value="">No task</option>${taskOpts}</select></div>
      <div class="field"><label>Name (optional)</label>
        <input type="text" id="blockName" placeholder="e.g. Essay writing" value="${esc(draft.name)}" style="width:100%"></div>
    </div>
    <div class="row">
      <button class="btn primary big" data-act="start">Start ${draft.custom || draft.minutes}-minute block</button>
      <span class="spacer"></span>
      <input type="text" id="presetName" placeholder="Preset name" value="${esc(draft.presetName)}" style="width:170px">
      <button class="btn" data-act="save-preset">Save as preset</button>
    </div>
  </div>
  <h2>Your presets</h2>
  ${S.presets.length ? `<div class="presets">${S.presets.map((p) => `
    <div class="preset">
      <div class="name">${esc(p.name)}</div>
      <div class="meta">${p.minutes} min · ${p.allowedApps.length ? esc(p.allowedApps.join(', ')) : 'no apps allowed'}</div>
      <div class="row"><button class="btn primary" data-preset-start="${esc(p.id)}">Start</button><span class="spacer"></span><button class="btn ghost" data-preset-del="${esc(p.id)}">Delete</button></div>
    </div>`).join('')}</div>` : '<div class="card empty">Save blocks you repeat, like "Daily study, 45 min, Notion + Spotify", and start them in one click.</div>'}`;
}

function viewActive() {
  const a = S.active;
  const task = a.taskId && S.tasks.find((t) => t.id === a.taskId);
  const snoozing = a.snoozeUntil && a.snoozeUntil > Date.now();
  return `
  <div class="head"><div><h1>${esc(a.name)}</h1><p class="lede">${task ? `Working on <b>${esc(task.title)}</b>. ` : ''}Stay with it. Distracting apps get a pause screen.</p></div></div>
  ${snoozing ? `<div class="banner"><b>Snoozed.</b> <span>Blocking resumes in <span id="snoozeLeft">${fmtClock(a.snoozeUntil - Date.now())}</span>.</span></div>` : ''}
  <div class="card active">
    <div class="ring">
      <svg width="320" height="320" viewBox="0 0 320 320">
        <circle cx="160" cy="160" r="140" fill="none" stroke="var(--ring-track)" stroke-width="18"/>
        <circle id="ringArc" cx="160" cy="160" r="140" fill="none" stroke="var(--accent)" stroke-width="18" stroke-linecap="round" stroke-dasharray="${2 * Math.PI * 140}" stroke-dashoffset="0"/>
      </svg>
      <div class="center"><div><div class="time" id="timeLeft">${fmtClock(a.endsAt - Date.now())}</div><div class="sub">left of ${a.minutes} min</div></div></div>
    </div>
    <div>
      <div class="lbl">Allowed in this block</div>
      <div class="chips">${a.allowed.length ? a.allowed.map((x) => `<span class="chip static on">${esc(x)}</span>`).join('') : '<span class="muted">Nothing but this app</span>'}</div>
      <div class="stats">
        <div class="stat"><div class="n">${a.resisted}</div><div class="t">Times resisted</div></div>
        <div class="stat"><div class="n">${a.gaveIn}</div><div class="t">Times gave in</div></div>
        <div class="stat"><div class="n">${a.snoozesLeft}</div><div class="t">Snoozes left</div></div>
        <div class="stat"><div class="n">${a.xp >= 0 ? '+' : ''}${a.xp}</div><div class="t">XP so far</div></div>
      </div>
      <div class="row"><button class="btn danger" data-act="end">End early (&minus;15 XP)</button></div>
    </div>
  </div>`;
}

function viewTasks() {
  const now = Date.now();
  const open = S.tasks.filter((t) => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const done = S.tasks.filter((t) => t.done);
  const row = (t) => {
    let dueTxt = 'No due date', urgent = false;
    if (t.due) {
      const left = dueEnd(t.due) - now;
      urgent = left < 24 * 36e5;
      dueTxt = left < 0 ? `Overdue · was due ${dayLabel(t.due)}` : `Due ${dayLabel(t.due)} · ${fmtLeft(left)} left`;
    }
    return `<div class="task ${t.done ? 'done' : ''}">
      <div><div class="title">${esc(t.title)}</div><div class="due ${urgent && !t.done ? 'urgent' : ''}">${t.done ? 'Done' : esc(dueTxt)}</div></div>
      <div class="prog">
        <button class="step" data-prog="${esc(t.id)}" data-delta="-10" aria-label="Less">&minus;</button>
        <div class="bar"><div style="width:${t.progress}%"></div></div>
        <button class="step" data-prog="${esc(t.id)}" data-delta="10" aria-label="More">+</button>
        <span class="pct">${t.progress}%</span>
      </div>
      <div class="row">
        ${t.done ? '' : `<button class="btn" data-focus-task="${esc(t.id)}">Focus on this</button>`}
        <button class="btn ghost" data-task-del="${esc(t.id)}">Delete</button>
      </div>
    </div>`;
  };
  return `
  <div class="head"><div><h1>Tasks</h1><p class="lede">Work to be done this month. You get a daily reminder until the due date, then hourly reminders in the last 24 hours.</p></div></div>
  <div class="card">
    <div class="row">
      <input type="text" id="taskTitle" placeholder="e.g. Submit Sunday assignment" value="${esc(draft.taskTitle)}" style="flex:1;min-width:220px">
      <input type="date" id="taskDue" min="${todayStr()}" value="${esc(draft.taskDue)}">
      <button class="btn primary" data-act="add-task">Add task</button>
    </div>
    <p class="hint">Moving a task forward earns 10 XP each time it reaches a new high.</p>
  </div>
  <h2>To do</h2>
  <div class="tasklist">${open.length ? open.map(row).join('') : '<div class="card empty">Nothing due. Add your next assignment above.</div>'}</div>
  ${done.length ? `<h2>Done</h2><div class="tasklist">${done.map(row).join('')}</div>` : ''}`;
}

function viewLeague() {
  const L = S.league;
  const notice = L.notice ? `<div class="banner ${L.notice.result === 'promoted' ? 'good' : L.notice.result === 'demoted' ? 'bad' : ''}">
      <b>${L.notice.result === 'promoted' ? `Promoted to ${esc(L.notice.tier)}!` : L.notice.result === 'demoted' ? `Moved down to ${esc(L.notice.tier)}.` : `You stayed in ${esc(L.notice.tier)}.`}</b>
      <span>Last week you finished #${L.notice.rank}.</span><span class="spacer"></span><button class="btn ghost" data-act="dismiss">OK</button></div>` : '';
  const ladder = `<div class="ladder">${L.tiers.map((t, i) => `<div class="tier ${i === L.tier ? 'on' : i < L.tier ? 'past' : ''}">${badge(i, i === L.tier ? 52 : 40)}<span>${esc(t)}</span></div>`).join('')}</div>`;
  if (!L.joined) {
    return `
    <div class="head"><div><h1>League</h1><p class="lede">Compete each week with 29 people at your level. Top ${L.promote} move up, bottom ${L.demote} move down.</p></div></div>
    ${notice}
    <div class="card">${ladder}
      <p style="margin:22px 0 6px;font-size:15px">You're in <b>${esc(L.tiers[L.tier])}</b>. Join this week's league to see where your ${S.weekXp} XP ranks.</p>
      <p class="hint">Your XP, times resisted and times gave in stay private until you join. Joining shows them to your league.</p>
      <div class="row" style="margin-top:14px"><button class="btn primary big" data-act="join">Join this week's league</button></div>
    </div>
    <p class="hint">Demo league: the other players are sample players for the project, not real people.</p>`;
  }
  const n = L.board.length;
  const canUp = L.tier < L.tiers.length - 1, canDown = L.tier > 0;
  const rows = L.board.map((p) => {
    let pre = '';
    if (canUp && p.rank === 1) pre = '<tr class="zone up"><td colspan="3">Promotion zone</td></tr>';
    if (canUp && p.rank === L.promote + 1) pre = '<tr class="zone"><td colspan="3"></td></tr>';
    if (canDown && p.rank === n - L.demote + 1) pre = '<tr class="zone down"><td colspan="3">Demotion zone</td></tr>';
    const hue = [...p.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    return `${pre}<tr class="${p.you ? 'you' : ''}"><td class="rank">${p.rank}</td>
      <td><span class="avatar" style="background:hsl(${hue} 45% 52%)">${esc(p.name.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase() || 'ME')}</span>${esc(p.name)}${p.you ? ' (you)' : ''}</td>
      <td class="xp">${p.xp} XP</td></tr>`;
  }).join('');
  return `
  <div class="head"><div><h1>${esc(L.tiers[L.tier])} League</h1><p class="lede">Week ends in ${fmtLeft(L.weekEndsAt - Date.now())}. Top ${L.promote} move up, bottom ${L.demote} move down.</p></div>
    <button class="btn ghost" data-act="leave">Leave league</button></div>
  ${notice}
  <div class="card" style="margin-bottom:16px">${ladder}</div>
  <div class="card"><table class="board">${rows}</table></div>
  <p class="hint">Demo league: the other players are sample players for the project, not real people.</p>`;
}

function viewInsights() {
  const sessions = S.sessions;
  const today = new Date().toDateString();
  const focusToday = sessions.filter((s) => new Date(s.start).toDateString() === today).reduce((a, s) => a + s.focusedMin, 0);
  const resisted = sessions.reduce((a, s) => a + s.resisted, 0);
  const gaveIn = sessions.reduce((a, s) => a + s.gaveIn, 0);
  const completed = sessions.filter((s) => !s.endedEarly).length;
  // XP per day, last 7 days
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    const s = d.getTime(), e = s + 864e5;
    days.push({ label: d.toLocaleDateString(undefined, { weekday: 'short' }), xp: Math.max(0, S.xpLog.filter((x) => x.at >= s && x.at < e).reduce((a, x) => a + x.amount, 0)) });
  }
  const max = Math.max(10, ...days.map((d) => d.xp));
  const moods = MOODS.map((m) => ({ ...m, n: sessions.filter((s) => s.mood === m.key).length }));
  const moodTotal = moods.reduce((a, m) => a + m.n, 0);
  const avg = (keys) => { const l = sessions.filter((s) => keys.includes(s.mood) && s.focusedMin > 0); return l.length && moodTotal >= 3 ? Math.round(l.reduce((a, s) => a + s.focusedMin, 0) / l.length) : null; };
  const up = avg(['charged', 'good']), down = avg(['drained', 'low']);
  let insight = 'Check in after at least 3 blocks to see what leaves you charged or drained.';
  if (up != null && down != null) insight = `You feel charged or good after blocks of about ${up} minutes, and drained or low after about ${down} minutes.`;
  else if (up != null) insight = `You feel charged or good after blocks of about ${up} minutes.`;
  const moodName = (k) => (MOODS.find((m) => m.key === k) || {}).label || '—';
  return `
  <div class="head"><div><h1>Insights</h1><p class="lede">How your focus is going. Mood stays private and never affects the leaderboard.</p></div></div>
  <div class="tiles">
    <div class="tile"><div class="n">${focusToday}</div><div class="t">Focus minutes today</div></div>
    <div class="tile"><div class="n">${S.weekXp}</div><div class="t">XP this week</div></div>
    <div class="tile"><div class="n">${resisted}</div><div class="t">Times resisted</div></div>
    <div class="tile"><div class="n">${gaveIn}</div><div class="t">Times gave in</div></div>
    <div class="tile"><div class="n">${completed}</div><div class="t">Blocks completed</div></div>
  </div>
  <div class="grid2" style="margin-top:16px">
    <div class="card"><div class="lbl">XP, last 7 days</div>
      <div class="bars">${days.map((d) => `<div class="col"><span class="v">${d.xp}</span><div class="b" style="height:${(d.xp / max) * 110}px"></div><span class="d">${esc(d.label)}</span></div>`).join('')}</div>
    </div>
    <div class="card"><div class="lbl">Mood after blocks</div>
      <div class="moodbar">${moodTotal ? moods.filter((m) => m.n).map((m) => `<div style="width:${(m.n / moodTotal) * 100}%;background:${m.color}"></div>`).join('') : ''}</div>
      <div class="legend">${moods.map((m) => `<span><i style="background:${m.color}"></i>${m.label} ${m.n}</span>`).join('')}</div>
      <p style="margin-top:18px;line-height:1.5">${esc(insight)}</p>
    </div>
  </div>
  <h2>Recent blocks</h2>
  <div class="card">${sessions.length ? `<table class="list"><tr><th>When</th><th>Block</th><th class="r">Focused</th><th class="r">Resisted</th><th class="r">Gave in</th><th>Mood</th><th class="r">XP</th></tr>
    ${sessions.slice().reverse().slice(0, 15).map((s) => `<tr><td>${new Date(s.start).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</td>
      <td>${esc(s.name)}${s.endedEarly ? ' <span class="muted">(ended early)</span>' : ''}</td><td class="r">${s.focusedMin} min</td><td class="r">${s.resisted}</td><td class="r">${s.gaveIn}</td>
      <td>${esc(moodName(s.mood))}</td><td class="r">${s.xp >= 0 ? '+' : ''}${s.xp}</td></tr>`).join('')}</table>` : '<div class="empty">Your finished blocks show up here.</div>'}</div>`;
}

function viewSettings() {
  const mac = S.platform === 'darwin';
  return `
  <div class="head"><div><h1>Settings</h1></div></div>
  <div class="card">
    <div class="field"><label>Your name on the leaderboard</label>
      <div class="row"><input type="text" id="profName" value="${esc(S.profile.name)}" maxlength="24" style="width:240px"><button class="btn" data-act="save-name">Save</button></div></div>
    <div class="field"><label>Paused websites</label>
      <div class="chips">${S.settings.blockedSites.map((s, i) => `<button class="chip" data-site-del="${i}">${esc(s)}<span class="x">&times;</span></button>`).join('')}</div>
      <div class="row" style="margin-top:10px"><input type="text" id="newSite" placeholder="Add a site, e.g. Twitch" value="${esc(draft.newSite)}" style="width:240px"><button class="btn" data-act="add-site">Add</button></div>
      <p class="hint">A site is paused when its name appears in the browser tab's title. This works when your browser is an allowed app in the block.</p></div>
    <div class="field"><label>Snoozes per block</label>
      <div class="row">${[0, 1, 2, 3, 5].map((n) => `<button class="chip ${S.settings.snoozeCap === n ? 'on' : ''}" data-cap="${n}">${n}</button>`).join('')}</div>
      <p class="hint">How many times "Just 2 minutes" can be used in one block.</p></div>
    <div class="field"><label>Try it</label>
      <button class="btn" data-act="test">Test the pause screen</button>
      <p class="hint">Shows the pause screen as if you opened Instagram. No XP is counted.</p></div>
    ${mac ? `<div class="field"><label>Mac permissions</label>
      <p class="hint" style="margin-top:0">The first time a block catches your browser, macOS asks whether Focus App may read the tab title from Chrome or Safari. Click OK so it can pause sites like YouTube.</p></div>` : ''}
    <div class="field" style="margin-bottom:0"><label>Data</label>
      <button class="btn danger" data-act="reset">Erase all data</button>
      <p class="hint">Everything stays on this computer. Nothing is uploaded.</p></div>
  </div>`;
}

function renderModal() {
  const m = $('#modal');
  const s = S.pendingMood;
  if (!s) { m.innerHTML = ''; moodPick = null; return; }
  const task = s.taskId && S.tasks.find((t) => t.id === s.taskId);
  if (moodProgress === null && task) moodProgress = task.progress;
  m.innerHTML = `<div class="backdrop"><div class="dialog">
    <h3>${s.endedEarly ? 'Block ended.' : 'Block complete!'} How do you feel?</h3>
    <p class="muted" style="margin:0">${esc(s.name)} · ${s.focusedMin} focused min · ${s.xp >= 0 ? '+' : ''}${s.xp} XP</p>
    <div class="moods">${MOODS.map((md) => `<button class="mood ${moodPick === md.key ? 'on' : ''}" data-mood="${md.key}"><span class="face" style="background:${md.color}"></span>${md.label}</button>`).join('')}</div>
    ${task ? `<div class="field"><label>How far is "${esc(task.title)}" now? <span id="mpv">${moodProgress}%</span></label>
      <input type="range" id="moodProg" min="0" max="100" step="10" value="${moodProgress}"></div>` : ''}
    <div class="row"><button class="btn ghost" data-act="mood-skip">Skip</button><span class="spacer"></span>
      <button class="btn primary" data-act="mood-save" ${moodPick ? '' : 'disabled'}>Save</button></div>
  </div></div>`;
  bind(m);
}

// ---------- events ----------
function go(v) { view = v; if (v === 'focus') refreshApps(); render(); }
async function act(p) { S = await p; render(); }

async function refreshApps() {
  try { runningApps = await api.runningApps(); } catch { runningApps = []; }
  if (view === 'focus' && !S?.active) render();
}

function bind(root) {
  $$('[data-len]', root).forEach((b) => (b.onclick = () => { draft.minutes = Number(b.dataset.len); draft.custom = ''; render(); }));
  $$('[data-app]', root).forEach((b) => (b.onclick = () => {
    const a = b.dataset.app;
    draft.allowed = draft.allowed.includes(a) ? draft.allowed.filter((x) => x !== a) : draft.allowed.concat(a);
    render();
  }));
  const on = (id, ev, fn) => { const el = $('#' + id, root); if (el) el[ev] = fn; };
  on('customLen', 'oninput', (e) => { draft.custom = e.target.value; const btn = $('[data-act=start]'); if (btn) btn.textContent = `Start ${draft.custom || draft.minutes}-minute block`; $$('[data-len]').forEach((b) => b.classList.toggle('on', !draft.custom && Number(b.dataset.len) === draft.minutes)); });
  on('addApp', 'oninput', (e) => { draft.addApp = e.target.value; });
  on('addApp', 'onkeydown', (e) => { if (e.key === 'Enter') addApp(); });
  on('blockName', 'oninput', (e) => { draft.name = e.target.value; });
  on('presetName', 'oninput', (e) => { draft.presetName = e.target.value; });
  on('taskPick', 'onchange', (e) => { draft.taskId = e.target.value; });
  on('taskTitle', 'oninput', (e) => { draft.taskTitle = e.target.value; });
  on('taskTitle', 'onkeydown', (e) => { if (e.key === 'Enter') addTask(); });
  on('taskDue', 'onchange', (e) => { draft.taskDue = e.target.value; });
  on('newSite', 'oninput', (e) => { draft.newSite = e.target.value; });
  on('newSite', 'onkeydown', (e) => { if (e.key === 'Enter') addSite(); });
  on('moodProg', 'oninput', (e) => { moodProgress = Number(e.target.value); const l = $('#mpv'); if (l) l.textContent = `${moodProgress}%`; });

  $$('[data-act]', root).forEach((b) => (b.onclick = () => actions[b.dataset.act]?.()));
  $$('[data-preset-start]', root).forEach((b) => (b.onclick = () => {
    const p = S.presets.find((x) => x.id === b.dataset.presetStart);
    if (p) act(api.startBlock({ minutes: p.minutes, allowedApps: p.allowedApps, name: p.name }));
  }));
  $$('[data-preset-del]', root).forEach((b) => (b.onclick = () => act(api.deletePreset(b.dataset.presetDel))));
  $$('[data-prog]', root).forEach((b) => (b.onclick = () => {
    const t = S.tasks.find((x) => x.id === b.dataset.prog);
    if (t) act(api.updateTask({ id: t.id, progress: t.progress + Number(b.dataset.delta) }));
  }));
  $$('[data-task-del]', root).forEach((b) => (b.onclick = () => { if (confirm('Delete this task?')) act(api.deleteTask(b.dataset.taskDel)); }));
  $$('[data-focus-task]', root).forEach((b) => (b.onclick = () => {
    const t = S.tasks.find((x) => x.id === b.dataset.focusTask);
    draft.taskId = b.dataset.focusTask; if (t && !draft.name) draft.name = t.title; go('focus');
  }));
  $$('[data-site-del]', root).forEach((b) => (b.onclick = () => {
    const list = S.settings.blockedSites.filter((_, i) => i !== Number(b.dataset.siteDel));
    act(api.settings({ blockedSites: list }));
  }));
  $$('[data-cap]', root).forEach((b) => (b.onclick = () => act(api.settings({ snoozeCap: Number(b.dataset.cap) }))));
  $$('[data-mood]', root).forEach((b) => (b.onclick = () => { moodPick = b.dataset.mood; renderModal(); }));
}

function addApp() {
  const a = draft.addApp.trim();
  if (!a) return;
  if (!draft.allowed.includes(a)) draft.allowed.push(a);
  if (!runningApps.includes(a)) runningApps.push(a);
  draft.addApp = '';
  render();
}
function addTask() {
  if (!draft.taskTitle.trim()) return;
  const t = { title: draft.taskTitle.trim(), due: draft.taskDue };
  draft.taskTitle = ''; draft.taskDue = '';
  act(api.addTask(t));
}
function addSite() {
  const s = draft.newSite.trim();
  if (!s) return;
  draft.newSite = '';
  act(api.settings({ blockedSites: S.settings.blockedSites.concat(s) }));
}

const actions = {
  'add-app': addApp,
  'refresh-apps': refreshApps,
  start: () => {
    const minutes = Number(draft.custom) || draft.minutes;
    act(api.startBlock({ minutes, allowedApps: draft.allowed, taskId: draft.taskId || null, name: draft.name.trim() || undefined }));
    draft.name = '';
  },
  'save-preset': () => {
    const name = draft.presetName.trim() || draft.name.trim() || `${Number(draft.custom) || draft.minutes}-minute block`;
    draft.presetName = '';
    act(api.savePreset({ name, minutes: Number(draft.custom) || draft.minutes, allowedApps: draft.allowed }));
  },
  end: () => { if (confirm('End this work block early? You lose 15 XP.')) act(api.endBlock()); },
  'add-task': addTask,
  join: () => act(api.joinLeague(true)),
  leave: () => { if (confirm('Leave the league? Your stats become private again.')) act(api.joinLeague(false)); },
  dismiss: () => act(api.dismissNotice()),
  'save-name': () => { const v = $('#profName').value; act(api.settings({ name: v })); },
  'add-site': addSite,
  test: () => act(api.testIntercept()),
  reset: () => act(api.resetData()),
  'mood-skip': () => { const s = S.pendingMood; moodPick = null; moodProgress = null; act(api.saveMood({ sessionId: s.id, mood: null })); },
  'mood-save': async () => {
    const s = S.pendingMood;
    const task = s.taskId && S.tasks.find((t) => t.id === s.taskId);
    if (task && moodProgress !== null && moodProgress !== task.progress) await api.updateTask({ id: task.id, progress: moodProgress });
    const mood = moodPick; moodPick = null; moodProgress = null;
    act(api.saveMood({ sessionId: s.id, mood }));
  },
};

// live countdown without re-rendering the page
function startTimer() {
  clearInterval(timerHandle);
  if (!S.active) return;
  timerHandle = setInterval(() => {
    if (!S.active) return clearInterval(timerHandle);
    const a = S.active;
    const left = a.endsAt - Date.now();
    const t = $('#timeLeft'); if (t) t.textContent = fmtClock(left);
    const arc = $('#ringArc');
    if (arc) { const c = 2 * Math.PI * 140; arc.setAttribute('stroke-dashoffset', String(c * (1 - Math.max(0, left) / (a.minutes * 60000)))); }
    const sl = $('#snoozeLeft');
    if (sl) { const l = a.snoozeUntil - Date.now(); if (l <= 0) render(); else sl.textContent = fmtClock(l); }
  }, 250);
}

$$('#nav button').forEach((b) => (b.onclick = () => go(b.dataset.view)));
api.onState((s) => { const wasActive = !!S?.active; S = s; if (wasActive !== !!s.active || view !== 'focus' || !document.activeElement || document.activeElement === document.body) render(); else { renderSide(); renderModal(); startTimer(); } });
api.onGoto((v) => go(v));
api.state().then((s) => { S = s; render(); refreshApps(); });
setInterval(() => { if (view === 'league' && S && S.league.joined) api.state().then((s) => { S = s; if (!document.activeElement || document.activeElement === document.body) render(); }); }, 60000);
