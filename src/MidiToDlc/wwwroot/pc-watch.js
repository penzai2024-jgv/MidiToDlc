/* Celular abierto desde el PC: si MidiToDlc se cierra o se corta el Wi-Fi, un aviso arriba (que no tapa la práctica)
   con «Reintentar». En el PC y en la app sin PC (offline) no hace nada. */
(() => {
  const TOUCH = matchMedia("(pointer: coarse)");
  const CHECK_MS = 10000, TIMEOUT_MS = 4000;
  if (!TOUCH.matches || document.documentElement.classList.contains("offline-app")) return;

  let banner = null, timer = null, checking = false;

  function build() {
    banner = document.createElement("div");
    banner.className = "pc-lost";
    banner.setAttribute("role", "alert");
    banner.hidden = true;
    banner.innerHTML = `<span><b>Sin conexión con el PC</b><small>¿Sigue abierto MidiToDlc y en el mismo Wi-Fi?</small></span>
      <button type="button" class="btn mini">Reintentar</button>`;
    banner.querySelector("button").addEventListener("click", () => check(true));
    document.body.append(banner);
  }

  async function reachable() {
    try {
      const res = await fetch("/", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function check(byHand = false) {
    if (checking) return;
    checking = true;
    const button = banner.querySelector("button");
    if (byHand) { button.disabled = true; button.textContent = "Buscando…"; }
    const ok = navigator.onLine && await reachable();
    banner.hidden = ok;
    button.disabled = false; button.textContent = "Reintentar";
    checking = false;
  }

  function schedule() {
    clearInterval(timer);
    timer = document.hidden ? null : setInterval(check, CHECK_MS);
  }

  function init() {
    build();
    window.addEventListener("offline", () => { banner.hidden = false; });
    window.addEventListener("online", () => check());
    document.addEventListener("visibilitychange", () => { schedule(); if (!document.hidden) check(); });
    schedule();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
