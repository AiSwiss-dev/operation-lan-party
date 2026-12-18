// =====================================================================
//  TV-MAINSCREEN (tv.html) – Lagebild für TV/Beamer, nur Anzeige
//  * Tagesablauf mit ERLEDIGT / LÄUFT / NÄCHSTES + Countdown
//  * Quiz-Rangliste der aktuellen bzw. letzten Mission
//  * Bracket: Quali-Rangliste, Playoffs oder Champion
//  * Game Counter: Bilanz, Form, Squad-Leaderboard (CS-Stats)
//  Alles live (Realtime + Nachladen). Kein Login und unabhängig vom
//  Commander: es werden nur öffentliche Daten gelesen, kein Account und
//  keine Commander-Sitzung benutzt (auch der Hold-Screen gilt immer).
// =====================================================================

import { configStatus, rpc, watchTables } from './supabase-client.js';
import { h, mount, formatPoints } from './utils.js';
import { createSync } from './sync.js';
import { setNetBanner, setLinkLed, renderConfigError } from './ui.js';
import { TEXT, phaseInfo } from './questions.js';
import { scheduleStatus, scheduleList } from './schedule.js';
import { compute } from './bracket-logic.js';
import { aggregate } from './stats.js';
import { initGate } from './gate.js';

const app = document.getElementById('app');
const el = {};
let data = null;
let schedSig = '';
let mode = 'sched'; // sched | quiz | bracket | counter

const pad = (n) => String(n).padStart(2, '0');

function onEventDay(ms) {
  if (!ms) return false;
  const [d, m, y] = TEXT.eventDate.split('.').map(Number);
  const t = new Date(ms);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
}

// Live-Daten → Status der Programmpunkte
//   "läuft"    = gerade aktiv (frisch, egal an welchem Tag – auch zum Testen)
//   "erledigt" = nur am Eventtag, damit alte Testdaten den Ablauf nicht abhaken
const FRESH_MS = 12 * 3600000;
const fresh = (ms) => !!ms && Date.now() - ms < FRESH_MS;

function hints() {
  const out = {};
  if (!data) return out;
  const g = data.tv && data.tv.game;
  if (g) {
    const created = data.tv.game_created_ms;
    if (g.status === 'finished') { if (onEventDay(created)) out.quiz = 'done'; }
    else if (fresh(created) || fresh(g.started_at_ms)) out.quiz = 'live';
  }
  const t = data.tour;
  if (t && t.pairs && t.pairs.length) {
    const finished = compute(t, { qual: t.qual_scores, ko: t.ko_scores }).finished;
    if (finished) { if (onEventDay(t.updated_at_ms)) out.bracket = 'done'; }
    else if (fresh(t.updated_at_ms)) out.bracket = 'live';
  }
  // Game Counter: ein Match in den letzten 90 Minuten eingetragen → CS2 läuft
  // (ab 19:00 am Eventtag zählt es zum Block "Weitere CS2 Matches")
  const last = data.counter && data.counter.matches && data.counter.matches[0];
  if (out.bracket !== 'live' && last && Date.now() - last.at_ms < 90 * 60000) {
    const evening = onEventDay(Date.now()) && new Date().getHours() >= 19;
    out[evening ? 'cs2' : 'cs'] = 'live';
  }
  return out;
}

// ---------------------------------------------------------------------
// Aufbau
// ---------------------------------------------------------------------
function panel(cls, title, body, extra = null) {
  return h('section', { class: `tv-panel ${cls}` },
    h('header', { class: 'tv-panel__head' }, h('h2', { class: 'tv-panel__title', text: title }), extra),
    body);
}

function build() {
  el.now = h('div', { class: 'tv-now' });
  el.sched = h('div', { class: 'tv-sched' });
  el.quiz = h('div', { class: 'tv-body' });
  el.quizTag = h('span', { class: 'tv-tag' });
  el.bracket = h('div', { class: 'tv-body' });
  el.bracketTag = h('span', { class: 'tv-tag' });
  el.counter = h('div', { class: 'tv-body tv-counter' });
  app.dataset.mode = mode;
  el.counterTag = h('span', { class: 'tv-tag' });
  el.roster = h('div', { class: 'tv-body' });
  el.rosterTag = h('span', { class: 'tv-tag' });
  mount(app,
    panel('tv-panel--sched', `TAGESABLAUF // ${TEXT.eventDate}`, h('div', { class: 'tv-body' }, el.now, el.sched)),
    panel('tv-panel--quiz', '01 // QUIZ', el.quiz, el.quizTag),
    panel('tv-panel--bracket', '02 // 1v1 BRACKET', el.bracket, el.bracketTag),
    panel('tv-panel--counter', '03 // GAME COUNTER', el.counter, el.counterTag),
    panel('tv-panel--roster', 'OPERATORS // ON SITE', el.roster, el.rosterTag));
}

