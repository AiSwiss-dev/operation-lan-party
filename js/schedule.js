// =====================================================================
//  TAGESABLAUF – Status pro Programmpunkt (ERLEDIGT / LÄUFT / NÄCHSTES)
//  Vorrang (von oben nach unten):
//   1. Commander in MISSION OPS: "JETZT" gesetzt → davor alles erledigt,
//      danach noch offen; abgehakte Punkte sind immer erledigt
//   2. Live-Daten (Quiz beendet, Bracket-Champion steht …)
//   3. Uhr am Eventtag (questions.js → SCHEDULE, eventDate)
// =====================================================================

import { h } from './utils.js';
import { SCHEDULE, TEXT } from './questions.js';

function at(hhmm) {
  const [d, m, y] = TEXT.eventDate.split('.').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0).getTime();
}

// hints: { quiz: 'done' | 'live' | null, bracket: …, cs: …, cs2: … }
// marks: { done: [0, 1], live: 2 | null } – vom Commander (schedule_marks)
export function scheduleStatus(now = Date.now(), hints = {}, marks = null) {
  const items = SCHEDULE.map((s, i) => {
    const start = at(s.start);
    const next = SCHEDULE[i + 1];
    const end = s.end ? at(s.end) : next ? at(next.start) : at('23:59') + 6 * 3600000;
    let state = now >= end ? 'done' : now >= start ? 'live' : 'todo';
    const hint = s.key ? hints[s.key] : null;
    if (hint === 'done') state = 'done';
    else if (hint === 'live') state = 'live';
    return { ...s, i, startMs: start, endMs: end, state, from: s.from || s.start, to: s.to || s.end || '' };
  });
  // Live-Daten ziehen vorherige Punkte mit: läuft das Turnier, ist das Quiz vorbei
  const lastActive = items.reduce((n, it) => (it.state !== 'todo' && hintsFor(it, hints) ? it.i : n), -1);
  for (const it of items) if (it.i < lastActive && it.state === 'todo') it.state = 'done';
  // Läuft laut Live-Daten noch ein Punkt (z. B. Turnier dauert länger),
  // starten spätere Punkte nicht nur wegen der Uhr
  const dataLive = items.filter((it) => it.key && hints[it.key] === 'live').map((it) => it.i);
  if (dataLive.length) {
    const last = Math.max(...dataLive);
    for (const it of items) if (it.i > last && it.state === 'live' && !(it.key && hints[it.key])) it.state = 'todo';
  }
  // höchstens ein "LÄUFT": der späteste laufende Punkt
  const lives = items.filter((it) => it.state === 'live');
  for (const it of lives.slice(0, -1)) it.state = 'done';
  // Commander-Haken haben Vorrang
  const done = new Set((marks && marks.done) || []);
  const live = marks && Number.isInteger(marks.live) && marks.live < items.length ? marks.live : null;
  for (const it of items) {
    it.manual = done.has(it.i) || it.i === live;
    if (live !== null) it.state = it.i < live ? 'done' : it.i === live ? 'live' : 'todo';
    if (done.has(it.i)) it.state = 'done';
  }
  if (live === null && done.size) {
    // abgehakt, aber die Uhr ist noch nicht so weit: nächster offener Punkt läuft nicht automatisch
    const lastDone = Math.max(...done);
    for (const it of items) if (it.i < lastDone && it.state !== 'done' && !done.has(it.i)) it.state = 'done';
  }
  const current = items.find((it) => it.state === 'live') || null;
  const next = items.find((it) => it.state === 'todo') || null;
  return { items, current, next, doneCount: items.filter((it) => it.state === 'done').length };
}

function hintsFor(it, hints) { return !!(it.key && hints[it.key]); }

const LABEL = { done: 'ERLEDIGT', live: 'LÄUFT', todo: '' };

export function scheduleList(status, { compact = false } = {}) {
  return h('ol', { class: `sched${compact ? ' sched--compact' : ''}` }, status.items.map((it) => h('li', {
    class: `sched__item is-${it.state}${status.next && status.next.i === it.i ? ' is-next' : ''}`,
  },
  h('span', { class: 'sched__mark', 'aria-hidden': 'true', text: it.state === 'done' ? '✓' : it.state === 'live' ? '▶' : '' }),
  h('span', { class: 'sched__time' }, it.from, h('small', { text: it.to ? `– ${it.to}` : '' })),
  h('span', { class: 'sched__title', text: it.title }),
  h('span', { class: 'sched__state', text: LABEL[it.state] || (status.next && status.next.i === it.i ? 'NÄCHSTES' : '') }))));
}
