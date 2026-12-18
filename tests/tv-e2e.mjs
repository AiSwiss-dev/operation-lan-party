// Browser-Test: TV-Mainscreen (tv.html) + Tagesablauf auf dem Hold-Screen
import { startBackend, reporter, noHScroll, PASSWORD, OUT } from './backend.mjs';
import { anon } from './pg-harness.mjs';

const B = await startBackend({ port: 8774, realtime: process.env.RT !== '0' });
const R = reporter();
const check = R.ok;
const must = async (fn, args) => {
  const r = await anon(B.db, fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data;
};
const DAY = (hhmm) => new Date(`2026-12-19T${hhmm}:00`);

async function tvPage(name, hhmm, viewport = { width: 1920, height: 1080 }) {
  const page = await B.newPage(name, viewport);
  await page.clock.install({ time: DAY(hhmm) });
  await page.goto(B.SITE + 'tv.html');
  return page;
}
const visible = (page) => page.$$eval('.tv > .tv-panel', (els) => els.filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.className.match(/tv-panel--(\w+)/)[1]).join(','));
const fits = (page) => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1);
const states = (page) => page.$$eval('.tv-sched .sched__item', (els) => els.map((e) => e.className.match(/is-(done|live|todo)/)[1]));

try {
  const host = (await must('host_login', { p_password: PASSWORD })).token;
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
  for (const n of names) await must('ops_create_account', { p_token: host, p_username: n, p_password: 'pass1234' });

  // ===== leerer Zustand, 14:10 =====
  console.log('TV EMPTY');
  let tv = await tvPage('tv-empty', '14:10');
  await tv.waitForSelector('.tv-sched .sched__item');
  check((await tv.$$('.tv-sched .sched__item')).length === 7, 'schedule shows 7 items');
  check((await states(tv)).every((s) => s === 'todo'), 'before 14:30 nothing is done/live');
  check((await tv.innerText('.tv-now')).includes('INTRO & BRIEFING'), 'next item is intro');
  check(await visible(tv) === 'sched,roster', 'nothing running: schedule + active players', await visible(tv));
  await tv.screenshot({ path: `${OUT}/tv-empty-1920.png` });

  // ===== Daten anlegen =====
  await must('counter_set_team', { p_token: host, p_name: 'LAN PARTY SQUAD', p_roster: names });
  const results = [['W', 'Mirage', 13, 9], ['L', 'Inferno', 10, 13], ['W', 'Ancient', 13, 11], ['W', 'Nuke', 13, 4]];
  for (const [r, m, a, b] of results) await must('counter_add_match', { p_token: host, p_result: r, p_map: m, p_score_us: a, p_score_them: b });
  await B.db.exec(`
    insert into public.counter_stats (match_id, account_id, kills, deaths, assists, hs_pct, adr, mvps)
    select m.id, a.id, 10 + (abs(hashtext(a.username || m.id)) % 20), 8 + (abs(hashtext(m.id || a.username)) % 12), 3, 45, 70 + (abs(hashtext(a.username)) % 50), 1
      from public.counter_matches m cross join public.accounts a where a.username <> 'Echo' and not a.is_commander;`);
  await must('tournament_set_players', { p_token: host, p_players: names });
  const drawn = await must('tournament_draw', { p_token: host });
  const qual = drawn.pairs.map((_, i) => (i < 6 ? [7, 3, 5, 7, 7, 6][i] : null));
  await must('tournament_save_scores', { p_token: host, p_qual: qual, p_ko: Array(8).fill(null) });
  const g = (await B.db.query(`insert into public.games (code, status, current_question, phase, duration_s, base_points, bonus_per_second, lead_in_ms, grace_ms, max_players, created_at)
    values ('482913', 'finished', 20, 2, 20, 100, 5, 3000, 750, 64, '2026-12-19T15:35:00') returning id`)).rows[0].id;
  await B.db.query(`insert into public.players (game_id, callsign, callsign_normalized, score, correct_time_ms) values
    ($1,'Alpha','alpha',2810,40000),($1,'Bravo','bravo',3120,38000),($1,'Charlie','charlie',1990,50000),($1,'Delta','delta',2450,45000),($1,'Echo','echo',1500,60000)`, [g]);

  // ===== 15:42: Quiz läuft → nur Quiz =====
  console.log('TV QUIZ');
  await B.db.query(`update public.games set status = 'question', current_question = 7, phase = 1 where id = $1`, [g]);
  const tq = await tvPage('tv-quiz', '15:42');
  await tq.waitForSelector('.tv-rank__row');
  check(await visible(tq) === 'quiz', 'quiz running: only the quiz is shown', await visible(tq));
  check((await tq.innerText('.tv-panel--quiz')).includes('FRAGE 7 / 20'), 'quiz shows question progress');
  check(await fits(tq), 'quiz focus fits 1920x1080');
  await tq.screenshot({ path: `${OUT}/tv-quiz-1920.png` });
  await B.db.query(`update public.games set status = 'finished', current_question = 20, phase = 2, state_version = state_version + 1 where id = $1`, [g]);
  await tq.waitForFunction(() => document.getElementById('app').dataset.mode === 'sched', null, { timeout: 15000 });
  check(true, 'quiz finished → back to schedule');
  await B.db.exec(`update public.tournament set updated_at = '2026-12-19T16:20:00'`);

  // ===== 16:25: Quiz fertig, Turnier läuft =====
  console.log('TV LIVE');
  tv = await tvPage('tv-live', '16:25');
  await tv.waitForSelector('.tv-table');
  const st = await states(tv);
  check(st.join(',') === 'done,done,done,live,todo,todo,todo', 'schedule states at 16:25', st);
  check(await visible(tv) === 'sched,bracket', 'bracket running: schedule + bracket', await visible(tv));
  check((await tv.innerText('.tv-panel--bracket')).includes('QUALIFIKATION') && (await tv.innerText('.tv-panel--bracket')).includes('PLAYOFFS'), 'bracket focus shows qualification + playoffs');
  check(await fits(tv), 'bracket focus fits 1920x1080 without scrolling');
  await tv.screenshot({ path: `${OUT}/tv-live-1920.png` });

  // Turnier zu Ende spielen → live auf dem TV
  const c = await must('tournament_state');
  await must('tournament_save_scores', { p_token: host, p_qual: c.pairs.map((_, i) => [7, 3, 5, 7, 7, 6, 4, 7, 7, 2][i]), p_ko: [7, 5, 6, 7, 7, 3, 8, 6] });
  await B.db.exec(`update public.tournament set updated_at = '2026-12-19T16:55:00'`);
  await tv.waitForFunction(() => document.querySelector('.tv-panel--bracket .tv-hero'), null, { timeout: 15000 });
  check(true, 'bracket champion appears live');
  const st2 = await states(tv);
  check(st2[3] === 'done', 'tournament item done once champion is known (before 17:00)', st2);
  check(await visible(tv) === 'sched,roster', 'tournament done early → schedule + players', await visible(tv));
  await tv.screenshot({ path: `${OUT}/tv-done-1920.png` });

  // ===== Commander hakt den Tagesablauf in MISSION OPS ab =====
  console.log('OPS SCHEDULE');
  const ops = await B.newPage('ops', { width: 1600, height: 900 });
  await ops.clock.install({ time: DAY('16:57') });
  await ops.goto(B.SITE + 'commander.html');
  await ops.click('main button:text("COMMANDER LOGIN")');
  await ops.fill('#cmd-password', PASSWORD);
  await ops.click('dialog button[type=submit]');
  await ops.waitForSelector('.ops-sched__item');
  check((await ops.$$('.ops-sched__item')).length === 7, 'ops lists 7 schedule items');
  await ops.click('.ops-sched__item:nth-child(5) button:text("▶ JETZT")');
  await ops.waitForSelector('.ops-sched__item:nth-child(5) button:text("▶ LÄUFT")');
  await tv.waitForFunction(() => document.querySelector('.tv-sched .sched__item:nth-child(5)').classList.contains('is-live'), null, { timeout: 15000 });
  check((await tv.innerText('.tv-now__row--live')).includes('ERSTE CS2 MATCHES'), 'TV shows commander-set JETZT live');
  await tv.waitForFunction(() => document.getElementById('app').dataset.mode === 'counter', null, { timeout: 5000 });
  check(await visible(tv) === 'sched,counter', 'CS2 matches: schedule + game counter', await visible(tv));
  check((await tv.innerText('.tv-panel--counter')).includes('75%'), 'counter winrate 75%');
  check(await fits(tv), 'counter focus fits 1920x1080');
  await tv.screenshot({ path: `${OUT}/tv-counter-1920.png` });
  await ops.click('.ops-sched__item:nth-child(6) .ops-check');
  await tv.waitForFunction(() => document.querySelector('.tv-sched .sched__item:nth-child(6)').classList.contains('is-done'), null, { timeout: 15000 });
  check(true, 'ticked item shows as done on TV');
  await ops.screenshot({ path: `${OUT}/ops-schedule-1600.png`, fullPage: true });
  await tv.screenshot({ path: `${OUT}/tv-manual-1920.png` });
  await ops.click('button:text("ALLES AUF AUTOMATIK (UHR)")');
  await tv.waitForFunction(() => !document.querySelector('.tv-sched .sched__item:nth-child(6)').classList.contains('is-done'), null, { timeout: 15000 });
  check(true, 'reset to automatic');
  // TV-Steuerung: Commander legt fest, was der TV zeigt
  await ops.click('.ops-tv__btn:has-text("QUIZ")');
  await tv.waitForFunction(() => document.getElementById('app').dataset.mode === 'quiz', null, { timeout: 15000 });
  check(await visible(tv) === 'quiz', 'TV control: QUIZ forces quiz view', await visible(tv));
  await ops.screenshot({ path: `${OUT}/ops-tv-1600.png` });
  await ops.click('.ops-tv__btn:has-text("AUTOMATISCH")');
  await tv.waitForFunction(() => document.getElementById('app').dataset.mode !== 'quiz', null, { timeout: 15000 });
  check(true, 'TV control: back to automatic');

  await tv.setViewportSize({ width: 1280, height: 720 });
  await tv.screenshot({ path: `${OUT}/tv-1280.png` });
  const mob = await tvPage('tv-mobile', '17:30', { width: 390, height: 844 });
  await mob.waitForSelector('.tv-sched .sched__item');
  check(await noHScroll(mob), 'tv no horizontal scroll on phone');
  await mob.screenshot({ path: `${OUT}/tv-390.png`, fullPage: true });

  // ===== Quiz läuft an einem anderen Tag (Test am Vortag) → trotzdem nur Quiz =====
  await B.db.query(`update public.games set status = 'aborted'`);
  await B.db.exec(`update public.counter_matches set created_at = '2026-12-18T10:00:00+01:00'`);
  const g2 = (await B.db.query(`insert into public.games (code, status, current_question, phase, duration_s, base_points, bonus_per_second, lead_in_ms, grace_ms, max_players, created_at)
    values ('440280', 'question', 1, 1, 20, 100, 5, 3000, 750, 64, '2026-12-18T20:45:00') returning id`)).rows[0].id;
  const pre = await B.newPage('tv-preday', { width: 1920, height: 1080 });
  await pre.clock.install({ time: new Date('2026-12-18T20:49:00') });
  await pre.goto(B.SITE + 'tv.html');
  await pre.waitForFunction(() => document.getElementById('app').dataset.mode === 'quiz', null, { timeout: 15000 });
  check(true, 'quiz running the day before the event → TV shows only the quiz');
  await B.db.query(`update public.games set status = 'aborted', state_version = state_version + 1 where id = $1`, [g2]);
  await pre.waitForFunction(() => document.getElementById('app').dataset.mode === 'sched', null, { timeout: 15000 });
  check(true, 'quiz aborted → back to schedule');
  await must('counter_add_match', { p_token: host, p_result: 'W', p_map: 'Dust II', p_score_us: 13, p_score_them: 6 });
  await B.db.exec(`update public.counter_matches set created_at = '2026-12-18T20:58:00+01:00' where id = (select max(id) from public.counter_matches)`);
  await pre.waitForFunction(() => document.getElementById('app').dataset.mode === 'counter', null, { timeout: 15000 });
  check(true, 'match recorded → TV shows schedule + game counter');

  // ===== ?tv ohne Login → TV-Mainscreen =====
  const short = await B.newPage('tv-short', { width: 1920, height: 1080 });
  await short.goto(B.SITE + '?tv');
  await short.waitForURL(/tv\.html$/, { timeout: 10000 });
  await short.waitForSelector('.tv-sched .sched__item');
  check(true, '?tv opens the TV without login');
  check(!(await short.$('.topbar__back')), 'TV has no menu link (no login needed)');

  // ===== Hold-Screen mit Tagesablauf =====
  console.log('HOLD');
  await B.db.exec(`update public.site_state set hold_enabled = true, released = false; update public.accounts set checked_in = false`);
  const hold = await tvPage('hold', '14:35');
  await hold.waitForSelector('#hold:not([hidden]) .sched__item');
  const hs = await hold.$$eval('#hold .sched__item', (els) => els.map((e) => e.className.match(/is-(done|live|todo)/)[1]));
  check(hs.length === 7 && hs[0] === 'live', 'hold screen shows schedule with intro live at 14:35', hs);
  check((await hold.innerText('#hold')).includes('19.12.2026'), 'hold screen shows new date');
  await hold.screenshot({ path: `${OUT}/hold-schedule-1920.png` });
  check(!(await hold.$('#hold .hold__cmd')), 'TV hold screen has no commander button');
  // alle einchecken → TV wechselt live zu Tagesablauf + aktiven Spielern
  await must('ops_checkin_all', { p_token: host, p_checked: true });
  await hold.waitForSelector('#hold', { state: 'hidden', timeout: 20000 });
  await hold.waitForFunction(() => document.querySelectorAll('.tv-op.is-in').length === 5, null, { timeout: 20000 });
  check(await visible(hold) === 'sched,roster', 'after unlock: schedule + active players', await visible(hold));
  check(await fits(hold), 'schedule + players fit 1920x1080');
  await hold.screenshot({ path: `${OUT}/tv-after-hold-1920.png` });
  await hold.setViewportSize({ width: 390, height: 844 });
  await hold.screenshot({ path: `${OUT}/tv-after-hold-390.png`, fullPage: true });

  check(B.consoleErrors.length === 0, 'no console errors', B.consoleErrors);
} catch (e) {
  R.fail++;
  console.log('EXCEPTION', e);
} finally {
  console.log('unexpected rpc errors:', B.stats.unexpectedErrors.length ? B.stats.unexpectedErrors : 'none');
  if (B.stats.unexpectedErrors.length) R.fail++;
  console.log(`\nTV E2E: ${R.pass} passed, ${R.fail} failed`);
  await B.close();
  process.exit(R.fail ? 1 : 0);
}
