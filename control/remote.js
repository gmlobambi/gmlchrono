/* ======== Theme ======== */
const themeToggle = document.getElementById("toggle-theme");

if (localStorage.getItem("theme") === "dark") {
  document.body.classList.add("dark");
  if (themeToggle) themeToggle.textContent = "☀️";
}

if (themeToggle) {
  themeToggle.onclick = () => {
    document.body.classList.toggle("dark");
    const dark = document.body.classList.contains("dark");
    localStorage.setItem("theme", dark ? "dark" : "light");
    themeToggle.textContent = dark ? "☀️" : "🌙";
  };
}

/* ======== Liaison : Internet (secret dans l'adresse) ou réseau local ======== */
const internetSecret = (/^#i=([A-Za-z0-9_-]{22})$/.exec(location.hash) || [])[1];
let phone = null;

function connectInternet() {
  const labels = {
    searching: ["disconnected", "Recherche du PC…"],
    connected: ["connected", "Connecté par Internet"],
    removed: ["disconnected", "Retiré par l'opérateur"],
    invalid: ["disconnected", "QR code invalide"],
  };
  phone = GmlRelay.createPhone({
    secret: internetSecret,
    WebSocketImpl: WebSocket,
    userAgent: navigator.userAgent,
    onStatus: status => setStatus(...labels[status]),
    onState: s => { state = s; applyState(s); },
  });
  addEventListener("pagehide", () => phone.bye());
  addEventListener("pageshow", event => { if (event.persisted) phone.wake(); });
}

// Autre QR code ouvert dans le même onglet : repartir de zéro
addEventListener("hashchange", () => location.reload());

/* ======== WebSocket (réseau local) ======== */
let ws = null;
let state = null;
let reconnectAttempts = 0;
let reconnectTimer = null;
let removedByAdmin = false;

function connectWS() {
  const wsUrl = `ws://${location.hostname}:${location.port || 3350}`;

  console.log("🔌 Connexion WebSocket:", wsUrl);
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log("✅ WebSocket connecté");
    reconnectAttempts = 0;
    setStatus("connected", "Connecté");
    setTimeout(() => send({ cmd: "get-state" }), 500);
  };

  ws.onclose = (event) => {
    console.log("❌ WebSocket déconnecté");
    // Retiré depuis l'application : ne pas revenir tout seul (recharger la page pour revenir)
    if (event.code === 4001) {
      removedByAdmin = true;
      setStatus("disconnected", "Retiré par l'opérateur");
      return;
    }
    setStatus("disconnected", "Déconnecté");
    // Réessayer sans limite : l'application peut être relancée bien plus tard.
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 10000);
    reconnectAttempts++;
    console.log(`🔄 Reconnexion dans ${delay}ms (tentative ${reconnectAttempts})`);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectWS, delay);
  };

  ws.onerror = err => console.error("❌ Erreur WebSocket:", err);

  ws.onmessage = msg => {
    try {
      const data = JSON.parse(msg.data);
      if (data.type === "state" && data.payload) {
        state = data.payload;
      } else if (data.cmd === "get-state") {
        return;
      } else if (data.parts) {
        state = { parts: data.parts, mode: data.mode || state?.mode || "clock" };
      }
      if (state) applyState(state);
    } catch (e) {
      console.error("❌ Erreur parse WS:", e);
    }
  };
}

// Téléphone rallumé ou retour sur la page : se reconnecter tout de suite
document.addEventListener("visibilitychange", () => {
  if (phone) {
    if (document.visibilityState === "visible") phone.wake();
    return;
  }
  if (document.visibilityState !== "visible" || removedByAdmin || !ws || ws.readyState !== WebSocket.CLOSED) return;
  clearTimeout(reconnectTimer);
  reconnectAttempts = 0;
  connectWS();
});

function setStatus(type, text) {
  const el = document.getElementById("connection-status");
  if (!el) return;
  el.textContent = text;
  el.className   = `status ${type}`;
}

function send(cmd) {
  try {
    if (phone && phone.connected) {
      phone.command(cmd);
    } else if (ws && ws.readyState === WebSocket.OPEN) {
      console.log("📤 Envoi:", cmd);
      ws.send(JSON.stringify(cmd));
    } else {
      console.warn("⚠️ WebSocket non connecté");
      alert("Télécommande non connectée");
    }
  } catch (e) {
    console.error("❌ Erreur envoi:", e);
    alert("Erreur réseau");
  }
}

/* ======== Application de l'état ======== */
function applyState(s) {
  updateModeUI(s.mode || "clock");
  updateLiveTimer(s);
  renderPartsFromState(s);
  syncDisplayControls(s);
}

/* Synchronise les contrôles d'affichage (tailles + cases) avec l'état de la machine */
function syncDisplayControls(s) {
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && v !== undefined && v !== null) el.textContent = v + "%";
  };
  setVal("sz-time", s.szTime);
  setVal("sz-name", s.szName);
  setVal("sz-hour", s.szHour);
  const chkName  = document.getElementById("chk-name");
  const chkClock = document.getElementById("chk-clock");
  // Ne pas écraser la case pendant que l'utilisateur la manipule
  if (chkName  && document.activeElement !== chkName)  chkName.checked  = !!s.showPartName;
  if (chkClock && document.activeElement !== chkClock) chkClock.checked = !!s.showClock;
}

