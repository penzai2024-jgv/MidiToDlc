/* "Estudiar tema": una ruta de 8 misiones para aprender y memorizar una canción, con puntos, insignias y repasos */
window.Study = (() => {
  const FALLBACK_BAR_S = 2;      // sin compases en el MIDI, se cuentan pedazos de 2 s
  const RIFF_BARS = 4;
  const CLEAN_SCORE = 95, CLEAN_RUN = 5;
  const RUNGS = [60, 70, 80, 90, 100], RUNG_SCORE = 90;
  const CHAIN_SCORE = 85, CHAIN_SPEED = 100;
  const TRANSITION_CLEAN = 0.9;
  const BLIND_TAB_SCORE = 80, BLIND_SONG_SCORE = 75;
  const REVIEW_DAYS = [0, 1, 3, 7], REVIEW_SCORE = 80, REVIEW_GRACE_DAYS = 1;
  const XP_PER_LEVEL = 250, STEP_XP = 100;
  const TOAST_MS = 2600;

  const STEPS = [
    { id: "listen", name: "Escucha activa", goal: "Oye la canción atento solo al bajo y tararéalo. Luego adivina qué línea suena.", badge: "Oído atento" },
    { id: "map", name: "Mapear la estructura", goal: "Arma el mapa de la canción con bloques y ponle un nombre a cada parte.", badge: "Cartógrafo" },
    { id: "riffs", name: "Secciones cortas", goal: `Riffs de 2 a 4 compases: ${CLEAN_RUN} pasadas limpias seguidas para desbloquear el siguiente.`, badge: "Riff a riff" },
    { id: "tempo", name: "Bajar la velocidad", goal: "Escalera de tempo con metrónomo: 60, 70, 80, 90 y 100 %. Cada escalón se gana con precisión.", badge: "Paciencia de acero" },
    { id: "chain", name: "Encadenar secciones", goal: "1+2, luego 1 a 3… Las transiciones limpias dan puntos extra.", badge: "Eslabón perfecto" },
    { id: "harmony", name: "Entender la armonía", goal: "Tonalidad y función de cada nota: raíz, tercera, quinta, octava.", badge: "Oído armónico" },
    { id: "blind", name: "Quitar la ayuda", goal: "Toca sin la pista de notas y luego sin la grabación, solo con el pulso.", badge: "A ciegas" },
    { id: "review", name: "Repaso espaciado", goal: "Repasa hoy, en 1 día, en 3 y en 7. Al último, la canción queda dominada.", badge: "Dominada" },
  ];
  const EXTRA_BADGES = [
    { id: "streak3", name: "Constancia", test: (s) => (s.review.streak || 0) >= 3 },
    { id: "perfectOrder", name: "Memoria de elefante", test: (s) => s.order === "perfect" },
    { id: "xp1000", name: "Mil puntos", test: (s) => s.xp >= 1000 },
  ];

  const $ = (id) => document.getElementById(id);
  const api = () => window.Preview.learn;

  let state = fresh();
  let song = null;               // lo que se calcula de la canción abierta: notas, compases, bloques
  let selected = null;           // la misión que se ve a la derecha
  let isOpen = false;
  let frameId = 0;
  let watch = null;              // { until, onEnd }: un pedazo que suena y se detiene solo
  let listenHook = null;         // lo que la escucha activa necesita en cada cuadro
  let sourceBefore = null;
  let toastTimer = null;

  function fresh() {
    return {
      tab: null, xp: 0, badges: [], done: {},
      listen: { count: 0, quiz: 0 }, map: [], order: null,
      riffs: {}, tempo: {}, chain: 0, harmony: { best: 0 },
      blind: { noTab: false, noSong: false }, review: { start: null, done: [], streak: 0 }, mastered: null,
    };
  }

  function normalize(saved) {
    const base = fresh();
    if (!saved || typeof saved !== "object") return base;
    return {
      ...base, ...saved,
      listen: { ...base.listen, ...saved.listen },
      harmony: { ...base.harmony, ...saved.harmony },
      blind: { ...base.blind, ...saved.blind },
      review: { ...base.review, ...saved.review },
      done: { ...saved.done },
      badges: Array.isArray(saved.badges) ? saved.badges : [],
      map: Array.isArray(saved.map) ? saved.map : [],
    };
  }

  const save = () => window.Library.touch();

  /* ---------- Fechas (días locales) ---------- */
  const today = () => new Date().toLocaleDateString("sv");
  function addDays(day, n) {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(y, m - 1, d + n).toLocaleDateString("sv");
  }
  const dayText = (day) => {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" });
  };

  /* ---------- La canción: notas del instrumento y compases ---------- */
  function readSong() {
    const tabs = api().tabs();
    const tab = tabs.find(t => t.key === state.tab) || tabs.find(t => t.key === "bass") || tabs[0];
    if (!tab) return null;
    const off = api().offsetS();
    const notes = tab.notes.map(([ms, dur, string, fret, pitch]) => ({ t: ms / 1000 + off, dur: dur / 1000, string, fret, pitch }))
      .sort((a, b) => a.t - b.t);
    const end = notes.length ? Math.max(...notes.map(n => n.t + n.dur)) : api().duration();
    let bars = api().beats().filter(b => b[1]).map(b => b[0] / 1000 + off);
    if (bars.length < 2) bars = Array.from({ length: Math.ceil(end / FALLBACK_BAR_S) + 1 }, (_, i) => i * FALLBACK_BAR_S);
    while (bars[bars.length - 1] <= end) bars.push(2 * bars[bars.length - 1] - bars[bars.length - 2]);
    const barOf = (t) => {
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (bars[mid] <= t + 0.02) lo = mid; else hi = mid - 1; }
      return lo;
    };
    notes.forEach(n => { n.bar = barOf(n.t); });
    const counts = new Array(bars.length).fill(0);
    notes.forEach(n => { counts[n.bar]++; });
    const firstBar = notes.length ? notes[0].bar : 0;
    const lastBar = notes.length ? notes[notes.length - 1].bar : bars.length - 2;
    return { tab, notes, bars, counts, firstBar, lastBar, end, barStart: (i) => bars[i], barEnd: (i) => bars[i + 1] ?? end };
  }

  /* ---------- Bloques del mapa y lo que sale de ellos ---------- */
  const sortedMap = () => [...state.map].sort((a, b) => a.from - b.from);
  const blockKey = (b) => b.name.trim().toLowerCase();
  const rangeKey = (a, b) => `${a}-${b}`;

  /* Las partes que se repiten (mismo nombre) se aprenden una vez */
  function uniqueBlocks() {
    const seen = new Set();
    return sortedMap().filter(b => !seen.has(blockKey(b)) && seen.add(blockKey(b)));
  }

  const notesIn = (a, b) => song.counts.slice(a, b).reduce((s, n) => s + n, 0);

  /* Cada bloque en pedazos parejos de 2 a 4 compases, sin los que no tienen notas */
  function riffList() {
    return uniqueBlocks().flatMap(block => {
      const bars = block.to - block.from;
      const parts = Math.max(1, Math.ceil(bars / RIFF_BARS));
      const list = [];
      for (let i = 0; i < parts; i++) {
        const a = block.from + Math.round(i * bars / parts), b = block.from + Math.round((i + 1) * bars / parts);
        if (b > a && notesIn(a, b)) list.push({ block, a, b });
      }
      return list.map((u, i) => ({ ...u, part: i + 1, parts: list.length }));
    });
  }

  function mapComplete() {
    if (state.map.length < 2 || state.map.some(b => !b.name.trim())) return false;
    for (let bar = song.firstBar; bar <= song.lastBar; bar++) {
      if (song.counts[bar] && !state.map.some(b => bar >= b.from && bar < b.to)) return false;
    }
    return true;
  }

  /* ---------- Progreso de cada paso (0 a 1) ---------- */
  function progressOf(id) {
    switch (id) {
      case "listen": return (Math.min(state.listen.count, 3) / 3 + Math.min(state.listen.quiz, 4) / 4) / 2;
      case "map": return state.map.length ? (mapComplete() ? (state.order ? 1 : 0.8) : 0.4) : 0;
      case "riffs": { const r = riffList(); return r.length ? r.filter(u => state.riffs[rangeKey(u.a, u.b)]?.done).length / r.length : 0; }
      case "tempo": { const u = uniqueBlocks(); return u.length ? u.reduce((s, b) => s + Math.min(state.tempo[rangeKey(b.from, b.to)] || 0, RUNGS.length), 0) / (u.length * RUNGS.length) : 0; }
      case "chain": { const links = state.map.length - 1; return links > 0 ? Math.min(state.chain, links) / links : 0; }
      case "harmony": return Math.min(state.harmony.best, 6) / 6;
      case "blind": return (state.blind.noTab ? 0.5 : 0) + (state.blind.noSong ? 0.5 : 0);
      case "review": return state.review.done.filter(Boolean).length / REVIEW_DAYS.length;
      default: return 0;
    }
  }

  const isDone = (i) => !!state.done[STEPS[i].id];
  const isUnlocked = (i) => i === 0 || isDone(i - 1);

  /* Marca como cumplido lo que ya llegó al 100 %, en orden */
  function checkSteps() {
    if (!song) return;
    const before = state.badges.length + Object.keys(state.done).length;
    STEPS.forEach((step, i) => {
      if (isDone(i) || !isUnlocked(i) || progressOf(step.id) < 1) return;
      state.done[step.id] = today();
      addXp(STEP_XP);
      earn(step.id, step.badge);
      if (step.id === "blind" && !state.review.start) state.review.start = today();
      if (step.id === "review") state.mastered = today();
      toast(`¡Paso ${i + 1} cumplido! Insignia «${step.badge}» · +${STEP_XP} XP`);
    });
    EXTRA_BADGES.forEach(b => { if (b.test(state)) earn(b.id, b.name); });
    if (state.badges.length + Object.keys(state.done).length !== before) save();
  }

  function earn(id, name) {
    if (state.badges.includes(id)) return;
    state.badges.push(id);
    toast(`Insignia nueva: «${name}»`);
  }

  function addXp(n) {
    state.xp += n;
  }

  /* ---------- Misiones que se tocan: abren Aprende la canción con el tramo y las reglas ---------- */
  function playMission(m) {
    hide();
    const ok = window.Learn.startMission({
      tabKey: song.tab.key,
      title: m.title,
      from: song.barStart(m.a),
      to: song.barEnd(m.b - 1),
      speed: m.speed, noHighway: !!m.noHighway, noSong: !!m.noSong, pulse: !!m.pulse,
      onPass: (r) => {
        if (r.waited) return { text: "Con «Espérame» la pasada no cuenta: quítalo en los controles", kind: "off" };
        const verdict = m.onPass(r);
        checkSteps();
        save();
        return verdict;
      },
      onExit: () => show(),
    });
    if (!ok) show();
  }

  const PASS_HINT = "Con el micrófono encendido: cada vuelta del tramo se califica sola.";

  function riffMission(u, index) {
    const key = rangeKey(u.a, u.b);
    playMission({
      a: u.a, b: u.b, speed: Math.max(60, Math.round(api().rate() * 100)),
      title: `Misión 3 · Riff ${index + 1}: «${u.block.name}» ${u.parts > 1 ? `(parte ${u.part} de ${u.parts}) ` : ""}· compases ${u.a + 1}–${u.b}. ${CLEAN_RUN} pasadas limpias (${CLEAN_SCORE}% o más) seguidas. ${PASS_HINT}`,
      onPass: (r) => {
        const unit = state.riffs[key] = state.riffs[key] || { streak: 0, done: false, best: 0 };
        unit.best = Math.max(unit.best, r.score);
        if (r.score < CLEAN_SCORE) {
          unit.streak = 0;
          return { text: `${r.score}%: la racha vuelve a 0`, kind: "bad" };
        }
        unit.streak++;
        addXp(10);
        if (unit.streak < CLEAN_RUN || unit.done) {
          return { text: `Limpia · racha ${Math.min(unit.streak, CLEAN_RUN)}/${CLEAN_RUN} · +10 XP`, kind: "good" };
        }
        unit.done = true;
        addXp(50);
        return { done: true, title: "¡Riff dominado!", stars: "★★★", text: `${CLEAN_RUN} pasadas limpias seguidas. +50 XP. El siguiente riff ya está abierto.` };
      },
    });
  }

  function tempoMission(block) {
    const key = rangeKey(block.from, block.to);
    const won = state.tempo[key] || 0;
    const speed = RUNGS[Math.min(won, RUNGS.length - 1)];
    playMission({
      a: block.from, b: block.to, speed, pulse: true,
      title: `Misión 4 · «${block.name}» con metrónomo. Escalón actual: ${speed}%. Gánalo con ${RUNG_SCORE}% o más y la velocidad sube sola.`,
      onPass: (r) => {
        const now = state.tempo[key] || 0;
        if (now >= RUNGS.length) return { text: `${r.score}% · esta parte ya está al 100%`, kind: "good" };
        const need = RUNGS[now];
        if (r.speed < need) return { text: `Sube la velocidad a ${need}% para ganar este escalón`, kind: "off" };
        if (r.score < RUNG_SCORE) return { text: `${r.score}%: necesitas ${RUNG_SCORE}% a ${need}%`, kind: "bad" };
        state.tempo[key] = now + 1;
        addXp(20);
        if (now + 1 >= RUNGS.length) return { done: true, title: "¡Escalera completa!", stars: "★★★", text: `«${block.name}» ya sale al 100% de velocidad. +20 XP` };
        return { text: `¡Escalón ${need}% ganado! +20 XP · sube a ${RUNGS[now + 1]}%`, kind: "mile", speed: RUNGS[now + 1] };
      },
    });
  }

  /* Las notas alrededor de cada unión entre bloques: el último compás de uno y el primero del siguiente */
  function transitions(r, joins) {
    return joins.map(bar => {
      const from = song.barStart(Math.max(bar - 1, 0)), to = song.barEnd(bar);
      const judged = r.notes.filter(n => n.judged && n.t >= from && n.t < to);
      return judged.length ? judged.filter(n => n.ok).length / judged.length : 1;
    });
  }

  function chainMission(link) {
    const map = sortedMap();
    const last = map[link];
    const joins = map.slice(1, link + 1).map(b => b.from);
    playMission({
      a: map[0].from, b: last.to, speed: CHAIN_SPEED,
      title: `Misión 5 · Cadena ${link}: de «${map[0].name}» hasta «${last.name}». ${CHAIN_SCORE}% o más al 100%. Cada transición limpia da +15 XP.`,
      onPass: (r) => {
        const clean = transitions(r, joins).filter(acc => acc >= TRANSITION_CLEAN).length;
        if (r.speed < CHAIN_SPEED) return { text: `Encadena al ${CHAIN_SPEED}% de velocidad`, kind: "off" };
        if (r.score < CHAIN_SCORE) return { text: `${r.score}% · transiciones limpias ${clean}/${joins.length}`, kind: "bad" };
        const first = state.chain < link;
        if (first) {
          state.chain = link;
          addXp(30 + clean * 15);
        }
        return {
          done: true, title: "¡Cadena completa!", stars: clean === joins.length ? "★★★" : clean ? "★★☆" : "★☆☆",
          text: `${r.score}% · transiciones limpias ${clean} de ${joins.length}` + (first ? ` · +${30 + clean * 15} XP` : ""),
        };
      },
    });
  }

  function blindMission(kind) {
    const noSong = kind === "noSong";
    const need = noSong ? BLIND_SONG_SCORE : BLIND_TAB_SCORE;
    playMission({
      a: song.firstBar, b: song.lastBar + 1, speed: 100, noHighway: true, noSong, pulse: noSong,
      title: noSong
        ? `Misión 7 · Solo con el pulso: sin notas en pantalla y sin la grabación. ${need}% o más.`
        : `Misión 7 · Sin tablatura: la canción suena pero no ves las notas. ${need}% o más.`,
      onPass: (r) => {
        if (r.score < need) return { text: `${r.score}%: necesitas ${need}%`, kind: "bad" };
        const first = !state.blind[kind];
        state.blind[kind] = true;
        if (first) addXp(80);
        return { done: true, title: noSong ? "¡De memoria y sin red!" : "¡Sin tablatura!", stars: "★★★", text: `${r.score}%` + (first ? " · +80 XP" : "") };
      },
    });
  }

  /* ---------- Repasos espaciados ---------- */
  function reviewPlan(s = state) {
    const start = s.review.start;
    if (!start) return [];
    const doneCount = s.review.done.filter(Boolean).length;
    return REVIEW_DAYS.map((days, i) => {
      const due = addDays(start, days);
      const done = s.review.done[i];
      const late = addDays(due, REVIEW_GRACE_DAYS) < today();
      const status = done ? "done" : i > doneCount || due > today() ? "later" : late ? "late" : "due";
      return { i, days, due, done, status };
    });
  }

  function reviewMission() {
    const next = reviewPlan().find(r => !r.done);
    if (!next || next.status === "later") return;
    playMission({
      a: song.firstBar, b: song.lastBar + 1, speed: 100, noHighway: true,
      title: `Misión 8 · Repaso ${next.i + 1} de ${REVIEW_DAYS.length}: la canción entera sin ver las notas. ${REVIEW_SCORE}% o más.`,
      onPass: (r) => {
        if (state.review.done[next.i]) return { text: `${r.score}% · este repaso ya está hecho`, kind: "good" };
        if (r.score < REVIEW_SCORE) return { text: `${r.score}%: necesitas ${REVIEW_SCORE}%`, kind: "bad" };
        const onTime = today() <= addDays(next.due, REVIEW_GRACE_DAYS);
        state.review.done[next.i] = { day: today(), score: r.score, onTime };
        state.review.streak = onTime ? (state.review.streak || 0) + 1 : 0;
        addXp(onTime ? 60 : 30);
        const following = REVIEW_DAYS[next.i + 1];
        return {
          done: true, title: following == null ? "¡Canción dominada!" : "¡Repaso hecho!", stars: "★★★",
          text: `${r.score}% · ${onTime ? "a tiempo, racha " + state.review.streak : "fuera de fecha: la racha vuelve a 0"} · +${onTime ? 60 : 30} XP`,
          note: following == null ? "Completaste los cuatro repasos." : `Próximo repaso: ${dayText(addDays(state.review.start, following))}.`,
        };
      },
    });
  }

  /* Lo que la biblioteca muestra de cada canción, desde lo guardado */
  function reviewBadge(saved) {
    if (!saved?.review?.start) return null;
    if (saved.mastered) return { text: "Dominada", cls: "mastered" };
    const next = reviewPlan(normalize(saved)).find(r => !r.done);
    if (!next || next.status === "later") return null;
    return { text: next.status === "late" ? "Repaso atrasado" : "Repaso hoy", cls: "due" };
  }

  /* ---------- Capa ---------- */
  function toast(text) {
    const box = $("stToast");
    if (!box) return;
    box.textContent = text;
    box.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove("show"), TOAST_MS);
  }

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function button(text, onClick, cls = "btn mini") {
    const b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function bar(share) {
    const b = el("div", "st-bar");
    b.style.setProperty("--p", String(Math.max(0, Math.min(1, share))));
    return b;
  }

  function renderHead() {
    $("stSong").textContent = `${$("title").value || "Canción"} · ${song.tab.name}`;
    $("stXp").textContent = state.xp.toLocaleString("es");
    $("stLevel").textContent = String(1 + Math.floor(state.xp / XP_PER_LEVEL));
    $("stStreak").textContent = String(state.review.streak || 0);
    $("stArr").replaceChildren(...api().tabs().map(t => new Option(t.name, t.key, false, t.key === song.tab.key)));
    const all = [...STEPS.map(s => ({ id: s.id, name: s.badge })), ...EXTRA_BADGES];
    $("stBadges").replaceChildren(...all.map(b => {
      const chip = el("span", "st-badge" + (state.badges.includes(b.id) ? " on" : ""), b.name);
      chip.title = state.badges.includes(b.id) ? "Ganada" : "Por ganar";
      return chip;
    }));
  }

  function renderPath() {
    $("stPath").replaceChildren(...STEPS.map((step, i) => {
      const li = el("li", "st-step");
      const done = isDone(i), unlocked = isUnlocked(i);
      li.dataset.state = done ? "done" : unlocked ? "open" : "locked";
      li.classList.toggle("current", selected === i);
      const card = el("button", "st-card");
      card.type = "button";
      card.disabled = !unlocked;
      card.append(el("span", "st-num", done ? "✓" : String(i + 1)), el("b", null, step.name),
        el("small", null, done ? (state.skipped?.[step.id] ? "Prueba" : "Cumplido") : unlocked ? `${Math.round(progressOf(step.id) * 100)}%` : "Bloqueado"), bar(done ? 1 : progressOf(step.id)));
      card.addEventListener("click", () => { selected = i; if (TOUCH.matches) setView("mission"); render(); });
      li.append(card);
      return li;
    }));
    $("stContinue").textContent = `${isDone(selected) ? "Repasar" : "Continuar"} misión ${selected + 1}`;
  }

  /* En el celular la ruta y la misión son pantallas aparte; en el PC se ven las dos juntas */
  const TOUCH = matchMedia("(pointer: coarse)");
  function setView(view) {
    $("study").dataset.view = view;
    $("study").scrollTop = 0;
    $("stStage").scrollTop = 0;
  }

  const kit = () => ({ state, song, el, button, bar, save, addXp, toast, checkSteps: () => { checkSteps(); save(); }, render, playRange, stopRange, setListenHook, sortedMap, uniqueBlocks, mapComplete });

  function renderStage() {
    const stage = $("stStage");
    const step = STEPS[selected];
    const head = el("div", "st-stage-head");
    head.append(el("h3", null, `${selected + 1}. ${step.name}`), el("p", "hint", step.goal));
    if (!isDone(selected)) {
      const skip = button("⏭ Pasar nivel (prueba)", () => skipStep(selected), "btn mini st-skip");
      skip.title = "Solo para probar: marca este paso como cumplido sin XP ni insignia y abre el siguiente";
      head.append(skip);
    }
    const body = el("div", "st-stage-body");
    stage.replaceChildren(head, body);
    setListenHook(null);
    if (!song.notes.length) { body.append(el("p", "hint", "Este instrumento no tiene notas.")); return; }
    const renderers = { riffs: renderRiffs, tempo: renderTempo, chain: renderChain, blind: renderBlind, review: renderReview };
    if (renderers[step.id]) renderers[step.id](body);
    else window.StudyTools[step.id](body, kit());
  }

  /* Botón de pruebas: da el paso por cumplido sin XP ni insignia, y deja lo que el siguiente necesita */
  function skipStep(i) {
    const id = STEPS[i].id;
    if (id === "map" && !mapComplete()) {
      state.map = [];
      for (let a = song.firstBar, n = 1; a <= song.lastBar; a += 8, n++) {
        state.map.push({ kind: "Verso", name: `Parte ${n}`, from: a, to: Math.min(a + 8, song.lastBar + 1) });
      }
    }
    if (id === "blind" && !state.review.start) state.review.start = today();
    if (id === "review") state.mastered = today();
    state.done[id] = today();
    state.skipped = { ...state.skipped, [id]: true };
    selected = Math.min(i + 1, STEPS.length - 1);
    save();
    toast(`Paso ${i + 1} pasado en modo prueba`);
    render();
  }

  function unitRow(title, detail, share, action, rowState) {
    const row = el("div", "st-unit");
    row.dataset.state = rowState;
    const text = el("div", "st-unit-text");
    text.append(el("b", null, title), el("small", null, detail), bar(share));
    row.append(text);
    if (action) row.append(action);
    return row;
  }

  function renderRiffs(body) {
    const riffs = riffList();
    if (!riffs.length) { body.append(el("p", "hint", "Primero arma el mapa en el paso 2.")); return; }
    let open = true;
    riffs.forEach((u, i) => {
      const unit = state.riffs[rangeKey(u.a, u.b)] || { streak: 0, done: false, best: 0 };
      const can = open;
      if (!unit.done) open = false;
      const label = `Riff ${i + 1} · «${u.block.name}»${u.parts > 1 ? ` ${u.part}/${u.parts}` : ""}`;
      const detail = unit.done ? `Dominado · compases ${u.a + 1}–${u.b}` : can ? `Compases ${u.a + 1}–${u.b} · racha ${unit.streak}/${CLEAN_RUN} · mejor ${unit.best}%` : "Bloqueado: domina el anterior";
      body.append(unitRow(label, detail, unit.done ? 1 : unit.streak / CLEAN_RUN,
        can ? button(unit.done ? "Repasar" : "Tocar", () => riffMission(u, i)) : null, unit.done ? "done" : can ? "open" : "locked"));
    });
  }

  function renderTempo(body) {
    uniqueBlocks().forEach(block => {
      const won = Math.min(state.tempo[rangeKey(block.from, block.to)] || 0, RUNGS.length);
      const ladder = el("div", "st-ladder");
      RUNGS.forEach((r, i) => ladder.append(el("span", i < won ? "on" : i === won ? "next" : "", `${r}%`)));
      const row = unitRow(`«${block.name}»`, won >= RUNGS.length ? "Al 100%" : `Siguiente escalón: ${RUNGS[won]}%`, won / RUNGS.length,
        button(won >= RUNGS.length ? "Repasar" : `Tocar a ${RUNGS[won]}%`, () => tempoMission(block)), won >= RUNGS.length ? "done" : "open");
      row.querySelector(".st-unit-text").append(ladder);
      body.append(row);
    });
  }

  function renderChain(body) {
    const map = sortedMap();
    for (let link = 1; link < map.length; link++) {
      const done = state.chain >= link, can = state.chain >= link - 1;
      const names = map.slice(0, link + 1).map(b => b.name).join(" → ");
      body.append(unitRow(`Cadena ${link}`, names, done ? 1 : 0,
        can ? button(done ? "Repasar" : "Tocar", () => chainMission(link)) : null, done ? "done" : can ? "open" : "locked"));
    }
  }

  function renderBlind(body) {
    body.append(
      unitRow("Sin tablatura", `La canción suena, las notas no se ven · ${BLIND_TAB_SCORE}% o más`, state.blind.noTab ? 1 : 0,
        button(state.blind.noTab ? "Repasar" : "Tocar", () => blindMission("noTab")), state.blind.noTab ? "done" : "open"),
      unitRow("Solo con el pulso", `Sin notas ni grabación, solo el metrónomo · ${BLIND_SONG_SCORE}% o más`, state.blind.noSong ? 1 : 0,
        state.blind.noTab ? button(state.blind.noSong ? "Repasar" : "Tocar", () => blindMission("noSong")) : null,
        state.blind.noSong ? "done" : state.blind.noTab ? "open" : "locked"));
  }

  function renderReview(body) {
    const plan = reviewPlan();
    if (!plan.length) { body.append(el("p", "hint", "El calendario empieza al cumplir el paso 7.")); return; }
    const cal = el("ol", "st-calendar");
    plan.forEach(r => {
      const li = el("li", null);
      li.dataset.state = r.status;
      const when = r.done ? `Hecho el ${dayText(r.done.day)} · ${r.done.score}%${r.done.onTime ? "" : " · fuera de fecha"}`
        : r.status === "later" ? `Desde el ${dayText(r.due)}` : r.status === "late" ? `Atrasado: era el ${dayText(r.due)}` : "Toca hoy";
      li.append(el("b", null, r.days ? `+${r.days} ${r.days === 1 ? "día" : "días"}` : "Mismo día"), el("small", null, when));
      cal.append(li);
    });
    body.append(cal);
    const next = plan.find(r => !r.done);
    if (!next) body.append(el("p", "st-mastered", `Canción dominada el ${dayText(state.mastered || today())}.`));
    else if (next.status === "later") body.append(el("p", "hint", `El próximo repaso se abre el ${dayText(next.due)}. Aquí y en la biblioteca verás el aviso.`));
    else body.append(button(`Hacer el repaso ${next.i + 1}`, reviewMission, "btn go"));
  }

  function render() {
    if (!isOpen) return;
    song = readSong();
    if (!song) return;
    checkSteps();
    const firstOpen = Math.max(0, STEPS.findIndex((_, i) => !isDone(i)));
    if (selected == null || !isUnlocked(selected)) selected = firstOpen;
    renderHead();
    renderPath();
    renderStage();
  }

  /* ---------- Reproducir pedazos y la escucha activa ---------- */
  function playRange(from, to, onEnd) {
    api().seek(from);
    api().play();
    watch = { until: to, onEnd };
  }

  function stopRange() {
    watch = null;
    if (api().isPlaying()) api().pause();
  }

  function setListenHook(fn) { listenHook = fn; }

  function tick() {
    if (!isOpen) return;
    const pos = api().position();
    if (watch && api().isPlaying() && pos >= watch.until) {
      const done = watch.onEnd;
      stopRange();
      done?.();
    }
    listenHook?.(pos, api().isPlaying());
    frameId = requestAnimationFrame(tick);
  }

  /* ---------- Abrir y cerrar ---------- */
  function show() {
    isOpen = true;
    $("study").hidden = false;
    if (sourceBefore == null) {
      sourceBefore = api().source();
      if (api().hasAudio()) api().setSourceMode("audio");
    }
    render();
    cancelAnimationFrame(frameId);
    frameId = requestAnimationFrame(tick);
    $("stClose").focus();
  }

  function hide() {
    stopRange();
    setListenHook(null);
    isOpen = false;
    cancelAnimationFrame(frameId);
    $("study").hidden = true;
  }

  function close() {
    hide();
    if (sourceBefore != null) api().setSourceMode(sourceBefore);
    sourceBefore = null;
    save();
    refreshButton();
    $("studyOpen").focus();
  }

  function openStudy() {
    if (!api().tabs().length) return;
    selected = null;
    setView("route");
    show();
  }

  function refreshButton() {
    const button = $("studyOpen");
    if (!button) return;
    const info = reviewBadge(state);
    button.textContent = info?.cls === "due" ? `Estudiar tema · ${info.text.toLowerCase()}` : "Estudiar tema";
  }

  function init() {
    $("studyOpen").addEventListener("click", openStudy);
    $("stClose").addEventListener("click", close);
    $("stBack").addEventListener("click", () => setView("route"));
    $("stContinue").addEventListener("click", () => setView("mission"));
    $("stArr").addEventListener("change", () => {
      state.tab = $("stArr").value;
      save();
      render();
    });
    document.addEventListener("keydown", (ev) => {
      if (isOpen && ev.key === "Escape" && !window.Learn.isOpen()) { ev.preventDefault(); close(); }
    });
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();

  return {
    getState: () => state,
    setState: (saved) => {
      state = normalize(saved);
      if (!isOpen) refreshButton();
    },
    reviewBadge,
    isOpen: () => isOpen,
  };
})();
