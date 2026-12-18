// =====================================================================
//  STARTSEITE (index.html) – Auswahl Quiz / Game Counter / Bracket
//  Alte Quiz-Links (…/?game=483921) werden automatisch zum Quiz
//  weitergeleitet, damit bereits gedruckte QR-Codes weiter funktionieren.
// =====================================================================

import { startHeartbeat, getAccount } from './account.js';
import { initGate, commanderSession } from './gate.js';
import { configStatus } from './supabase-client.js';
import { h } from './utils.js';

const params = new URLSearchParams(window.location.search);
if (params.has('tv')) {
  // TV-Mainscreen: kein Login, unabhängig vom Commander (…/operation-lan-party/?tv)
  window.location.replace('./tv.html');
} else if (params.has('game')) {
  window.location.replace(`./quiz.html${window.location.search}`);
} else if (configStatus.ok && !getAccount() && !(await commanderSession())) {
  // Start der Seite = OPERATOR LOGIN
  window.location.replace('./login.html');
} else {
  startHeartbeat();
  initGate();
  // Der Commander ist MISSION CONTROL: Quiz-Kachel führt direkt dorthin.
  // Commander-Bereiche stehen nicht im HTML, Spieler sehen sie nie.
  const acc = getAccount();
  const quiz = document.querySelector('.hub-tile__main[href="./quiz.html"]');
  if (acc && acc.commander) {
    if (quiz) {
      quiz.setAttribute('href', './host.html');
      quiz.querySelector('.hub-tile__text').textContent = 'Du hast das Quiz erstellt: Mission starten, Fragen steuern, Ranking zeigen.';
      quiz.querySelector('.hub-tile__cta').textContent = 'MISSION CONTROL ÖFFNEN ▸';
    }
    const row = document.querySelector('.hub-row');
    if (row) {
      row.append(h('a', { class: 'hub-link hub-link--cmd', href: './commander.html' },
        h('span', { class: 'hub-link__kicker', text: 'COMMANDER' }),
        h('span', { class: 'hub-link__title', text: 'MISSION OPS' }),
        h('span', { class: 'hub-link__text', text: 'Anwesenheit & Check-in, Accounts, Hold-Screen, Tagesablauf abhaken.' })),
      h('a', { class: 'hub-link hub-link--cmd', href: './commander.html#tv' },
        h('span', { class: 'hub-link__kicker', text: 'COMMANDER // TV' }),
        h('span', { class: 'hub-link__title', text: 'TV-STEUERUNG' }),
        h('span', { class: 'hub-link__text', text: 'Festlegen, was der Mainscreen zeigt: automatisch, Tagesablauf, Quiz, Bracket oder Game Counter.' })));
    }
  }
}
