// «Enviar al celular»: arma el paquete de la canción abierta y lo copia a la app de práctica por el cable USB.
// Sin cable, ofrece guardar el archivo .mtd para pasarlo por WhatsApp, Drive o como sea.
(() => {
  const $ = (id) => document.getElementById(id);

  function say(text, actions = []) {
    const box = $("sendPhoneMsg");
    const span = document.createElement("span");
    span.textContent = text;
    box.replaceChildren(span, ...actions);
    box.hidden = !text;
  }

  function current() {
    const id = window.Library?.currentId?.();
    const preview = window.Preview?.lastPreview?.();
    if (!id) return { error: "Abre primero una canción de «Mis canciones»." };
    if (!preview) return { error: "Espera a que termine de calcularse la tablatura." };
    return { id, body: JSON.stringify(preview) };
  }

  async function saveFile(song) {
    say("Armando el archivo…");
    const res = await fetch(`/api/songs/${song.id}/package`, { method: "POST", body: song.body });
    if (!res.ok) { say((await res.json().catch(() => null))?.error || "No se pudo armar el archivo."); return; }
    const name = /filename="?([^";]+)/.exec(res.headers.get("content-disposition") || "")?.[1] || "cancion.mtd";
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(await res.blob()), download: decodeURIComponent(name) });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    say("Listo. Pasa el archivo .mtd al celular y ábrelo con la app MidiToDlc Práctica (botón «Importar»).");
  }

  async function send() {
    const btn = $("sendPhone");
    const song = current();
    if (song.error) { say(song.error); return; }
    btn.disabled = true;
    await window.Library.save?.();
    say("Enviando al celular por USB…");
    try {
      const res = await fetch(`/api/songs/${song.id}/package?to=usb`, { method: "POST", body: song.body });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        say(`Enviada a ${data.model}. Abre MidiToDlc Práctica en el celular: aparece en «Mis canciones».`);
      } else {
        const asFile = Object.assign(document.createElement("button"), { type: "button", className: "btn mini", textContent: "Guardar archivo .mtd" });
        asFile.addEventListener("click", () => saveFile(song));
        say(`${data.error || "No se pudo enviar."} `, [asFile]);
      }
    } catch {
      say("No hay conexión con MidiToDlc.");
    } finally {
      btn.disabled = false;
    }
  }

  function init() {
    const btn = $("sendPhone");
    if (!btn) return;
    btn.addEventListener("click", send);
    // Se habilita junto con «Aprende la canción», que ya sabe cuándo hay una canción lista
    const learn = $("learnOpen");
    const sync = () => { btn.disabled = learn.disabled; };
    new MutationObserver(sync).observe(learn, { attributes: true, attributeFilter: ["disabled"] });
    sync();
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", init) : init();
})();
