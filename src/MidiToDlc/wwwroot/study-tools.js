/* Las misiones de "Estudiar tema" que se juegan sin el bajo: escucha activa, mapa de la estructura y armonía */
window.StudyTools = (() => {
  const LISTENS_NEEDED = 3, LISTEN_SHARE = 0.9, LISTEN_XP = 30;
  const QUIZ_QUESTIONS = 5, QUIZ_PASS = 4, QUIZ_BARS = 2, QUIZ_NOTES_SHOWN = 8, QUIZ_OPTIONS = 3;
  const HARMONY_QUESTIONS = 8, HARMONY_PASS = 6;
  const PROPOSE_BARS = 8;
  const NEXT_QUESTION_MS = 1100;
  const KINDS = ["Intro", "Verso", "Pre-coro", "Coro", "Puente", "Solo", "Interludio", "Outro"];
  // Perfiles de Krumhansl: qué tanto pesa cada grado en una tonalidad mayor y en una menor
  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  const api = () => window.Preview.learn;
  const letter = (p) => api().noteName(p).replace(/-?\d+$/, "");
  const both = (p) => `${api().latinName(p)} (${letter(p)})`;
  const shuffle = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  /* Pregunta con opciones: marca la elegida, muestra la correcta y sigue sola */
  function ask(k, box, prompt, options, correct, onAnswer, extra) {
    const { el, button } = k;
    const opts = el("div", "st-options");
    options.forEach(text => opts.append(button(text, () => {
      [...opts.children].forEach(b => {
        b.disabled = true;
        if (b.textContent === correct) b.classList.add("right");
      });
      const right = text === correct;
      if (!right) [...opts.children].find(b => b.textContent === text)?.classList.add("wrong");
      setTimeout(() => onAnswer(right), NEXT_QUESTION_MS);
    }, "btn ghost st-option")));
    box.replaceChildren(el("p", "st-question", prompt), ...(extra ? [extra] : []), opts);
  }

  /* ---------- 1. Escucha activa ---------- */
  function listen(body, k) {
    const { state, song, el, button, bar } = k;
    const from = Math.max(0, song.notes[0].t - 1), to = song.end;
    const covered = new Uint8Array(Math.max(1, Math.ceil(to - from)));
    const counter = el("p", "st-big");
    const now = bar(0);
    const showCount = () => { counter.textContent = `Escuchas completas: ${Math.min(state.listen.count, LISTENS_NEEDED)} de ${LISTENS_NEEDED}`; };
    showCount();
    let listening = false;   // solo cuenta lo que suena desde este botón, no los pedazos del mini-juego
    const toggle = button("▶ Escuchar desde el principio", () => {
      if (api().isPlaying() && listening) { k.stopRange(); toggle.textContent = "▶ Seguir escuchando"; return; }
      k.stopRange();
      if (api().position() < from || api().position() >= to - 1) api().seek(from);
      api().play();
      listening = true;
      toggle.textContent = "Pausa";
    }, "btn go");
    k.setListenHook((pos, playing) => {
      if (!playing) { if (listening) toggle.textContent = "▶ Seguir escuchando"; listening = false; return; }
      if (!listening) return;
      const i = Math.floor(pos - from);
      if (i >= 0 && i < covered.length) covered[i] = 1;
      const share = covered.reduce((s, v) => s + v, 0) / covered.length;
      now.style.setProperty("--p", String(Math.min(1, share / LISTEN_SHARE)));
      if (share < LISTEN_SHARE) return;
      covered.fill(0);
      state.listen.count++;
      k.addXp(LISTEN_XP);
      k.toast(`Escucha completa · +${LISTEN_XP} XP`);
      showCount();
      k.checkSteps();
    });
    const quizBox = el("div", "st-quiz");
    quizBox.append(el("p", "hint", `Mejor ronda: ${state.listen.quiz} de ${QUIZ_QUESTIONS}. Se gana con ${QUIZ_PASS}.`),
      button("Jugar «¿Cuál línea suena?»", () => {
        if (listening) toggle.textContent = "▶ Seguir escuchando";
        listening = false;
        k.stopRange();
        lineQuiz(k, quizBox);
      }));
    body.append(
      el("p", "hint", "Sin el bajo en la mano. Concéntrate solo en la línea del bajo y tarárala en voz baja. Cuenta como completa cuando oíste el 90 % de la canción, aunque pauses."),
      counter, now, el("div", "st-row"), el("h4", null, "Mini-juego"), quizBox);
    body.querySelector(".st-row").append(toggle);
  }

  /* Cada pedazo de 2 compases como texto: las primeras notas por nombre */
  function lineText(song, a) {
    const list = song.notes.filter(n => n.bar >= a && n.bar < a + QUIZ_BARS);
    return list.length < 3 ? null : list.slice(0, QUIZ_NOTES_SHOWN).map(n => api().latinName(n.pitch)).join(" · ") + (list.length > QUIZ_NOTES_SHOWN ? " …" : "");
  }

  function lineQuiz(k, box) {
    const { song, state, el, button } = k;
    const windows = [];
    for (let a = song.firstBar; a <= song.lastBar; a += QUIZ_BARS) {
      const text = lineText(song, a);
      if (text) windows.push({ a, text });
    }
    const texts = [...new Set(windows.map(w => w.text))];
    if (texts.length < QUIZ_OPTIONS) { box.replaceChildren(el("p", "hint", "Esta línea se repite demasiado para este juego.")); return; }
    let n = 0, right = 0;
    const next = () => {
      if (n >= QUIZ_QUESTIONS) {
        k.stopRange();
        state.listen.quiz = Math.max(state.listen.quiz, right);
        k.addXp(right * 10);
        k.toast(`${right} de ${QUIZ_QUESTIONS} · +${right * 10} XP`);
        k.checkSteps();
        k.render();
        return;
      }
      n++;
      const target = pick(windows);
      const options = shuffle([target.text, ...shuffle(texts.filter(t => t !== target.text)).slice(0, QUIZ_OPTIONS - 1)]);
      const play = () => k.playRange(song.barStart(target.a), song.barEnd(target.a + QUIZ_BARS - 1));
      ask(k, box, `Pregunta ${n} de ${QUIZ_QUESTIONS}: ¿cuál de estas líneas de bajo suena?`, options, target.text,
        (ok) => { if (ok) right++; next(); }, button("▶ Oír otra vez", play));
      play();
    };
    next();
  }

  /* ---------- 2. Mapa de la estructura ---------- */
  function mapEditor(body, k) {
    const { state, song, el, button } = k;
    let sel = null;   // { a, b }: compases elegidos en la tira
    const strip = el("div", "st-strip");
    const kind = el("select");
    KINDS.forEach(name => kind.append(new Option(name, name)));
    const name = el("input");
    name.placeholder = "Nombre: «el riff del coro», «la subida del puente»…";
    name.setAttribute("list", "stNames");
    const names = el("datalist");
    names.id = "stNames";
    const add = button("Agregar bloque", () => addBlock(), "btn mini");
    const hear = button("▶ Oír", () => { if (sel) k.playRange(song.barStart(sel.a), song.barEnd(sel.b - 1)); });
    const msg = el("p", "st-msg");
    const list = el("div", "st-blocks");
    const status = el("p", "st-big");
    const order = el("div", "st-quiz");

    const blockAt = (bar) => state.map.find(b => bar >= b.from && bar < b.to);
    const kindClass = (k2) => "k" + Math.max(0, KINDS.indexOf(k2));

    function drawStrip() {
      strip.replaceChildren();
      for (let i = song.firstBar; i <= song.lastBar; i++) {
        const cell = el("button", "st-cell", (i + 1) % 4 === 1 ? String(i + 1) : "");
        cell.type = "button";
        cell.title = `Compás ${i + 1} · ${song.counts[i]} notas`;
        const block = blockAt(i);
        if (block) cell.classList.add(kindClass(block.kind));
        if (!song.counts[i]) cell.classList.add("empty");
        if (sel && i >= sel.a && i < sel.b) cell.classList.add("sel");
        if (block && block.from === i) cell.classList.add("start");
        cell.addEventListener("click", () => choose(i));
        strip.append(cell);
      }
      add.disabled = hear.disabled = !sel;
    }

    function choose(i) {
      if (!sel || sel.b - sel.a > 1 || sel.done) sel = { a: i, b: i + 1 };
      else sel = { a: Math.min(sel.a, i), b: Math.max(sel.a, i) + 1, done: true };
      const block = blockAt(i);
      msg.textContent = sel.done ? `Compases ${sel.a + 1} a ${sel.b}: elige el tipo y el nombre.` : block ? `Ese compás es de «${block.name}». Toca otro para marcar el final.` : "Toca otro compás para marcar el final.";
      drawStrip();
    }

    function addBlock() {
      if (!sel) return;
      if (state.map.some(b => b.from < sel.b && sel.a < b.to)) { msg.textContent = "Se cruza con otro bloque: quítalo o elige otros compases."; return; }
      const label = name.value.trim() || `${kind.value} ${state.map.filter(b => b.kind === kind.value).length + 1}`;
      state.map.push({ kind: kind.value, name: label, from: sel.a, to: sel.b });
      sel = null;
      name.value = "";
      msg.textContent = "Bloque agregado. Si una parte se repite, ponle el mismo nombre: se aprende una vez.";
      changed();
    }

    function propose() {
      for (let a = song.firstBar; a <= song.lastBar;) {
        if (blockAt(a)) { a = blockAt(a).to; continue; }
        let b = a;
        while (b <= song.lastBar && b - a < PROPOSE_BARS && !blockAt(b)) b++;
        state.map.push({ kind: "Verso", name: "", from: a, to: b });
        a = b;
      }
      msg.textContent = "Propuse bloques de 8 compases donde faltaba. Revisa el tipo y ponle nombre a cada uno.";
      changed();
    }

    function changed() {
      state.order = null;
      k.checkSteps();
      k.render();
    }

    function blockRow(block) {
      const row = el("div", "st-block " + kindClass(block.kind));
      const type = el("select");
      KINDS.forEach(n => type.append(new Option(n, n, false, n === block.kind)));
      type.addEventListener("change", () => { block.kind = type.value; changed(); });
      const label = el("input");
      label.value = block.name;
      label.placeholder = "Ponle nombre";
      label.setAttribute("list", "stNames");
      label.addEventListener("change", () => { block.name = label.value.trim(); changed(); });
      row.append(el("span", "st-chip"), type, label, el("small", null, `compases ${block.from + 1}–${block.to}`),
        button("▶", () => k.playRange(song.barStart(block.from), song.barEnd(block.to - 1))),
        button("Quitar", () => { state.map.splice(state.map.indexOf(block), 1); changed(); }));
      return row;
    }

    function drawAll() {
      drawStrip();
      names.replaceChildren(...[...new Set(state.map.map(b => b.name).filter(Boolean))].map(n => new Option(n)));
      list.replaceChildren(...k.sortedMap().map(blockRow));
      const missing = [];
      for (let i = song.firstBar; i <= song.lastBar; i++) if (song.counts[i] && !blockAt(i)) missing.push(i);
      const unnamed = state.map.filter(b => !b.name.trim()).length;
      status.textContent = k.mapComplete() ? (state.order ? "Mapa completo y ordenado de memoria" : "Mapa completo: ahora ordénalo de memoria")
        : missing.length ? `Faltan ${missing.length} compases con notas por cubrir` : unnamed ? `Faltan ${unnamed} nombres` : "Hacen falta al menos 2 bloques";
      order.replaceChildren();
      if (k.mapComplete()) order.append(button(state.order ? "Ordenar otra vez" : "Jugar «Ordena el mapa»", () => orderGame(k, order)));
    }

    const form = el("div", "st-form");
    form.append(kind, name, add, hear);
    body.append(el("p", "hint", "Toca el compás donde empieza una parte y luego donde termina. Los grises no tienen notas. Así recuerdas el orden de la canción."),
      strip, form, msg, names, status, list, el("div", "st-row"), order);
    body.querySelector(".st-row").append(button("Proponer bloques de 8 compases", propose));
    drawAll();
  }

  /* Los bloques revueltos: hay que tocarlos en el orden de la canción */
  function orderGame(k, box) {
    const { state, el, button } = k;
    const map = k.sortedMap();
    const label = (b) => `${b.kind} · ${b.name}`;
    let at = 0, errors = 0;
    const done = el("ol", "st-order-done");
    const pool = el("div", "st-options");
    shuffle(map.map((b, i) => ({ b, i }))).forEach(({ b, i }) => {
      const chip = button(label(b), () => {
        // Las partes repetidas valen en cualquiera de sus lugares
        if (label(map[at]) !== label(b)) {
          errors++;
          chip.classList.add("wrong");
          setTimeout(() => chip.classList.remove("wrong"), 400);
          return;
        }
        chip.remove();
        done.append(el("li", null, label(b)));
        at++;
        if (at < map.length) return;
        const ok = errors <= 1;
        if (ok) {
          const first = !state.order;
          state.order = errors ? (state.order || "done") : "perfect";
          if (first) k.addXp(errors ? 40 : 60);
        }
        k.toast(ok ? (errors ? "Ordenado con 1 error" : "¡Ordenado sin errores!") : `${errors} errores: inténtalo otra vez`);
        k.checkSteps();
        k.render();
      }, "btn ghost st-option");
      chip.dataset.i = i;
      pool.append(chip);
    });
    box.replaceChildren(el("p", "st-question", "Toca los bloques en el orden en que suenan. Vale un error."), done, pool);
  }

  /* ---------- 6. Armonía ---------- */
  function estimateKey(notes) {
    const weight = new Array(12).fill(0);
    notes.forEach(n => { weight[n.pitch % 12] += Math.min(n.dur, 2) + 0.05; });
    const corr = (profile, tonic) => {
      const xs = weight, ys = weight.map((_, i) => profile[(i - tonic + 12) % 12]);
      const mx = xs.reduce((s, v) => s + v, 0) / 12, my = ys.reduce((s, v) => s + v, 0) / 12;
      let num = 0, dx = 0, dy = 0;
      for (let i = 0; i < 12; i++) { num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2; }
      return num / Math.sqrt(dx * dy || 1);
    };
    let best = { tonic: 0, minor: false, r: -Infinity };
    for (let tonic = 0; tonic < 12; tonic++) {
      [[MAJOR, false], [MINOR, true]].forEach(([profile, minor]) => {
        const r = corr(profile, tonic);
        if (r > best.r) best = { tonic, minor, r };
      });
    }
    return best;
  }

  const keyName = (key) => `${api().latinName(key.tonic + 60)} ${key.minor ? "menor" : "mayor"}`;

  function functionOf(semis) {
    const pc = ((semis % 12) + 12) % 12;
    if (pc === 0) return "Octava";
    if (pc === 7) return "Quinta";
    if (pc === 3 || pc === 4) return "Tercera";
    if (pc === 10 || pc === 11) return "Séptima";
    return "Nota de paso";
  }
  const FUNCTIONS = ["Octava", "Tercera", "Quinta", "Séptima", "Nota de paso"];

  /* Compases con al menos una nota distinta de la primera, que hace de raíz */
  function harmonyBars(song) {
    const out = [];
    for (let bar = song.firstBar; bar <= song.lastBar; bar++) {
      const list = song.notes.filter(n => n.bar === bar);
      if (list.length < 2) continue;
      const first = list.filter(n => n.t - list[0].t < 0.03).sort((a, b) => a.pitch - b.pitch)[0];
      const others = list.filter(n => n.pitch !== first.pitch);
      if (others.length) out.push({ bar, list, root: first, others });
    }
    return out;
  }

  function harmony(body, k) {
    const { state, song, el, button } = k;
    const key = estimateKey(song.notes);
    const box = el("div", "st-quiz");
    body.append(
      el("p", "hint", "Tomamos como raíz la primera nota de cada compás (la más grave si suenan varias): en el bajo casi siempre es la del acorde."),
      el("p", "st-big", `Mejor ronda: ${state.harmony.best} de ${HARMONY_QUESTIONS} · se gana con ${HARMONY_PASS}`), box);
    if (state.harmony.best) box.append(el("p", "hint", `Tonalidad estimada: ${keyName(key)}.`));
    box.append(button("Jugar el quiz de armonía", () => harmonyQuiz(k, box, key)));
  }

  function harmonyQuiz(k, box, key) {
    const { state, song, el, button } = k;
    const bars = harmonyBars(song);
    let n = 0, right = 0;
    const finish = () => {
      k.stopRange();
      state.harmony.best = Math.max(state.harmony.best, right);
      k.addXp(right * 10);
      k.toast(`${right} de ${HARMONY_QUESTIONS} · +${right * 10} XP`);
      k.checkSteps();
      k.render();
    };
    const keyQuestion = () => {
      const relative = { tonic: (key.tonic + (key.minor ? 3 : 9)) % 12, minor: !key.minor };
      const fifth = { tonic: (key.tonic + 7) % 12, minor: key.minor };
      const other = { tonic: (key.tonic + 2) % 12, minor: key.minor };
      const options = shuffle([key, relative, fifth, other].map(keyName));
      ask(k, box, `Pregunta 1 de ${HARMONY_QUESTIONS}: ¿en qué tonalidad está la línea? Piensa en la nota donde descansa.`, options, keyName(key),
        (ok) => { if (ok) right++; next(); }, button("▶ Oír el inicio", () => k.playRange(song.barStart(song.firstBar), song.barEnd(song.firstBar + 3))));
    };
    const next = () => {
      n++;
      if (n > HARMONY_QUESTIONS) { finish(); return; }
      if (!bars.length) { n = HARMONY_QUESTIONS; next(); return; }
      const q = pick(bars);
      const target = pick(q.others);
      const answer = functionOf(target.pitch - q.root.pitch);
      const options = shuffle([answer, ...shuffle(FUNCTIONS.filter(f => f !== answer)).slice(0, 3)]);
      const line = el("p", "st-line");
      q.list.forEach(note => line.append(el("span", note === target ? "target" : note === q.root ? "root" : "", api().latinName(note.pitch))));
      ask(k, box, `Pregunta ${n} de ${HARMONY_QUESTIONS} · compás ${q.bar + 1}: si la raíz es ${both(q.root.pitch)}, ¿qué es el ${both(target.pitch)}?`, options, answer,
        (ok) => { if (ok) right++; next(); },
        (() => { const wrap = el("div"); wrap.append(line, button("▶ Oír el compás", () => k.playRange(song.barStart(q.bar), song.barEnd(q.bar)))); return wrap; })());
    };
    n = 1;
    keyQuestion();
  }

  return { listen, map: mapEditor, harmony };
})();
