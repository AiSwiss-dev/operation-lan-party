// =====================================================================
//  BRACKET-LOGIK (ohne DOM) – genutzt von bracket.html und tv.html
//  Quali-Rangliste: Sieg 3, Remis 1, dann Rundendifferenz, gewonnene Runden.
//  Playoffs: HF 1 = 1. vs 4., HF 2 = 2. vs 3., Finale, Spiel um Platz 3.
// =====================================================================

export const PTS = { W: 3, D: 1, L: 0 };

export const has = (v) => v !== null && v !== undefined;

export function duel(a, b, sa, sb) {
  let winner = null;
  let loser = null;
  let side = null;
  if (a && b && has(sa) && has(sb) && sa !== sb) {
    side = sa > sb ? 'a' : 'b';
    winner = side === 'a' ? a : b;
    loser = side === 'a' ? b : a;
  }
  return { a, b, sa, sb, winner, loser, side };
}

export function compute(st, scores) {
  const players = st.players || [];
  const pairs = st.pairs || [];
  const matches = [];
  for (let k = 0; k < pairs.length; k += 2) {
    const ia = pairs[k];
    const ib = pairs[k + 1];
    matches.push({ k: k / 2, ia, ib, a: players[ia], b: players[ib], sa: scores.qual[k], sb: scores.qual[k + 1] });
  }
  const rows = players.map((name, i) => ({ i, name, played: 0, w: 0, d: 0, l: 0, rf: 0, ra: 0, pts: 0 }));
  for (const m of matches) {
    if (!has(m.sa) || !has(m.sb)) continue;
    const A = rows[m.ia];
    const B = rows[m.ib];
    A.played++; B.played++;
    A.rf += m.sa; A.ra += m.sb; B.rf += m.sb; B.ra += m.sa;
    if (m.sa > m.sb) { A.w++; B.l++; } else if (m.sa < m.sb) { B.w++; A.l++; } else { A.d++; B.d++; }
  }
  for (const r of rows) r.pts = r.w * PTS.W + r.d * PTS.D;
  const table = [...rows].sort((x, y) => (y.pts - x.pts) || ((y.rf - y.ra) - (x.rf - x.ra)) || (y.rf - x.rf) || x.name.localeCompare(y.name, 'de'));
  table.forEach((r, i) => { r.pos = i + 1; });
  const scored = matches.filter((m) => has(m.sa) && has(m.sb)).length;
  const complete = matches.length > 0 && scored === matches.length;
  const seed = (n) => (complete && table[n - 1] ? table[n - 1].name : '');
  const k = scores.ko;
  const sf1 = duel(seed(1), seed(4), k[0], k[1]);
  const sf2 = duel(seed(2), seed(3), k[2], k[3]);
  const third = duel(sf1.loser, sf2.loser, k[4], k[5]);
  const final = duel(sf1.winner, sf2.winner, k[6], k[7]);
  const placements = [final.winner, final.loser, third.winner, third.loser, ...table.slice(4).map((r) => (complete ? r.name : null))];
  const finished = !!(final.winner && third.winner);

  // Gesamtbilanz aller Duelle (Quali + Playoffs) für die Abschluss-Rangliste
  const total = Object.fromEntries(players.map((n) => [n, { w: 0, d: 0, l: 0, rf: 0, ra: 0 }]));
  const count = (a, b, sa, sb) => {
    if (!a || !b || !has(sa) || !has(sb) || !total[a] || !total[b]) return;
    total[a].rf += sa; total[a].ra += sb; total[b].rf += sb; total[b].ra += sa;
    if (sa > sb) { total[a].w++; total[b].l++; } else if (sa < sb) { total[b].w++; total[a].l++; } else { total[a].d++; total[b].d++; }
  };
  for (const m of matches) count(m.a, m.b, m.sa, m.sb);
  for (const d of [sf1, sf2, third, final]) count(d.a, d.b, d.sa, d.sb);
  return { players, matches, table, scored, complete, sf1, sf2, third, final, placements, finished, total };
}
