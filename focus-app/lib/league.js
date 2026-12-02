// Demo league: 29 sample players whose weekly XP grows through the week.
// Deterministic per week + tier, so the board looks the same every time you open it.
const TIERS = ['Bronze', 'Silver', 'Gold', 'Sapphire', 'Emerald', 'Amethyst', 'Pearl', 'Obsidian', 'Diamond'];
const PROMOTE = 5; // top 5 move up
const DEMOTE = 5;  // bottom 5 move down
const HANDLES = [
  'nightowl_22', 'chai_and_code', 'deadline.dancer', 'quietgrind', 'pomodoro_pro', 'notes.by.n',
  'focusfox', 'studybuddy07', 'latte_lists', 'deepwork.daily', 'the_planner', 'marginnotes',
  'inkandhustle', 'early.riser', 'calm.kid', 'lofi_learner', 'tabcloser', 'mindful.mo',
  'sketchnotes', 'onemore.page', 'paper_plane', 'library.hours', 'stillwater_k', 'brainfuel',
  'tidy.desk', 'slow.and.steady', 'midnight.oil', 'checklist.queen', 'phone.down', 'just.start',
  'focus.fern', 'grind.mode.on', 'neat.notebook', 'kettle.on', 'word.count',
];

function weekStart(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - day);
  return x;
}
function weekKey(d = new Date()) {
  const s = weekStart(d);
  return `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}-${String(s.getDate()).padStart(2, '0')}`;
}
function weekProgress(now = new Date()) {
  const s = weekStart(now).getTime();
  return Math.min(1, Math.max(0, (now.getTime() - s) / (7 * 864e5)));
}

function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function players(wk, tier, progress) {
  const r = rng(`${wk}|${tier}`);
  const pool = HANDLES.slice();
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const scale = Math.pow(1.22, tier);
  return pool.slice(0, 29).map((name) => {
    const target = Math.round((120 + r() * 520) * scale);
    const pace = 0.7 + r() * 0.7; // some start fast, some finish strong
    const xp = Math.round(target * Math.pow(progress, pace));
    return { name, xp, you: false };
  });
}

function board(wk, tier, yourXp, yourName, progress) {
  const list = players(wk, tier, progress);
  list.push({ name: yourName || 'You', xp: Math.max(0, yourXp), you: true });
  list.sort((a, b) => b.xp - a.xp || (a.you ? -1 : 1));
  return list.map((p, i) => ({ ...p, rank: i + 1 }));
}

module.exports = { TIERS, PROMOTE, DEMOTE, weekStart, weekKey, weekProgress, board };
