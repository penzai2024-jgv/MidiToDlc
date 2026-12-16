// Botón «Celular»: muestra en el PC la dirección Wi-Fi y el PIN para abrir la app desde el teléfono.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function render(info) {
    if (!info.enabled || !info.urls.length) {
      return `<p>No se pudo activar el acceso por Wi-Fi. Revisa que el PC esté conectado a la red y vuelve a abrir MidiToDlc.</p>`;
    }
    const urls = info.urls.map((u) => `<div class="url">${esc(u)}</div>`).join("");
    const qrs = info.urls.map((u, i) => `<img class="qr" src="/api/lan/qr/${i}" alt="Código QR para abrir ${esc(u)}">`).join("");
    return `<div class="qrs">${qrs}<p>Escanéalo con la cámara del celular: entra solo, sin escribir el PIN.</p></div>
    <p style="color:var(--ink-3);font-size:13px;margin:0 0 8px">O hazlo a mano:</p>
    <ol>
      <li>Conecta el celular a la misma red Wi-Fi que este PC.</li>
      <li>En Chrome del celular escribe:${urls}</li>
      <li>Aparecerá «La conexión no es privada»: toca <b>Configuración avanzada</b> y luego <b>Continuar</b>. Es normal: el certificado lo creó este PC.</li>
      <li>Escribe este PIN (solo la primera vez):<div class="pin">${esc(info.pin)}</div></li>
    </ol>
    <p style="color:var(--ink-2);font-size:14px;margin:0 0 10px">En la app <b>MidiToDlc Práctica</b>: toca <b>Admin · PC</b> y escribe la dirección (sin «https://») y el PIN. Desde ahí creas canciones y videos; los videos los hace este PC.</p>
    <p style="color:var(--ink-3);font-size:13px;margin:0 0 14px">Si no carga, Windows puede estar bloqueando la conexión: permite MidiToDlc en «Redes privadas» cuando el Firewall lo pregunte.
    Con el bajo conectado al celular, ajusta la latencia en «Aprende la canción».
    Para tenerla como app: en Chrome del celular, menú ⋮ → «Agregar a pantalla de inicio».</p>`;
  }

  async function init() {
    let info;
    try {
      const r = await fetch("/api/lan");
      if (!r.ok) return; // desde el celular no se muestra
      info = await r.json();
    } catch { return; }
    const btn = $("lanOpen");
    btn.hidden = false;
    btn.addEventListener("click", () => {
      $("lanBody").innerHTML = render(info);
      $("lanDlg").showModal();
    });
  }

  init();
})();