// ---------------------------------------------------------------------
// Tagesablauf + Uhr (jede Sekunde)
// ---------------------------------------------------------------------
function countdown(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const hh = Math.floor(s / 3600);
  return `${hh ? `${hh}:` : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}

function tick() {
  const now = new Date();
  document.getElementById('tv-clock').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  if (!el.sched) return;
  const hs = hints();
  const st = scheduleStatus(now.getTime(), hs, data && data.marks);
  const forced = data && data.marks && data.marks.tv_mode;
  setMode(forced && forced !== 'auto' ? forced : focusFor(st, hs));
  const sig = st.items.map((it) => it.state).join(',');
  if (sig !== schedSig) { schedSig = sig; mount(el.sched, scheduleList(st)); }
  const nextIn = st.next ? st.next.startMs - now.getTime() : 0;
  mount(el.now,
    h('div', { class: 'tv-now__row tv-now__row--live' },
      h('span', { class: 'tv-now__label', text: 'JETZT' }),
      h('span', { class: 'tv-now__title', text: st.current ? st.current.title : (st.doneCount === st.items.length ? 'MISSION ACCOMPLISHED' : st.doneCount ? 'PAUSE' : 'STANDBY') })),
    h('div', { class: 'tv-now__row' },
      h('span', { class: 'tv-now__label', text: 'NÄCHSTES' }),
      h('span', { class: 'tv-now__title', text: st.next ? st.next.title : '–' }),
      st.next ? h('span', { class: 'tv-now__in', text: nextIn > 0 ? `IN ${countdown(nextIn)}` : 'GLEICH' }) : null),
    h('div', { class: 'tv-progress', 'aria-hidden': 'true' },
      st.items.map((it) => h('span', { class: `is-${it.state}` }))),
    h('p', { class: 'tv-now__count', text: `${st.doneCount} / ${st.items.length} PROGRAMMPUNKTE ERLEDIGT` }));
}

// ---------------------------------------------------------------------
// Fokus: es wird nur gezeigt, was gerade läuft
//   Quiz läuft          → nur Quiz (Vollbild)
//   Bracket läuft       → Tagesablauf + Bracket
//   CS2-Matches laufen  → Tagesablauf + Game Counter
//   sonst (Intro, Aufbau, Abendmahl …) → nur Tagesablauf
// ---------------------------------------------------------------------
const FOCUS = { quiz: 'quiz', bracket: 'bracket', cs: 'counter', cs2: 'counter' };

function focusFor(st, hs) {
  if (hs.quiz === 'live') return 'quiz';
  return (st.current && FOCUS[st.current.key]) || 'sched';
}

function setMode(next) {
  if (next === mode) return;
  mode = next;
  app.dataset.mode = mode;
  if (data && el.sched) { renderQuiz(); renderBracket(); renderCounter(); renderRoster(); }
}

// ---------------------------------------------------------------------
// Quiz
// ---------------------------------------------------------------------
function quizStatus(g, n) {
  const q = `FRAGE ${g.current_question} / ${g.total_questions}`;
  switch (g.status) {
    case 'lobby': return `LOBBY – ${n} OPERATOR${n === 1 ? '' : 'EN'} BEREIT`;
    case 'question': return `${phaseInfo(g.phase).label} // ${q} LÄUFT`;
    case 'results': return `${phaseInfo(g.phase).label} // ERGEBNIS ${q}`;
    case 'phase_break': return 'PHASE I COMPLETE // ZWISCHENRANKING';
    case 'finished': return 'MISSION ACCOMPLISHED // ENDSTAND';
    default: return '';
  }
}

