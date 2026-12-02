const $ = (id) => document.getElementById(id);
let current = null;
let endArmed = null;
let clock = null;

function fmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function render(o) {
  current = o;
  const isIntercept = o.mode === 'intercept';
  $('intercept').classList.toggle('hidden', !isIntercept);
  $('snoozeOver').classList.toggle('hidden', isIntercept);
  $('testNote').classList.toggle('hidden', !o.test);
  $('reasonBox').classList.remove('open');
  $('reasonText').value = '';
  $('allow').disabled = true;
  if (typeof endArmed !== 'undefined' && endArmed) { clearTimeout(endArmed); endArmed = null; }
  $('end').innerHTML = 'End the block early (&minus;15 XP)';

  if (isIntercept) {
    const what = $('what');
    what.textContent = o.kind === 'site' ? 'You opened ' : 'You opened ';
    const em = document.createElement('em');
    em.textContent = o.label || 'this app';
    what.appendChild(em);
    what.appendChild(document.createTextNode('.'));
    const left = o.snoozesLeft || 0;
    document.querySelectorAll('[data-min]').forEach((b) => { b.disabled = left <= 0; });
    $('snoozeNote').textContent = left > 0 ? `${left} snooze${left === 1 ? '' : 's'} left this block.` : 'No snoozes left this block.';
    setTimeout(() => $('back').focus(), 50);
  } else {
    setTimeout(() => $('backOnTime').focus(), 50);
  }

  clearInterval(clock);
  const tickPill = () => { $('pill').textContent = `${o.blockName} · ${fmt(o.endsAt - Date.now())} left`; };
  tickPill();
  clock = setInterval(tickPill, 1000);
}

window.fa.onOverlay(render);

$('back').onclick = () => window.fa.overlayAction({ type: 'back' });
$('backOnTime').onclick = () => window.fa.overlayAction({ type: 'back' });
$('more').onclick = () => window.fa.overlayAction({ type: 'more' });
document.querySelectorAll('[data-min]').forEach((b) => {
  b.onclick = () => window.fa.overlayAction({ type: 'snooze', minutes: Number(b.dataset.min) });
});
$('needIt').onclick = () => { $('reasonBox').classList.add('open'); $('reasonText').focus(); };
$('reasonText').oninput = () => { $('allow').disabled = $('reasonText').value.trim().length < 3; };
$('allow').onclick = () => window.fa.overlayAction({ type: 'reason', reason: $('reasonText').value });
$('end').onclick = () => {
  if ((current && current.test) || endArmed) { clearTimeout(endArmed); endArmed = null; return window.fa.overlayAction({ type: 'end' }); }
  $('end').textContent = 'Click again to end early and lose 15 XP';
  endArmed = setTimeout(() => { endArmed = null; $('end').innerHTML = 'End the block early (&minus;15 XP)'; }, 4000);
};