/* ======== Timer en direct ========
   Le renderer broadcast displayText toutes les ~200ms via countdownTimer.
   On l'affiche directement — pas d'interpolation locale, pas de dérive. */

function updateLiveTimer(s) {
  const el = document.getElementById("live-timer");
  if (!el) return;

  el.textContent = s.displayText || "--:--";
  el.classList.remove("state-negative", "state-warning");
  if (s.negative)     el.classList.add("state-negative");
  else if (s.warning) el.classList.add("state-warning");
}

/* ======== Mode UI ======== */
function updateModeUI(mode) {
  const el = document.getElementById("countdownControls");
  if (el) el.style.display = mode === "countdown" ? "block" : "none";

  document.querySelectorAll(".mode-buttons button").forEach(btn => {
    const modeMap = { clock: "clock", chronometer: "chrono", countdown: "countdown" };
    btn.classList.toggle("active", modeMap[btn.dataset.mode] === mode);
  });
}

/* ======== Rendu de la liste des parties ========
   Reconstruit uniquement quand la structure des parties change. */
let _lastPartsHash = "";

function renderPartsFromState(s) {
  const parts = s.parts || [];
  const list  = document.getElementById("parts-list");
  if (!list) return;

  // Hash simple pour éviter de reconstruire si rien n'a changé
  const hash = JSON.stringify(parts.map(p => ({
    id: p.id, name: p.name, running: p.running,
    plannedSeconds: p.plannedSeconds, accumulated: p.accumulated
  })));
  if (hash === _lastPartsHash) return;
  _lastPartsHash = hash;

  console.log("🎬 Render parties:", parts.length);
  list.innerHTML = "";

  if (parts.length === 0) {
    list.innerHTML = "<p style='opacity:0.6;text-align:center;padding:20px;'>Aucune partie ajoutée</p>";
    return;
  }

  parts.forEach(p => {
    const div      = document.createElement("div");
    div.className  = "part-item";
    const minutes  = Math.round((p.plannedSeconds || 0) / 60);
    const runLabel = p.running ? " 🔴 En cours" : "";

    div.innerHTML = `
      <div class="part-title">${escapeHtml(p.name)}${runLabel} — ${minutes} min</div>
      <div class="part-buttons">
        <button class="btn-play"   data-id="${p.id}">${p.running ? "⏸️ Pause" : "▶️ Play"}</button>
        <button class="btn-reset"  data-id="${p.id}">⟲ Reset</button>
        <button class="btn-move"   data-id="${p.id}" data-dir="up">↑</button>
        <button class="btn-move"   data-id="${p.id}" data-dir="down">↓</button>
        <button class="btn-edit"   data-id="${p.id}">✏️ Edit</button>
        <button class="btn-delete" data-id="${p.id}">🗑️</button>
      </div>
    `;

    div.querySelector(".btn-play").onclick   = () => send({ cmd: "toggle", id: p.id });
    div.querySelector(".btn-reset").onclick  = () => send({ cmd: "reset",  id: p.id });
    div.querySelector(".btn-edit").onclick   = () => editPart(p.id);
    div.querySelector(".btn-delete").onclick = () => deletePart(p.id);
    div.querySelectorAll(".btn-move").forEach(btn =>
      btn.onclick = () => send({ cmd: "move", id: p.id, dir: btn.dataset.dir })
    );

    list.appendChild(div);
  });
}