function renderQuiz() {
  const tv = data.tv || {};
  const g = tv.game;
  const players = tv.players || [];
  if (!g) {
    el.quizTag.textContent = '';
    mount(el.quiz, h('p', { class: 'tv-empty', text: 'NOCH KEINE MISSION GESTARTET' }));
    return;
  }
  el.quizTag.textContent = g.status === 'finished' ? 'ENDSTAND' : 'LIVE';
  el.quizTag.dataset.state = g.status === 'finished' ? 'done' : 'live';
  const finished = g.status === 'finished';
  const top = players.slice(0, mode === 'quiz' ? 16 : 10);
  let pos = 0;
  let prev = null;
  mount(el.quiz,
    h('p', { class: 'tv-sub', text: quizStatus(g, players.length) }),
    finished && top[0] ? h('div', { class: 'tv-hero' },
      h('span', { class: 'tv-hero__kicker', text: 'TOP OPERATOR' }),
      h('span', { class: 'tv-hero__name', text: top[0].callsign }),
      h('span', { class: 'tv-hero__meta', text: `${formatPoints(top[0].score)} PTS` })) : null,
    top.length
      ? h('ol', { class: `tv-rank${top.length > 8 && mode === 'quiz' ? ' tv-rank--cols' : ''}` }, top.map((p, i) => {
          if (!prev || prev.score !== p.score || prev.time_ms !== p.time_ms) pos = i + 1;
          prev = p;
          return h('li', { class: `tv-rank__row${pos <= 3 && p.score > 0 ? ` is-p${pos}` : ''}` },
            h('span', { class: 'tv-rank__pos', text: `#${pos}` }),
            h('span', { class: 'tv-rank__name', text: p.callsign }),
            h('span', { class: 'tv-rank__val', text: formatPoints(p.score) }));
        }))
      : h('p', { class: 'tv-empty', text: 'WARTE AUF OPERATOREN …' }),
    players.length > top.length ? h('p', { class: 'tv-more', text: `+ ${players.length - top.length} WEITERE` }) : null);
}

// ---------------------------------------------------------------------
// Bracket
// ---------------------------------------------------------------------
function duelRow(label, d) {
  const sc = (v) => (v === null || v === undefined ? '–' : String(v));
  return h('li', { class: `tv-duel${d.winner ? ' is-decided' : ''}` },
    h('span', { class: 'tv-duel__label', text: label }),
    h('span', { class: `tv-duel__name${d.side === 'a' ? ' is-win' : ''}`, text: d.a || 'TBD' }),
    h('span', { class: 'tv-duel__score', text: `${sc(d.sa)} : ${sc(d.sb)}` }),
    h('span', { class: `tv-duel__name tv-duel__name--b${d.side === 'b' ? ' is-win' : ''}`, text: d.b || 'TBD' }));
}

function renderBracket() {
  const t = data.tour;
  const players = (t && t.players) || [];
  if (!players.length) {
    el.bracketTag.textContent = '';
    mount(el.bracket, h('p', { class: 'tv-empty', text: 'NOCH KEINE OPERATOREN EINGETRAGEN' }));
    return;
  }
  if (!t.pairs || !t.pairs.length) {
    el.bracketTag.textContent = 'SETUP';
    el.bracketTag.dataset.state = 'todo';
    mount(el.bracket,
      h('p', { class: 'tv-sub', text: `${players.length} OPERATOREN REGISTRIERT // AUSLOSUNG FOLGT` }),
      h('ul', { class: 'tv-chips' }, players.map((n) => h('li', { text: n }))));
    return;
  }
  const c = compute(t, { qual: t.qual_scores, ko: t.ko_scores });
  if (c.finished) {
    el.bracketTag.textContent = 'ENTSCHIEDEN';
    el.bracketTag.dataset.state = 'done';
    mount(el.bracket,
      h('div', { class: 'tv-hero' },
        h('span', { class: 'tv-hero__kicker', text: 'CHAMPION // TOP OPERATOR' }),
        h('span', { class: 'tv-hero__name', text: c.final.winner }),
        h('span', { class: 'tv-hero__meta', text: `FINALE ${c.final.sa} : ${c.final.sb}` })),
      h('ol', { class: 'tv-rank' }, c.placements.slice(1, 6).filter(Boolean).map((n, i) => h('li', { class: `tv-rank__row${i < 2 ? ` is-p${i + 2}` : ''}` },
        h('span', { class: 'tv-rank__pos', text: `#${i + 2}` }),
        h('span', { class: 'tv-rank__name', text: n }),
        h('span', { class: 'tv-rank__val', text: '' })))));
    return;
  }
  el.bracketTag.textContent = 'LIVE';
  el.bracketTag.dataset.state = 'live';
  if (c.complete && mode !== 'bracket') {
    mount(el.bracket,
      h('p', { class: 'tv-sub', text: 'PLAYOFFS // TOP 4 AUS DER QUALI' }),
      h('ol', { class: 'tv-duels' },
        duelRow('HF 1', c.sf1), duelRow('HF 2', c.sf2), duelRow('PLATZ 3', c.third), duelRow('FINALE', c.final)));
    return;
  }
  mount(el.bracket,
    h('p', { class: 'tv-sub', text: c.complete ? 'QUALIFIKATION ABGESCHLOSSEN // TOP 4 IN DEN PLAYOFFS' : `QUALIFIKATION // ${c.scored} / ${c.matches.length} DUELLE GESPIELT // TOP 4 → HALBFINALE` }),
    h('table', { class: 'tv-table' },
      h('thead', {}, h('tr', {}, ['#', 'OPERATOR', 'SP', 'S-U-N', '+/-', 'PKT'].map((x, i) => h('th', { class: i > 1 ? 'num' : '', text: x })))),
      h('tbody', {}, c.table.map((r) => h('tr', { class: r.pos <= 4 ? 'is-in' : 'is-out' },
        h('td', { class: 'pos', text: `#${r.pos}` }),
        h('td', { class: 'name', text: r.name }),
        h('td', { class: 'num', text: String(r.played) }),
        h('td', { class: 'num', text: `${r.w}-${r.d}-${r.l}` }),
        h('td', { class: 'num', text: `${r.rf - r.ra > 0 ? '+' : ''}${r.rf - r.ra}` }),
        h('td', { class: 'num tv-strong', text: String(r.pts) }))))),
    mode === 'bracket' ? h('p', { class: 'tv-sub', text: 'PLAYOFFS' }) : null,
    mode === 'bracket' ? h('ol', { class: 'tv-duels' },
      duelRow('HF 1', c.sf1), duelRow('HF 2', c.sf2), duelRow('PLATZ 3', c.third), duelRow('FINALE', c.final)) : null);
}

