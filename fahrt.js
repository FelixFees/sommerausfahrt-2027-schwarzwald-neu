// Roadbook fürs Handy: Standort auf der Strecke finden, nächstes Zeichen zeigen und ansagen. Braucht unterwegs kein Internet.
'use strict';
(() => {
  const $ = id => document.getElementById(id), D = DATEN, esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const rad = d => d * Math.PI / 180, zahl = (n, s) => n.toLocaleString('de-DE', {minimumFractionDigits: s, maximumFractionDigits: s});
  const dist = (a, b) => { const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2; return 12742000 * Math.asin(Math.min(1, Math.sqrt(h))); };
  const peilung = (a, b) => { const d = rad(b[1] - a[1]); return (Math.atan2(Math.sin(d) * Math.cos(rad(b[0])), Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(d)) * 180 / Math.PI + 360) % 360; };
  const weite = m => m >= 995 ? zahl(m / 1000, 1) + ' km' : Math.max(0, m < 100 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50) + ' m';
  const weiteWort = m => m >= 995 ? zahl(m / 1000, m < 9950 ? 1 : 0).replace(',0', '') + (m < 1050 ? ' Kilometer' : ' Kilometern') : Math.max(50, Math.round(m / 50) * 50) + ' Metern';

  // ---- Strecke eines Tages als eine Punktfolge mit Strecken-Metern
  let F = null;                                  // laufende Fahrt
  function strecke(tag) {
    const P = [], M = [], E = [];
    tag.etappen.forEach((et, k) => {
      const s = [0]; for (let i = 1; i < et.linie.length; i++) s.push(s[i - 1] + dist(et.linie[i - 1], et.linie[i]));
      const f = s.at(-1) ? et.m / s.at(-1) : 1; et.linie.forEach((p, i) => { P.push(p); M.push(et.m0 + s[i] * f); E.push(k); });
    });
    return {P, M, E, ende: M.at(-1)};
  }
  function ortBei(S, m) { let i = 1; while (i < S.M.length - 1 && S.M[i] < m) i++; const t = Math.max(0, Math.min(1, (m - S.M[i - 1]) / ((S.M[i] - S.M[i - 1]) || 1))), a = S.P[i - 1], b = S.P[i]; return {ll: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], kurs: peilung(a, b)}; }
  // Nächste Stelle auf der Strecke. Weite Sprünge und Gegenrichtung kosten, damit Hin- und Rückweg nicht verwechselt werden.
  function suche(S, ll, s, kurs, sperre) {   // sperre: noch nicht erreichtes Ziel; dahinter geht es oft auf derselben Straße zurück
    let best = null; const kx = 111320 * Math.cos(rad(ll[0])), ky = 111320;
    for (let i = 1; i < S.P.length; i++) {
      if (S.E[i] !== S.E[i - 1]) continue;
      const a = S.P[i - 1], b = S.P[i], ax = (a[1] - ll[1]) * kx, ay = (a[0] - ll[0]) * ky, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * ky, q = dx * dx + dy * dy;
      const t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0, d = Math.hypot(ax + t * dx, ay + t * dy); if (best && d > best.wert) continue;
      const m = S.M[i - 1] + (S.M[i] - S.M[i - 1]) * t, sprung = s == null ? 0 : m - s;
      let wert = d + (s == null ? m * .0005 : sprung >= 0 ? sprung * .02 : -sprung * .06);
      if (sperre != null && m > sperre + 1) wert += 150;
      if (kurs != null && q > 4) { const w = Math.abs(((Math.atan2(dx, dy) * 180 / Math.PI - kurs) % 360 + 540) % 360 - 180); if (w > 110) wert += 80; }
      if (!best || wert < best.wert) best = {wert, d, m};
    }
    return best;
  }

  // ---- Ansage
  let ton = true, stimme = null;
  const stimmeSuchen = () => { const l = window.speechSynthesis?.getVoices().filter(v => v.lang.replace('_', '-').toLowerCase().startsWith('de')) || []; stimme = l.find(v => v.localService) || l[0] || null; };
  if (window.speechSynthesis) { stimmeSuchen(); speechSynthesis.onvoiceschanged = stimmeSuchen; }
  const ART = {B: 'Bundesstraße', L: 'Landesstraße', K: 'Kreisstraße'};
  const sprechbar = t => t.replace(/\b([BLK]) (\d+)/g, (_, a, n) => `${ART[a]} ${n.length === 4 ? n.slice(0, 2) + ' ' + n.slice(2) : n}`).replace(/ ?\(([^)]*)\)/g, ', $1').replace(/ [–-] /g, ', ');
  const PROTOKOLL = window.ANSAGEN = [];         // letzte Ansagen, auch zum Prüfen
  function sprich(text, sofort) {
    text = sprechbar(text); PROTOKOLL.push(text); if (PROTOKOLL.length > 200) PROTOKOLL.shift();
    if (!ton || !window.speechSynthesis) return;
    if (sofort) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE'; if (stimme) u.voice = stimme; speechSynthesis.speak(u);
  }

  // ---- Anzeige
  let karte, ich, folgen = true, wache = null;
  const klein = t => t ? t[0].toLowerCase() + t.slice(1) : t, satz = p => p.art === 'ziel' ? p.text.replace(/^Ziel: /, 'Ziel, ') : p.text;
  function maleKarte(tag, S) {
    if (!karte) {
      karte = L.map('karte', {zoomControl: false}); karte.attributionControl.setPrefix('');
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© OpenStreetMap-Mitwirkende'}).addTo(karte);
      karte.on('dragstart', () => { folgen = false; $('hier').hidden = false; });
    }
    if (F.ebene) F.ebene.remove(); F.ebene = L.layerGroup().addTo(karte); ich = null;
    for (const et of tag.etappen) { L.polyline(et.linie, {color: '#fff', weight: 10}).addTo(F.ebene); L.polyline(et.linie, {color: '#c4231c', weight: 6}).addTo(F.ebene); }
    for (const p of [...F.punkte].reverse()) { const o = ortBei(S, p.m).ll, g = p.art === 'start' || p.art === 'ziel'; L.marker(o, {interactive: false, zIndexOffset: g ? 50 : 0, icon: L.divIcon({className: 'pin' + (g ? ' gross' : p.art === 'foto' ? ' foto' : ''), html: p.nr, iconSize: [22, 22]})}).addTo(F.ebene); }
    karte.invalidateSize(); karte.fitBounds(L.latLngBounds(S.P), {padding: [20, 20]});
  }
  function maleIch(ll, kurs) {
    const html = `<svg width="38" height="38" viewBox="-19 -19 38 38"><circle r="17" fill="#fff"/><circle r="14" fill="#1f4fa3"/><path d="${kurs == null ? '' : 'M0 -10L7 7L0 3L-7 7Z'}" fill="#fff" transform="rotate(${kurs || 0})"/></svg>`;
    if (!ich) ich = L.marker(ll, {interactive: false, zIndexOffset: 1000, icon: L.divIcon({className: 'ich', html, iconSize: [38, 38]})}).addTo(F.ebene);
    else { ich.setLatLng(ll); ich.getElement().innerHTML = html; }
    if (folgen) karte.setView(ll, F.gezoomt ? karte.getZoom() : 16, {animate: false}); F.gezoomt = true;
  }
  const naechster = () => F.punkte.find(p => p.art !== 'start' && !p.weg && !p.erreicht);
  function male() {
    const n = F.blatt != null ? F.punkte[F.blatt] : naechster(), i = F.punkte.indexOf(n), d = F.punkte.slice(i + 1).find(p => p.art !== 'start');
    if (!n) { $('bild').innerHTML = ''; $('rest').textContent = 'Geschafft'; $('was').textContent = 'Ihr habt das Ende der Strecke erreicht.'; $('zusatz').textContent = $('dann').textContent = ''; }
    else {
      const rest = F.s == null ? null : n.m - F.s;
      $('bild').innerHTML = n.zeichen; $('rest').textContent = rest == null ? 'km ' + n.km : rest < 25 ? 'Jetzt' : weite(rest);
      $('was').textContent = n.text; $('zusatz').textContent = [n.hinweis, n.notiz, n.art === 'ziel' && n.zeit].filter(Boolean).join(' · ');
      $('dann').innerHTML = d && i >= 0 ? d.zeichen + `<span>Danach nach ${weite(d.m - n.m)}: ${esc(d.text)}</span>` : '';
    }
    const ab = F.s == null ? null : F.s; $('stand').innerHTML = `<b>${ab == null ? '–' : 'km ' + zahl(Math.max(0, ab) / 1000, 1)}</b>von ${zahl(F.S.ende / 1000, 1)} km`;
  }
  function warnung(text, ziel, ruhig) { $('warn').hidden = !text; if (!text) return; $('warn').className = ruhig ? 'ruhig' : ''; $('warn').querySelector('span').textContent = text; const a = $('warn').querySelector('a'); a.hidden = !ziel; if (ziel) a.href = `https://www.google.com/maps/dir/?api=1&destination=${ziel[0].toFixed(5)},${ziel[1].toFixed(5)}&travelmode=driving`; }

  // ---- Neuer Standort
  function standort(ll, genau, kurs, v) {
    if (!F) return;
    const vor = F.letzte; if (vor && (kurs == null || Number.isNaN(kurs)) && dist(vor, ll) > 12) kurs = peilung(vor, ll);
    if (!vor || dist(vor, ll) > 12) F.letzte = ll;
    const jetzt = Date.now(); if (v == null || Number.isNaN(v)) { const dt = (jetzt - (F.zeit || jetzt)) / 1000; v = F.roh && dt > .5 ? dist(F.roh, ll) / dt : 0; } F.roh = ll; F.zeit = jetzt;   // manche Handys liefern kein Tempo
    const r = suche(F.S, ll, F.s, v > 3 ? kurs : null, F.s == null ? null : F.punkte.find(p => p.art === 'ziel' && !p.weg && !p.erreicht)?.m), grenze = Math.max(60, Math.min(150, 2 * genau));
    maleIch(ll, v > 1.5 ? kurs : null);
    if (F.steht) {                                // am Halt: Ruhe, bis das Auto wegfährt oder jemand „Weiter“ tippt
      const weg = dist(ll, ortBei(F.S, F.steht.m).ll); if (weg < 15 || (weg < 150 && v < 2)) return male();
      F.steht = null; $('halt').hidden = true;
    }
    if (r.d > grenze) {
      F.neben = (F.neben || 0) + 1; if (F.neben < 3 && F.s != null) return;
      if (F.s == null) warnung(`Noch ${weite(r.d)} bis zur Strecke.`, r.d > 300 ? F.S.P[0] : null, true);
      else { const wieder = ortBei(F.S, Math.min(F.S.ende, r.m + 50)).ll; warnung(`Neben der Strecke: ${weite(r.d)} entfernt.`, wieder); if (!F.gemeldet) { F.gemeldet = true; sprich('Ihr seid neben der Strecke. Bitte zurück zur Route.', true); } }
      return male();
    }
    if (F.gemeldet) sprich('Ihr seid wieder auf der Strecke.', true);
    F.neben = 0; F.gemeldet = false; warnung('');
    const erst = F.s == null; if (erst || r.m > F.s || r.m < F.s - 40) F.s = r.m;
    const z = F.punkte.find(p => p.art === 'ziel' && !p.weg && !p.erreicht); if (z && v < 2 && z.m - F.s < 300 && dist(ll, ortBei(F.S, z.m).ll) < 40) F.s = z.m;      // auf dem Parkplatz angekommen
    F.blatt = null; try { localStorage.setItem(F.merk, JSON.stringify([F.s, Date.now()])); } catch { /* privat */ }
    ansagen(erst, v); male();
  }
  function ansagen(erst, v) {
    let vorbei = null;
    for (const p of F.punkte) {
      const war = p.weg, gesagt = p.nah; p.weg = p.m < F.s - 5;
      if (p.weg && !war) vorbei = p; if (!p.weg && p.nah && p.m - F.s > 300) p.fern = p.nah = p.erreicht = false;      // wirklich zurückgefahren, nicht nur GPS-Zittern
      if (p.art === 'ziel' && !p.erreicht && !p.weg && p.m - F.s < 30) { p.erreicht = p.nah = true; F.steht = p; if (!erst) { sprich(gesagt ? 'Ziel erreicht.' : `${satz(p)}. Ziel erreicht.`, !gesagt); halt(p); } return; }
    }
    const n = naechster(); if (!n) return;
    const rest = n.m - F.s, i = F.punkte.indexOf(n), d = F.punkte.slice(i + 1).find(p => p.art !== 'start');
    const nahe = Math.max(70, v * 6), fern = Math.max(400, v * 24), kurz = d && n.art !== 'ziel' && d.m - n.m < 150 ? `, danach gleich ${d.art === 'ziel' ? satz(d) : klein(satz(d))}` : '';
    if (rest <= nahe && !n.nah) { n.nah = n.fern = true; sprich((n.art === 'foto' || n.eigen || n.art === 'ziel' ? '' : 'Jetzt ') + (n.art === 'ziel' || n.art === 'foto' || n.eigen ? satz(n) : klein(satz(n))) + kurz + (n.hinweis ? '. ' + n.hinweis : ''), true); if (kurz) d.fern = true; navigator.vibrate?.(200); }
    else if (rest <= fern && !n.fern) { n.fern = true; if (rest > nahe + 80) sprich(`In ${weiteWort(rest)}: ${satz(n)}${kurz}`); }
    else if (rest > 1500 && !n.lang && (erst || vorbei)) { n.lang = true; sprich(`${weiteWort(rest).replace('Kilometern', 'Kilometer')} auf der Strecke bleiben.`); }
  }

  // ---- Halt und Liste
  const ablauf = p => (p.ablauf || []).map(a => a.art === 'prog' ? `<div class="prog"><b>${esc(a.titel)}</b>${a.zeilen.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : `<div class="weg"><b>${esc(a.titel)}</b> <small>${esc(a.info)}</small>${a.zeilen.map(x => `<p><span>${esc(x[0])}</span><span>${esc(x[1])}</span></p>`).join('')}</div>`).join('');
  function halt(p) { const n = F && naechster(); $('halt').querySelector('h1').textContent = p.text; $('halt').lastElementChild.innerHTML = `<p>${esc(p.zeit)}</p>${ablauf(p)}${n ? `<h2>So geht es weiter</h2><div class="z"><span>${weite(n.m - p.m)}</span>${n.zeichen}<span>${esc(n.text)}</span></div>` : ''}`; $('halt').hidden = false; $('halt').scrollTop = 0; }
  $('halt').querySelector('button').onclick = () => { $('halt').hidden = true; if (F) { F.steht = null; if (F.s != null) { ansagen(false, 0); male(); } } };
  function zeigListe(tag, punkte, jetzt) {
    $('liste').querySelector('h1').textContent = tag.titel;
    $('liste').lastElementChild.innerHTML = punkte.map((p, i) => p.art === 'glied' ? `<div class="gl">${esc(p.text)}</div>` : `${p.art === 'start' ? `<h2>${esc(tag.etappen[p.et].von)} – ${esc(tag.etappen[p.et].nach)}</h2>` : ''}<button class="z${p === jetzt ? ' da' : ''}" data-i="${i}"><span><b>${p.nr}</b><small>km ${p.km}</small></span>${p.zeichen}<span>${esc(p.text)}${[p.hinweis, p.notiz, p.zeit].filter(Boolean).map(x => `<small>${esc(x)}</small>`).join('')}</span></button>${ablauf(p)}`).join('');
    $('liste').hidden = false; $('liste').scrollTop = 0; $('liste').querySelector('.da')?.scrollIntoView({block: 'center'});
  }
  $('liste').querySelector('button').onclick = () => { $('liste').hidden = true; };
  $('liste').lastElementChild.onclick = ev => {   // Antippen zeigt den Punkt; ohne Standort lässt sich so blättern
    const b = ev.target.closest('.z'); if (!b || !F) return;
    const p = F.alle[+b.dataset.i]; F.blatt = F.punkte.indexOf(p); folgen = false; $('hier').hidden = false; $('liste').hidden = true; male(); karte.setView(ortBei(F.S, p.m).ll, 16);
  };

  // ---- Start, Ende, Bildschirm wach halten
  async function wach() { try { if (F && !document.hidden) wache = await navigator.wakeLock?.request('screen'); } catch { /* Akku schwach oder nicht möglich */ } }
  document.addEventListener('visibilitychange', wach);
  function los(tag, probe) {
    const alle = tag.punkte.map(p => ({...p}));
    F = {tag, alle, punkte: alle.filter(p => p.art !== 'glied'), S: strecke(tag), s: null, merk: 'roadbook ' + location.pathname + ' ' + D.fassung + ' ' + D.tage.indexOf(tag)};
    if (!probe) try { const [s, zeit] = JSON.parse(localStorage.getItem(F.merk)) || []; if (Date.now() - zeit < 3 * 36e5 && s < F.S.ende - 200) F.s = s; } catch { /* neu */ }   // nach einer Pause weiter
    $('start').hidden = true; $('fahrt').hidden = false; folgen = true; $('hier').hidden = true; maleKarte(tag, F.S); male(); wach();
    if (probe) {
      F.probe = true; sprich('Probefahrt.', true); let m = 0; const f = F, dt = .25, tempo = +new URLSearchParams(location.search).get('tempo') || 4;
      f.uhr = setInterval(() => { if (!$('halt').hidden || !$('liste').hidden || f.pause) return; m += 16 * dt * tempo; const o = ortBei(f.S, Math.min(m, f.S.ende)); warnung('Probefahrt: vierfaches Tempo, ohne echten Standort.', null, true); standort(o.ll, 5, o.kurs, 16); warnung('Probefahrt: vierfaches Tempo, ohne echten Standort.', null, true); if (m > f.S.ende) clearInterval(f.uhr); }, dt * 1000);
      return;
    }
    sprich('Los geht’s. Gute Fahrt.', true);
    if (!navigator.geolocation || !isSecureContext) return warnung('Der Standort geht nur über die Internetadresse (https). Blättern in der Liste funktioniert.');
    warnung('Suche Standort …', null, true);
    F.gps = navigator.geolocation.watchPosition(p => standort([p.coords.latitude, p.coords.longitude], p.coords.accuracy, p.coords.heading, p.coords.speed),
      f => warnung(f.code === 1 ? 'Standort ist nicht erlaubt. Bitte in den Einstellungen des Browsers freigeben. Blättern in der Liste geht trotzdem.' : 'Kein GPS-Empfang. Die Ansage läuft weiter, sobald der Standort da ist.', null, f.code !== 1),
      {enableHighAccuracy: true, maximumAge: 1000, timeout: 20000});
  }
  $('ende').onclick = () => { if (!F.probe && !confirm('Fahrt beenden?')) return; clearInterval(F.uhr); if (F.gps != null) navigator.geolocation.clearWatch(F.gps); window.speechSynthesis?.cancel(); wache?.release?.(); F.ebene.remove(); F = null; ich = null; warnung(''); $('fahrt').hidden = $('halt').hidden = true; $('start').hidden = false; };
  $('ton').onclick = () => { ton = !ton; $('ton').textContent = ton ? 'Ton an' : 'Ton aus'; $('ton').setAttribute('aria-pressed', ton); if (!ton) window.speechSynthesis?.cancel(); else sprich('Ansage an.'); };
  $('hier').onclick = () => { folgen = true; F.blatt = null; $('hier').hidden = true; if (ich) karte.setView(ich.getLatLng(), 16); male(); };
  $('zur-liste').onclick = () => zeigListe(F.tag, F.alle, naechster());

  document.title = $('titel').textContent = D.titel;
  $('tage').innerHTML = D.tage.map((t, i) => `<div class="tag"><b>${esc(t.datum || t.titel)}</b><p>${esc([t.datum && t.titel !== D.titel && t.titel, zahl(t.km / 1000, 1) + ' km', t.ab && 'Abfahrt ' + t.ab + ' Uhr'].filter(Boolean).join(' · '))}</p><div><button class="haupt" data-t="los" data-i="${i}">Los geht’s</button><button data-t="lesen" data-i="${i}">Roadbook lesen</button><button data-t="probe" data-i="${i}">Probefahrt</button></div></div>`).join('');
  $('tage').onclick = ev => { const {t, i} = ev.target.dataset; if (!t) return; if (t === 'lesen') zeigListe(D.tage[i], D.tage[i].punkte); else los(D.tage[i], t === 'probe'); };
  if (D.notfall) $('ruf').innerHTML = `<a class="knopf" href="tel:${esc(D.notfall.replace(/[^\d+]/g, ''))}">Notfall: ${esc(D.notfall)}</a>`;

  // ---- Offline-Speicher
  const netz = (t, gut) => { $('netz').textContent = t; $('netz').className = gut ? 'gut' : ''; };
  if (!('serviceWorker' in navigator) || !isSecureContext) netz('Hier nur als Vorschau. Standort und Offline-Betrieb gehen, sobald die Seite im Internet liegt.');
  else {
    const alt = navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (alt && !F) location.reload(); });      // neue Fassung vom Veranstalter
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => netz('Bereit für unterwegs, auch ohne Internet. Nur der Kartenhintergrund braucht Netz.', true))
      .catch(() => netz(navigator.serviceWorker.controller ? 'Kein Internet, aber gespeichert: Es kann losgehen.' : 'Konnte nicht gespeichert werden. Bitte mit Internet neu laden, nicht im privaten Modus.', !!navigator.serviceWorker.controller));
  }
})();