/* ======== Modal édition nom + durée ======== */
function editPart(id) {
  const part = (state?.parts || []).find(p => p.id === id);
  if (!part) return;

  const existing = document.getElementById("editModal");
  if (existing) existing.remove();

  const currentMin = Math.floor((part.plannedSeconds || 0) / 60);

  const modal = document.createElement("div");
  modal.id = "editModal";
  modal.style.cssText = `
    position:fixed; inset:0; z-index:9000;
    display:flex; align-items:center; justify-content:center;
    background:rgba(0,0,0,0.5); padding:16px; box-sizing:border-box;
  `;

  modal.innerHTML = `
    <div style="
      background:#fff; color:#111;
      border-radius:12px; padding:22px;
      width:100%; max-width:320px;
      box-shadow:0 8px 32px rgba(0,0,0,0.25);
    ">
      <h3 style="margin:0 0 16px;font-size:16px;font-weight:700;">✏️ Modifier la partie</h3>

      <label for="editModalName" style="font-size:12px;color:#666;display:block;margin-bottom:4px;">Nom</label>
      <input id="editModalName" type="text" value="${escapeHtml(part.name)}" style="
        width:100%;padding:9px 12px;border-radius:8px;
        border:1.5px solid #ddd;font-size:14px;
        box-sizing:border-box;margin-bottom:14px;
      " />

      <label for="editModalMin" style="font-size:12px;color:#666;display:block;margin-bottom:4px;">Durée (minutes)</label>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:20px;">
        <button id="editModalMinus" type="button" style="
          width:38px;height:38px;border-radius:8px;
          border:1.5px solid #ddd;background:#f5f5f5;
          font-size:20px;cursor:pointer;flex-shrink:0;
        ">−</button>
        <input id="editModalMin" type="number" min="0" value="${currentMin}" style="
          flex:1;padding:9px;border-radius:8px;
          border:1.5px solid #ddd;font-size:15px;
          text-align:center;box-sizing:border-box;
        " />
        <button id="editModalPlus" type="button" style="
          width:38px;height:38px;border-radius:8px;
          border:1.5px solid #ddd;background:#f5f5f5;
          font-size:20px;cursor:pointer;flex-shrink:0;
        ">+</button>
      </div>

      <div style="display:flex;gap:10px;">
        <button id="editModalCancel" type="button" style="
          flex:1;padding:10px;border-radius:8px;
          border:1.5px solid #ddd;background:transparent;
          cursor:pointer;font-size:14px;font-weight:600;
        ">Annuler</button>
        <button id="editModalOk" type="button" style="
          flex:1;padding:10px;border-radius:8px;border:none;
          background:#ae2535;color:white;
          cursor:pointer;font-size:14px;font-weight:700;
        ">Valider</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const nameInput = modal.querySelector("#editModalName");
  const minInput  = modal.querySelector("#editModalMin");

  nameInput.focus();
  nameInput.setSelectionRange(0, nameInput.value.length);

  modal.querySelector("#editModalMinus").onclick = () => {
    const v = parseInt(minInput.value) || 0;
    if (v > 0) minInput.value = v - 1;
  };
  modal.querySelector("#editModalPlus").onclick = () => {
    minInput.value = (parseInt(minInput.value) || 0) + 1;
  };

  function confirm_() {
    const newName    = nameInput.value.trim() || part.name;
    const newMinutes = Math.max(0, parseInt(minInput.value) || 0);
    modal.remove();
    send({ cmd: "set-duration", id: part.id, minutes: newMinutes, name: newName });
  }

  modal.querySelector("#editModalCancel").onclick = () => modal.remove();
  modal.querySelector("#editModalOk").onclick     = confirm_;
  modal.addEventListener("keydown", e => {
    if (e.key === "Enter")  confirm_();
    if (e.key === "Escape") modal.remove();
  });
  modal.addEventListener("click", e => { if (e.target === modal) modal.remove(); });
}

/* ======== Delete ======== */
function deletePart(id) {
  if (!confirm("Supprimer cette partie ?")) return;
  send({ cmd: "delete", id });
}

/* ======== Helpers ======== */
function escapeHtml(s) {
  if (!s) return "";
  return String(s).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

/* ======== Boutons de contrôle ======== */
document.querySelectorAll(".mode-buttons button").forEach(btn => {
  btn.onclick = () => {
    const modeMap = { clock: "clock", chronometer: "chrono", countdown: "countdown" };
    const m = modeMap[btn.dataset.mode] || btn.dataset.mode;
    send({ cmd: "mode", mode: m });
    updateModeUI(m);
  };
});

const globalStart = document.getElementById("global-start");
const globalPause = document.getElementById("global-pause");
const globalReset = document.getElementById("global-reset");
const addPartBtn  = document.getElementById("add-part");

if (globalStart) globalStart.onclick = () => send({ cmd: "start" });
if (globalPause) globalPause.onclick = () => send({ cmd: "pause" });
if (globalReset) globalReset.onclick = () => send({ cmd: "reset" });

/* Boutons de taille (+/-) : temps / nom / heure */
document.querySelectorAll(".size-btn").forEach(btn => {
  btn.onclick = () => send({
    cmd: "adjust-size",
    target: btn.dataset.size,
    delta: parseInt(btn.dataset.delta) || 0
  });
});

/* Cases à cocher : afficher le nom / l'heure (mode décompte) */
const chkNameEl  = document.getElementById("chk-name");
const chkClockEl = document.getElementById("chk-clock");
if (chkNameEl)  chkNameEl.onchange  = () => send({ cmd: "set-show", target: "name",  value: chkNameEl.checked });
if (chkClockEl) chkClockEl.onchange = () => send({ cmd: "set-show", target: "clock", value: chkClockEl.checked });

if (addPartBtn) {
  addPartBtn.onclick = () => {
    const nameEl = document.getElementById("new-part-name");
    const minEl  = document.getElementById("new-part-minutes");
    const name    = nameEl?.value.trim() || "Partie";
    const minutes = parseInt(minEl?.value) || 1;
    if (minutes <= 0) { alert("Durée invalide"); return; }
    send({ cmd: "add-part", name, minutes });
    if (nameEl) nameEl.value = "";
    if (minEl)  minEl.value  = "";
  };
}

/* ======== Init ======== */
console.log("🚀 Initialisation télécommande");
if (internetSecret) connectInternet();
else if (location.protocol === "https:") setStatus("disconnected", "Scannez le QR code de l'application");
else connectWS();
updateModeUI("clock");