// ---------------------------------------------------------------------
// Game Counter
// ---------------------------------------------------------------------
const RES = { W: ['S', 'SIEG'], L: ['N', 'NIEDERLAGE'], T: ['U', 'REMIS'] };

function streak(matches) {
  if (!matches.length) return '–';
  const first = matches[0].result;
  let n = 0;
  for (const m of matches) { if (m.result === first) n++; else break; }
  return `${n}× ${RES[first][1]}`;
}

function renderCounter() {
  const s = data.counter || {};
  const tot = s.totals || { wins: 0, losses: 0, ties: 0 };
  const matches = s.matches || [];
  const played = tot.wins + tot.losses + tot.ties;
  const roster = (s.team && s.team.roster) || [];
  el.counterTag.textContent = s.team ? s.team.name : '';
  el.counterTag.dataset.state = '';
  const rows = aggregate(roster, s.stats || [])
    .sort((x, y) => (y.matches > 0) - (x.matches > 0) || (y.kd - x.kd) || (y.adr - x.adr) || x.name.localeCompare(y.name, 'de'));
  const last = matches[0];
  mount(el.counter,
    h('div', { class: 'tv-score' },
      h('div', { class: 'tv-big tv-big--w' }, h('b', { text: String(tot.wins) }), h('span', { text: 'WINS' })),
      h('div', { class: 'tv-big tv-big--l' }, h('b', { text: String(tot.losses) }), h('span', { text: 'LOSSES' })),
      h('div', { class: 'tv-big tv-big--t' }, h('b', { text: String(tot.ties) }), h('span', { text: 'TIES' })),
      h('div', { class: 'tv-big' }, h('b', { text: played ? `${Math.round((tot.wins / played) * 100)}%` : '–' }), h('span', { text: 'WINRATE' })),
      h('div', { class: 'tv-meta' },
        h('p', {}, h('span', { text: 'SERIE ' }), h('b', { text: streak(matches) })),
        h('p', {}, h('span', { text: 'LETZTES MATCH ' }), h('b', { text: last ? `${last.map || 'MAP ?'}${last.score_us !== null && last.score_us !== undefined ? ` ${last.score_us}:${last.score_them}` : ''} – ${RES[last.result][1]}` : '–' })),
        h('ol', { class: 'tv-form', 'aria-label': 'Form der letzten 10 Matches' },
          matches.slice(0, 10).reverse().map((m) => h('li', { class: `is-${m.result}`, text: RES[m.result][0] }))))),
    rows.length
      ? h('table', { class: 'tv-table tv-table--squad' },
          h('thead', {}, h('tr', {}, ['#', 'SQUAD LEADERBOARD', 'M', 'K', 'A', 'D', 'K/D', 'ADR', 'HS %', 'MVP'].map((x, i) => h('th', { class: i > 1 ? 'num' : '', text: x })))),
          h('tbody', {}, rows.map((r, i) => h('tr', { class: i === 0 && r.matches ? 'is-top' : '' },
            h('td', { class: 'pos', text: r.matches ? `#${i + 1}` : '–' }),
            h('td', { class: 'name', text: r.name }),
            ...(r.matches
              ? [r.matches, r.kills, r.assists, r.deaths, r.kd.toFixed(2), Math.round(r.adr), `${Math.round(r.hs)}`, r.mvps]
                  .map((v, k) => h('td', { class: `num${k === 4 ? ' tv-strong' : ''}`, text: String(v) }))
              : [h('td', { class: 'num tv-muted', colspan: '8', text: 'NOCH KEINE STATS' })])))))
      : h('p', { class: 'tv-empty', text: 'TEAM NOCH NICHT EINGETRAGEN' }));
}

// ---------------------------------------------------------------------
// Aktive Operatoren (eingecheckt) – neben dem Tagesablauf
// ---------------------------------------------------------------------
function renderRoster() {
  const site = data.site;
  const ops = (site && site.operators) || [];
  const onSite = ops.filter((o) => o.checked_in);
  el.rosterTag.textContent = `${onSite.length} / ${ops.length}`;
  el.rosterTag.dataset.state = ops.length && onSite.length === ops.length ? 'done' : 'live';
  mount(el.roster, ops.length
    ? h('ul', { class: `tv-ops${ops.length > 10 ? ' tv-ops--cols' : ''}` }, ops.map((o) => h('li', { class: `tv-op${o.checked_in ? ' is-in' : ''}` },
        h('span', { class: 'tv-op__led', 'aria-hidden': 'true' }),
        h('span', { class: 'tv-op__name', text: o.username }),
        h('span', { class: 'tv-op__state', text: o.checked_in ? 'ON SITE' : 'EN ROUTE' }))))
    : h('p', { class: 'tv-empty', text: 'NOCH KEINE OPERATOREN REGISTRIERT' }));
}

// ---------------------------------------------------------------------
function render() {
  if (!data) return;
  renderQuiz();
  renderBracket();
  renderCounter();
  renderRoster();
  schedSig = '';
  tick();
}

async function fetchAll() {
  const [tv, counter, tour, marks, site] = await Promise.all([
    rpc('tv_state'), rpc('counter_state'), rpc('tournament_state'),
    rpc('schedule_marks').catch(() => null), rpc('site_status').catch(() => null)]);
  return { tv, counter, tour, marks, site };
}

function init() {
  document.getElementById('tv-date').textContent = `${TEXT.eventDate} // ${TEXT.eventTime}`;
  document.getElementById('tv-full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
  tick();
  setInterval(tick, 1000);
  if (!configStatus.ok) {
    renderConfigError(app, configStatus);
    return;
  }
  initGate({ forceHold: true });
  const sync = createSync({
    fetchState: fetchAll,
    onState: (s) => {
      if (!el.sched) build();
      data = s;
      render();
    },
    onError: (e) => {
      if (e && e.code === 'SETUP') {
        mount(app, h('section', { class: 'card card--alert', role: 'alert' },
          h('p', { class: 'eyebrow', text: 'SYSTEM // SETUP' }),
          h('h1', { class: 'title title--md', text: 'DATENBANK-UPDATE FEHLT' }),
          h('p', { class: 'lead', text: 'Die Funktion tv_state fehlt noch. Im Supabase SQL Editor den Abschnitt 12b aus schema.sql ausführen (oder schema.sql komplett).' })));
        el.sched = null;
      }
    },
    onConnection: (ok) => setNetBanner(!ok),
    onLink: setLinkLed,
    liveIntervalMs: 8000,
    fallbackIntervalMs: 4000,
  });
  watchTables(['games', 'players', 'counter_team', 'counter_matches', 'counter_stats', 'tournament', 'site_state'], {
    onChange: () => sync.realtimeEvent(),
    onLive: (live) => sync.setSubscribed(live),
  });
  sync.refresh();
}

init();
