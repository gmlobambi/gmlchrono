// renderer.js — refonte complète v2
// PARTIE 1/2 : helpers, état, timers, historique, broadcast
import QRCode from "qrcode"; // génération LOCALE des QR codes (bundlé par Vite)
import { version as APP_VERSION } from "./package.json";

const g = window.gml || {};

/* Date/heure à AFFICHER : suit l'heure de Windows en continu (voir preload.js). */
function systemDate() {
  return new Date(g && typeof g.systemNow === "function" ? g.systemNow() : Date.now());
}

/* ══════════════════════════════════════════
   ÉTAT GLOBAL
═══════════════════════════════════════════ */
let mode           = "clock";
let chronoElapsed  = 0;
let chronoTimer    = null;
let countdownTimer = null;
let clockInterval  = null;

let parts          = [];
let activePartId   = null;
let selectedDisplay = null;
let displaysCache  = [];

const DEFAULT_ACCENT = "#ae2535";
const DEFAULT_FONT   = "Inter, Arial, sans-serif";

/* ══════════════════════════════════════════
   MÉMOIRE DES SLIDERS PAR MODE
   Chaque mode garde ses propres valeurs de taille.
   Les sliders "nom" et "horloge" n'existent qu'en
   décompte, donc on les stocke seulement pour countdown.
   Valeurs par défaut : 0–100
═══════════════════════════════════════════ */
const modeSettings = {
  clock:     { textSize: 60 },
  chrono:    { textSize: 60 },
  countdown: { textSize: 60, nameSize: 40, hourSize: 40 }
};

function saveCurrentModeSettings() {
  if (!modeSettings[mode]) return;
  if (textSize) modeSettings[mode].textSize = parseInt(textSize.value) || 60;
  if (mode === "countdown") {
    if (nameSize) modeSettings[mode].nameSize = parseInt(nameSize.value) || 40;
    if (hourSize) modeSettings[mode].hourSize = parseInt(hourSize.value) || 40;
  }
}

function restoreModeSettings(m) {
  const s = modeSettings[m];
  if (!s) return;
  if (textSize) textSize.value = s.textSize ?? 60;
  if (m === "countdown") {
    if (nameSize) nameSize.value = s.nameSize ?? 40;
    if (hourSize) hourSize.value = s.hourSize ?? 40;
  }
}

/* ══════════════════════════════════════════
   RÉFÉRENCES DOM
═══════════════════════════════════════════ */
const displaySelector    = document.getElementById("displaySelector");
const displayArea        = document.getElementById("displayArea");
const miniPreview        = document.getElementById("miniPreview");
const modeBadge          = document.getElementById("modeBadge");
const partsList          = document.getElementById("partsList");
const addPartBox         = document.getElementById("addPartBox");
const startPauseBtn      = document.getElementById("startPause");
const resetBtn           = document.getElementById("reset");
const btnAddPart         = document.getElementById("btnAddPart");
const partNameInput      = document.getElementById("partName");
const partMinutesInput   = document.getElementById("partMinutes");
const btnOpenProjector   = document.getElementById("btnOpenProjector");
const textSize           = document.getElementById("textSize");
const hourSize           = document.getElementById("hourSize");
const nameSize           = document.getElementById("nameSize");
const scaleTarget        = document.getElementById("scaleTarget");
const showClockProj      = document.getElementById("showClockProj");
const projColorInput     = document.getElementById("projColor");
const projFontInput      = document.getElementById("projFont");
const showPartNameInput  = document.getElementById("showPartName");
const btnExportCSV       = document.getElementById("btnExportCSV");
const btnExportPDF       = document.getElementById("btnExportPDF");
const btnHistory         = document.getElementById("btnHistory");
const historyModal       = document.getElementById("historyModal");
const historyList        = document.getElementById("historyList");
const closeHistory       = document.getElementById("closeHistory");

/* ══════════════════════════════════════════
   TOAST
═══════════════════════════════════════════ */
function showToast(message, type = "info", duration = 2800) {
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.style.cssText = `
      position:fixed; bottom:24px; right:24px; z-index:9999;
      display:flex; flex-direction:column; gap:8px; pointer-events:none;
    `;
    document.body.appendChild(container);
  }
  const colors = {
    info:    { bg: "#1e293b", border: "#3b82f6" },
    success: { bg: "#14291f", border: "#22c55e" },
    error:   { bg: "#2a1010", border: "#ef4444" },
    warning: { bg: "#2a2010", border: "#f59e0b" }
  };
  const c = colors[type] || colors.info;
  const toast = document.createElement("div");
  toast.style.cssText = `
    background:${c.bg}; border-left:4px solid ${c.border};
    color:#f1f5f9; padding:12px 18px; border-radius:6px;
    font-size:13px; max-width:320px; box-shadow:0 4px 12px rgba(0,0,0,0.4);
    opacity:0; transform:translateX(20px);
    transition:opacity 250ms ease, transform 250ms ease;
    pointer-events:auto;
  `;
  toast.textContent = message;
  container.appendChild(toast);
  requestAnimationFrame(() => { toast.style.opacity = "1"; toast.style.transform = "translateX(0)"; });
  setTimeout(() => {
    toast.style.opacity = "0"; toast.style.transform = "translateX(20px)";
    setTimeout(() => toast.remove(), 260);
  }, duration);
}

/* ══════════════════════════════════════════
   MODAL DURÉE (gardé pour compatibilité)
═══════════════════════════════════════════ */
function openDurationModal(title, defaultValue) {
  return new Promise(resolve => {
    const modal     = document.getElementById("durationModal");
    const label     = document.getElementById("durationLabel");
    const input     = document.getElementById("durationInput");
    const btnCancel = document.getElementById("durationCancel");
    const btnOk     = document.getElementById("durationOk");
    if (!modal) return resolve(null);
    label.textContent = title;
    input.value = defaultValue;
    modal.style.display = "flex";
    input.focus(); input.select();
    function cleanup() { modal.style.display = "none"; input.removeEventListener("keydown", onKey); }
    function onKey(e) {
      if (e.key === "Enter")  { cleanup(); resolve(input.value); }
      if (e.key === "Escape") { cleanup(); resolve(null); }
    }
    input.addEventListener("keydown", onKey);
    btnCancel.onclick = () => { cleanup(); resolve(null); };
    btnOk.onclick     = () => { cleanup(); resolve(input.value); };
  });
}

/* ══════════════════════════════════════════
   FORMATAGE
═══════════════════════════════════════════ */
function formatMMSS(msOrAbs, negative = false) {
  const ms = Math.abs(Math.floor(typeof msOrAbs === "number" ? msOrAbs : 0));
  const totalSec = Math.floor(ms / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  const sign = (msOrAbs < 0 || negative) ? "-" : "";
  return `${sign}${m}:${s}`;
}

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function csvSplitLine(line) {
  const result = []; let cur = ""; let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i+1] === '"') { cur += '"'; i++; continue; }
    if (ch === '"') { inQuote = !inQuote; continue; }
    if (ch === ',' && !inQuote) { result.push(cur); cur = ""; continue; }
    cur += ch;
  }
  result.push(cur);
  return result;
}

/* ══════════════════════════════════════════
   TAILLES
   On envoie la position des curseurs (0–100). C'est projector.js qui calcule
   les pixels, d'après l'écran sur lequel il s'affiche réellement.
═══════════════════════════════════════════ */
function sliderSizes() {
  const val = (el, def) => el ? parseInt(el.value) || 0 : def;
  return { szTime: val(textSize, 60), szName: val(nameSize, 40), szHour: val(hourSize, 40) };
}

/* ══════════════════════════════════════════
   HISTORIQUE
═══════════════════════════════════════════ */
async function saveHistoryRow(part, sessionMs) {
  if (!part || sessionMs <= 0) return;
  const plannedSec = part.plannedSeconds || 0;
  const usedSec    = Math.round(sessionMs / 1000);
  const overrunSec = Math.max(0, usedSec - plannedSec);
  const row = { date: new Date().toISOString(), part: part.name || "Partie", planned: plannedSec, real: usedSec, overrun: overrunSec };
  console.log("💾 Historique session:", row);
  try { if (g && typeof g.exportCSV === "function") await g.exportCSV({ rows: [row] }); }
  catch (e) { console.error("❌ Erreur sauvegarde historique:", e); }
}

function stopPart(part) {
  if (!part || !part.running) return 0;
  const sessionMs  = Date.now() - (part.startTime || Date.now());
  part.running     = false;
  part.accumulated = (part.accumulated || 0) + sessionMs;
  part.startTime   = null;
  return sessionMs;
}

/* Verrouille/déverrouille le sélecteur de couleur de projection.
   Utilisé pour bloquer le changement de couleur pendant le temps négatif.
   Le déverrouillage est automatique dès que l'état n'est plus négatif
   (changement de mode, reset, ou nouvelle partie lancée). */
function lockColorPicker(locked) {
  if (!projColorInput) return;
  if (projColorInput.disabled === locked) return; // évite le travail inutile
  projColorInput.disabled      = locked;
  projColorInput.style.opacity = locked ? "0.4" : "";
  projColorInput.style.cursor  = locked ? "not-allowed" : "";
  projColorInput.title = locked
    ? "Couleur verrouillée pendant le temps négatif — change de mode ou lance une autre partie pour la déverrouiller."
    : "";
}

/* ══════════════════════════════════════════
   BROADCAST STATE
═══════════════════════════════════════════ */
/* ══════════════════════════════════════════
   SOURCE D'ÉTAT UNIQUE
   On construit l'état courant UNE seule fois (buildState), puis on le
   pousse aux 3 sorties (pushState) : preview locale, projecteur, télécommande.
   Fini la logique negative/warning/sizes dupliquée entre updatePreview()
   et broadcastState().
═══════════════════════════════════════════ */
function buildState() {
  const projColor    = projColorInput?.value || DEFAULT_ACCENT;
  const projFont     = projFontInput?.value  || DEFAULT_FONT;
  // En mode non-décompte, showClock et showPartName sont toujours false
  const showClock    = mode === "countdown" ? !!(showClockProj?.checked)     : false;
  const showPartName = mode === "countdown" ? !!(showPartNameInput?.checked) : false;

  let warning = false, negative = false;
  if (mode === "countdown" && activePartId) {
    const p = parts.find(x => x.id === activePartId);
    if (p) {
      let rem = (p.plannedSeconds * 1000) - (p.accumulated || 0);
      if (p.running && p.startTime) rem -= (Date.now() - p.startTime);
      negative = rem < 0;
      warning  = !negative && rem <= 60000;
    }
  }

  // Verrou couleur : suit fidèlement l'état négatif (se lève tout seul sinon).
  lockColorPicker(negative);

  const state = {
    mode,
    parts: parts.map(p => ({
      id: p.id, name: p.name, plannedSeconds: p.plannedSeconds,
      accumulated: p.accumulated || 0, running: p.running || false, overrunSeconds: p.overrunSeconds || 0
    })),
    activePartId,
    chronoElapsed,
    chronoRunning: !!(mode === "chrono" && chronoTimer),
    displayText: displayArea ? displayArea.textContent : "00:00",
    projColor, projFont, showClock, showPartName, warning, negative,
    ...sliderSizes(), // aussi lu par la télécommande
    displayInfo: selectedDisplay ? { id: selectedDisplay.id, size: selectedDisplay.size } : null
  };

  return state;
}

/* Point d'entrée UNIQUE : pousse l'état aux 3 sorties. */
function pushState() {
  const state = buildState();

  // 1. Preview locale (mini-écran dans l'app)
  try { renderPreview(state); } catch (e) { console.warn("preview:", e); }

  // 2. Projecteur (fenêtre plein écran)
  try { if (g && typeof g.sendProjectorUpdate === "function") g.sendProjectorUpdate(state); } catch (e) {}

  // 3. Télécommande (WebSocket)
  try {
    if (g && typeof g.broadcastRemote === "function") {
      g.broadcastRemote({ type: "state", payload: state }).catch(e => console.warn("broadcast:", e));
    }
  } catch (e) {}
}

/* Anciens noms conservés : tous les appels existants continuent de marcher
   et convergent vers la même source d'état. */
function broadcastState() { pushState(); }

/* ══════════════════════════════════════════
   TIMERS
═══════════════════════════════════════════ */
function startClockInterval() {
  if (clockInterval) return;
  let broadcastTick = 0;
  clockInterval = setInterval(() => {
    if (mode === "clock" && displayArea) displayArea.textContent = systemDate().toLocaleTimeString("fr-FR");
    updatePreview();
    broadcastTick++;
    if (broadcastTick >= 1) { broadcastTick = 0; broadcastState(); } // horloge : 1x/sec suffit
  }, 1000);
}

function stopClockInterval() {
  if (clockInterval) { clearInterval(clockInterval); clockInterval = null; }
}

function stopAllTimers() {
  if (chronoTimer)    { clearInterval(chronoTimer);    chronoTimer    = null; }
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  stopClockInterval();
  parts.forEach(p => {
    if (p.running && p.startTime) p.accumulated = (p.accumulated || 0) + (Date.now() - p.startTime);
    p.running = false; p.startTime = null;
  });
  activePartId = null;
  if (displayArea) displayArea.classList.remove("negative", "warning");
}

/* ══════════════════════════════════════════
   DISPLAYS
═══════════════════════════════════════════ */
async function refreshDisplays() {
  try {
    if (!g || typeof g.getDisplays !== "function") return;
    const known = new Set(displaysCache.map(d => d.id));
    displaysCache = await g.getDisplays();
    if (!displaySelector) return;
    displaySelector.innerHTML = "";
    const emptyOpt = document.createElement("option");
    emptyOpt.value = ""; emptyOpt.textContent = "(Aucun écran sélectionné)";
    displaySelector.appendChild(emptyOpt);
    displaysCache.forEach(d => {
      const opt = document.createElement("option");
      opt.value = String(d.id);
      // Nom réel de l'écran fourni par le système (via main → get-displays)
      opt.textContent = `${d.name || "Écran"} (${d.size?.width||0}×${d.size?.height||0})`;
      displaySelector.appendChild(opt);
    });
    if (displaysCache.length > 0) {
      const found  = selectedDisplay ? displaysCache.find(x => x.id === selectedDisplay.id) : null;
      // Écran externe qui vient d'être branché (ou présent au démarrage) : le choisir
      // d'office, sauf pendant une projection.
      const isExternal = d => d.bounds && (d.bounds.x !== 0 || d.bounds.y !== 0);
      const projecting = !!btnOpenProjector?.classList.contains("active-proj");
      const plugged    = projecting ? null : displaysCache.find(d => isExternal(d) && !known.has(d.id));
      const target = plugged || found || displaysCache.find(isExternal) || displaysCache[0];
      displaySelector.value = String(target.id);
      selectedDisplay = target;
    }
  } catch (e) { console.warn("refreshDisplays failed:", e); }
}

/* ══════════════════════════════════════════
   MODE
═══════════════════════════════════════════ */
document.querySelectorAll(".mode-btn").forEach(b => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".mode-btn").forEach(x => x.classList.remove("active"));
    b.classList.add("active");
    setMode(b.dataset.mode);
  });
});

function setMode(m) {
  // 1. Sauvegarder les settings du mode actuel
  saveCurrentModeSettings();

  // 2. Sauvegarder la partie en cours si on quitte le countdown
  if (mode === "countdown" && activePartId) {
    const p = parts.find(x => x.id === activePartId);
    if (p && p.running) { const ms = stopPart(p); saveHistoryRow(p, ms); }
  }

  // 3. Arrêter tous les timers
  stopAllTimers();

  // 4. Désactiver showClock et showPartName quand on quitte le décompte
  if (mode === "countdown" && m !== "countdown") {
    if (showClockProj     && showClockProj.checked)     showClockProj.checked     = false;
    if (showPartNameInput && showPartNameInput.checked) showPartNameInput.checked = false;
  }

  mode = m;

  // 5. Nettoyer l'affichage renderer
  if (displayArea) {
    displayArea.classList.remove("negative", "warning");
    displayArea.textContent = m === "clock" ? systemDate().toLocaleTimeString("fr-FR") : formatMMSS(0);
  }

  // 6. UI — badge, boutons, panneaux
  const isClock     = m === "clock";
  const isChrono    = m === "chrono";
  const isCountdown = m === "countdown";

  if (modeBadge) modeBadge.textContent = `Mode : ${isClock ? "Horloge" : isChrono ? "Chrono" : "Décompte"}`;

  // Mettre à jour l'état visuel des boutons de mode (utile quand le mode change
  // depuis la télécommande : la sélection suit maintenant).
  document.querySelectorAll(".mode-btn").forEach(x => x.classList.toggle("active", x.dataset.mode === m));

  if (addPartBox)    addPartBox.style.display    = isCountdown ? "" : "none";
  if (startPauseBtn) startPauseBtn.style.display = isClock     ? "none" : "";
  if (resetBtn)      resetBtn.style.display      = isClock     ? "none" : "";
  if (btnExportCSV)  btnExportCSV.style.display  = isCountdown ? "" : "none";
  if (startPauseBtn) startPauseBtn.textContent   = "▶ Démarrer";

  // Griser la liste de parties en mode horloge ou chrono
  if (partsList) {
    partsList.style.opacity        = isCountdown ? "1"      : "0.35";
    partsList.style.pointerEvents  = isCountdown ? "auto"   : "none";
    partsList.style.userSelect     = isCountdown ? "auto"   : "none";
  }

  // Groupes sliders/options countdown uniquement
  ["nameSizeGroup","hourSizeGroup","projColorGroup","showPartNameGroup","showClockProjGroup"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = isCountdown ? "" : "none";
  });

  // 7. Restaurer les settings du nouveau mode
  restoreModeSettings(m);

  // 8. Démarrer l'horloge si mode clock
  if (isClock) startClockInterval();

  // 9. Envoyer un payload de reset au projector
  //    showClock et showPartName forcés à false, negative/warning false
  const resetPayload = {
    mode: m,
    displayText: displayArea ? displayArea.textContent : "00:00",
    parts,
    activePartId: null,
    showClock: false,
    showPartName: false,
    projColor: projColorInput?.value || DEFAULT_ACCENT,
    negative: false,
    warning: false,
    ...sliderSizes()
  };
  try {
    if (g && typeof g.sendProjectorUpdate === "function") g.sendProjectorUpdate(resetPayload);
  } catch (e) {}

  updatePreview();
  broadcastState();
}

/* ══════════════════════════════════════════
   START / PAUSE
═══════════════════════════════════════════ */
if (startPauseBtn) {
  startPauseBtn.addEventListener("click", () => {
    if (mode === "chrono") {
      if (!chronoTimer) {
        const startAt = Date.now() - chronoElapsed;
        let broadcastTick = 0;
        chronoTimer = setInterval(() => {
          chronoElapsed = Date.now() - startAt;
          if (displayArea) displayArea.textContent = formatMMSS(chronoElapsed);
          updatePreview();
          broadcastState();
        }, 200);
        startPauseBtn.textContent = "⏸️ Pause";
      } else {
        clearInterval(chronoTimer); chronoTimer = null;
        startPauseBtn.textContent = "▶ Démarrer";
      }
      broadcastState();
    } else if (mode === "countdown") {
      if (!activePartId) return;
      const p = parts.find(x => x.id === activePartId);
      if (!p) return;
      if (!p.running) _startPart(p); else _pausePart(p);
    }
  });
}

/* ── Helpers play/pause ── */
function _startPart(p) {
  if (!p || p.running) return;
  p.running    = true;
  p.startTime  = Date.now();
  activePartId = p.id;

  let broadcastTick = 0;
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = setInterval(() => {
    const elapsed = Date.now() - p.startTime;
    const rem = (p.plannedSeconds * 1000) - (p.accumulated || 0) - elapsed;
    if (displayArea) {
      if (rem <= 0) {
        displayArea.textContent = formatMMSS(Math.abs(rem), true);
        displayArea.classList.add("negative"); displayArea.classList.remove("warning");
      } else if (rem <= 60000) {
        displayArea.textContent = formatMMSS(rem);
        displayArea.classList.add("warning"); displayArea.classList.remove("negative");
      } else {
        displayArea.textContent = formatMMSS(rem);
        displayArea.classList.remove("negative", "warning");
      }
    }
    updatePreview();
    updatePartsList();
    // Broadcaster à chaque tick pour que la télécommande soit fluide
    broadcastState();
  }, 200);

  if (startPauseBtn) startPauseBtn.textContent = "⏸️ Pause";
  renderParts(); updatePreview(); broadcastState();
}

function _pausePart(p) {
  if (!p || !p.running) return;
  const sessionMs = stopPart(p);
  if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  if (startPauseBtn) startPauseBtn.textContent = "▶ Démarrer";
  saveHistoryRow(p, sessionMs);
  updatePartsList(); renderParts(); updatePreview(); broadcastState();
}

/* ══════════════════════════════════════════
   RESET GLOBAL
═══════════════════════════════════════════ */
if (resetBtn) {
  resetBtn.addEventListener("click", async () => {
    if (mode === "chrono") {
      if (chronoTimer) { clearInterval(chronoTimer); chronoTimer = null; }
      chronoElapsed = 0;
      if (displayArea) { displayArea.classList.remove("negative","warning"); displayArea.textContent = formatMMSS(0); }
      if (startPauseBtn) startPauseBtn.textContent = "▶ Démarrer";
      updatePreview(); broadcastState();
    } else if (mode === "countdown") {
      for (const p of parts) {
        if (p.running && p.startTime) { const ms = stopPart(p); await saveHistoryRow(p, ms); }
        p.accumulated = 0; p.overrunSeconds = 0; p.running = false; p.startTime = null;
      }
      activePartId = null;
      if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
      if (displayArea) { displayArea.classList.remove("negative","warning"); displayArea.textContent = formatMMSS(0); }
      if (startPauseBtn) startPauseBtn.textContent = "▶ Démarrer";
      renderParts(); updatePreview(); broadcastState();
    }
  });
}

/* ══════════════════════════════════════════
   TOGGLE PARTIE
═══════════════════════════════════════════ */
function togglePartPlay(id) {
  const p = parts.find(x => x.id === id);
  if (!p) return;
  const other = parts.find(x => x.running && x.id !== id);
  if (other) {
    const ms = stopPart(other);
    saveHistoryRow(other, ms);
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  }
  if (!p.running) _startPart(p); else _pausePart(p);
}

/* ══════════════════════════════════════════
   AJOUTER UNE PARTIE
═══════════════════════════════════════════ */
if (btnAddPart) {
  btnAddPart.addEventListener("click", () => {
    const name    = partNameInput?.value.trim() || "";
    const minutes = partMinutesInput ? parseInt(partMinutesInput.value) : NaN;
    if (!name || isNaN(minutes) || minutes <= 0) { showToast("Remplissez le nom et la durée.", "warning"); return; }
    const id   = Date.now().toString(36);
    parts.push({ id, name, plannedSeconds: minutes * 60, accumulated: 0, running: false, startTime: null, overrunSeconds: 0 });
    renderParts();
    if (partNameInput)    partNameInput.value    = "";
    if (partMinutesInput) partMinutesInput.value = "";
    broadcastState();
  });
}
// renderer.js — refonte complète v2
// PARTIE 2/2 : renderParts, updatePreview, remote, init

/* ══════════════════════════════════════════
   MODAL ÉDITION PARTIE (nom + durée)
═══════════════════════════════════════════ */
function openEditPartModal(part) {
  return new Promise(resolve => {
    let modal = document.getElementById("editPartModal");
    if (modal) modal.remove();

    modal = document.createElement("div");
    modal.id = "editPartModal";
    modal.style.cssText = `
      position:fixed; inset:0; z-index:9998;
      display:flex; align-items:center; justify-content:center;
      background:rgba(0,0,0,0.45);
    `;

    const isActive   = part.id === activePartId;
    const currentMin = Math.floor((part.plannedSeconds || 0) / 60);
    let currentRemMs = (part.plannedSeconds * 1000) - (part.accumulated || 0);
    if (part.running && part.startTime) currentRemMs -= (Date.now() - part.startTime);
    const remainingMin = Math.max(0, Math.floor(currentRemMs / 60000));

    modal.innerHTML = `
      <div style="background:#1e1e2e;color:#f1f5f9;padding:24px;border-radius:12px;width:320px;
        box-shadow:0 8px 24px rgba(0,0,0,0.5);border:1px solid rgba(255,255,255,0.1);">
        <h3 style="margin:0 0 18px;font-size:16px;font-weight:700;">✏️ Modifier la partie</h3>
        <label style="font-size:12px;color:#94a3b8;display:block;margin-bottom:4px;">Nom</label>
        <input id="editPartName" type="text" value="${escapeHtml(part.name)}" style="
          width:100%;padding:8px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.15);
          background:#0f172a;color:#f1f5f9;font-size:14px;box-sizing:border-box;margin-bottom:14px;"/>
        <label style="font-size:12px;color:#94a3b8;display:block;margin-bottom:4px;">Durée planifiée (minutes)</label>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
          <button id="editPartMinus" style="width:32px;height:32px;border-radius:6px;border:none;
            background:#334155;color:#f1f5f9;font-size:18px;cursor:pointer;flex-shrink:0;">−</button>
          <input id="editPartMinutes" type="number" min="0" value="${currentMin}" style="
            flex:1;padding:8px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.15);
            background:#0f172a;color:#f1f5f9;font-size:14px;text-align:center;box-sizing:border-box;"/>
          <button id="editPartPlus" style="width:32px;height:32px;border-radius:6px;border:none;
            background:#334155;color:#f1f5f9;font-size:18px;cursor:pointer;flex-shrink:0;">+</button>
        </div>
        ${isActive ? `<div style="font-size:11px;color:#64748b;margin-bottom:14px;padding:6px 8px;
          background:rgba(255,255,255,0.04);border-radius:4px;">
          ⏱ Temps restant : <b style="color:#94a3b8;">${remainingMin} min</b> — modification immédiate</div>` : ""}
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
          <button id="editPartCancel" style="padding:8px 16px;border-radius:6px;
            border:1px solid rgba(255,255,255,0.15);background:transparent;color:#94a3b8;cursor:pointer;font-size:13px;">Annuler</button>
          <button id="editPartOk" style="padding:8px 18px;border-radius:6px;border:none;
            background:#ae2535;color:white;cursor:pointer;font-size:13px;font-weight:600;">Valider</button>
        </div>
      </div>`;

    document.body.appendChild(modal);
    const nameInput = modal.querySelector("#editPartName");
    const minInput  = modal.querySelector("#editPartMinutes");
    modal.querySelector("#editPartMinus").onclick = () => { const v=parseInt(minInput.value)||0; if(v>0) minInput.value=v-1; };
    modal.querySelector("#editPartPlus").onclick  = () => { minInput.value=(parseInt(minInput.value)||0)+1; };
    nameInput.focus(); nameInput.select();

    function cleanup() { modal.remove(); }
    function confirm_() {
      const newName    = nameInput.value.trim() || part.name;
      const newMinutes = Math.max(0, parseInt(minInput.value)||0);
      cleanup(); resolve({ name: newName, minutes: newMinutes });
    }
    modal.querySelector("#editPartCancel").onclick = () => { cleanup(); resolve(null); };
    modal.querySelector("#editPartOk").onclick     = confirm_;
    modal.addEventListener("keydown", e => { if(e.key==="Enter") confirm_(); if(e.key==="Escape"){cleanup();resolve(null);} });
    modal.addEventListener("click",   e => { if(e.target===modal){cleanup();resolve(null);} });
  });
}

/* ══════════════════════════════════════════
   RENDER PARTS LIST
═══════════════════════════════════════════ */
function renderParts() {
  if (!partsList) return;
  partsList.innerHTML = "";

  /* Barre save/open */
  const controlBox = document.createElement("div");
  controlBox.style.cssText = "display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap;";

  const saveListBtn = document.createElement("button");
  saveListBtn.textContent = "💾 Enregistrer liste";
  saveListBtn.onclick = async () => {
    try {
      if (!g || typeof g.saveProgramAs !== "function") { showToast("Sauvegarde non disponible.","error"); return; }
      const res = await g.saveProgramAs({ data: { parts, meta: { savedAt: new Date().toISOString() } } });
      if (res?.success) showToast("Liste enregistrée.","success");
      else if (!res?.canceled) showToast("Erreur sauvegarde.","error");
    } catch (e) { showToast("Erreur sauvegarde.","error"); }
  };

  const openListBtn = document.createElement("button");
  openListBtn.textContent = "📂 Ouvrir liste";
  openListBtn.onclick = async () => {
    try {
      const loaded = await g.openProgramFile();
      if (!loaded?.success) return;
      if (!Array.isArray(loaded.data?.parts)) { showToast("Fichier invalide.","error"); return; }
      parts = loaded.data.parts.map((p,i) => ({
        id: p.id||`loaded_${i}`, name: p.name||p.title||`Partie ${i+1}`,
        plannedSeconds: p.plannedSeconds||p.planned||60,
        accumulated:0, running:false, startTime:null, overrunSeconds:0
      }));
      renderParts(); updatePreview();
      showToast("Programme chargé.","success"); broadcastState();
    } catch (e) { showToast("Erreur ouverture.","error"); }
  };

  controlBox.appendChild(saveListBtn);
  controlBox.appendChild(openListBtn);
  partsList.appendChild(controlBox);

  /* Parties */
  parts.forEach(p => {
    const isActive  = p.id === activePartId;
    const isRunning = p.running;
    const el = document.createElement("div");
    el.className = "part" + (isActive ? " part--active" : "");
    el.dataset.partId = p.id;
    el.style.cssText = `
      display:flex;justify-content:space-between;align-items:center;
      padding:10px 12px;border-radius:8px;margin-bottom:6px;
      background:${isActive?"rgba(174,37,53,0.12)":"rgba(255,255,255,0.04)"};
      border:1.5px solid ${isActive?"#ae2535":"rgba(255,255,255,0.08)"};
      transition:background 200ms,border-color 200ms;
    `;
    el.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;">
        <div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.name)}</div>
        <div class="part-meta" style="font-size:12px;color:#888;">${Math.floor((p.plannedSeconds||0)/60)} min</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;flex-shrink:0;">
        <div style="display:flex;gap:5px;">
          <button data-id="${p.id}" class="play"  title="${isRunning?"Pause":"Démarrer"}">${isRunning?"⏸️":"▶"}</button>
          <button data-id="${p.id}" class="reset" title="Réinitialiser">⟲</button>
          <button data-id="${p.id}" class="edit"  title="Modifier">✏️</button>
          <button data-id="${p.id}" class="delete" title="Supprimer">🗑️</button>
        </div>
        <div style="display:flex;gap:5px;">
          <button data-id="${p.id}" class="up"   title="Monter">⬆️</button>
          <button data-id="${p.id}" class="down" title="Descendre">⬇️</button>
        </div>
      </div>`;
    partsList.appendChild(el);
  });

  partsList.querySelectorAll(".play").forEach(btn   => btn.addEventListener("click", () => togglePartPlay(btn.dataset.id)));

  partsList.querySelectorAll(".reset").forEach(btn => btn.addEventListener("click", async () => {
    const p = parts.find(x => x.id === btn.dataset.id); if (!p) return;
    const wasActive = activePartId === p.id;
    // Sauver la session si la partie tournait
    if (p.running && p.startTime) { const ms = stopPart(p); await saveHistoryRow(p, ms); }
    // Réinitialiser la partie à son temps PROGRAMMÉ
    p.accumulated = 0; p.overrunSeconds = 0; p.running = false; p.startTime = null;
    // Arrêter le timer et remettre l'affichage au temps programmé.
    // On garde la partie sélectionnée (à l'arrêt) : ▶ la relance depuis le plein temps.
    if (countdownTimer && wasActive) { clearInterval(countdownTimer); countdownTimer = null; }
    if (wasActive) {
      activePartId = p.id;
      if (startPauseBtn) startPauseBtn.textContent = "▶ Démarrer";
      if (displayArea) {
        displayArea.classList.remove("negative", "warning");
        displayArea.textContent = formatMMSS((p.plannedSeconds || 0) * 1000);
      }
    }
    updatePartsList(); renderParts(); updatePreview(); broadcastState();
  }));

  partsList.querySelectorAll(".edit").forEach(btn => btn.addEventListener("click", async () => {
    const p = parts.find(x => x.id === btn.dataset.id); if (!p) return;
    const result = await openEditPartModal(p); if (result===null) return;
    const { name: newName, minutes: newMinutes } = result;
    const newSeconds = newMinutes * 60;
    const isAct = p.id === activePartId;
    p.name = newName || p.name;
    if (newSeconds !== p.plannedSeconds) {
      p.plannedSeconds = newSeconds;
      if (isAct && displayArea) {
        if (p.running && p.startTime) {
          const rem = (newSeconds*1000)-(p.accumulated||0)-(Date.now()-p.startTime);
          if (rem<=0) { displayArea.textContent=formatMMSS(Math.abs(rem),true); displayArea.classList.add("negative"); displayArea.classList.remove("warning"); }
          else { displayArea.textContent=formatMMSS(rem); displayArea.classList.remove("negative"); if(rem<=60000) displayArea.classList.add("warning"); else displayArea.classList.remove("warning"); }
        } else {
          const rem=(newSeconds*1000)-(p.accumulated||0);
          displayArea.textContent=formatMMSS(Math.max(0,rem)); displayArea.classList.remove("negative","warning");
        }
      }
    }
    updatePartsList(); renderParts(); updatePreview(); broadcastState();
  }));

  partsList.querySelectorAll(".delete").forEach(btn => btn.addEventListener("click", async () => {
    if (!confirm("Supprimer cette partie ?")) return;
    const id=btn.dataset.id; const p=parts.find(x=>x.id===id);
    if (p?.running&&p.startTime) { const ms=stopPart(p); await saveHistoryRow(p,ms); }
    parts=parts.filter(x=>x.id!==id);
    if (activePartId===id) { activePartId=null; if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null;} if(displayArea){displayArea.classList.remove("negative","warning");displayArea.textContent=formatMMSS(0);} }
    renderParts(); updatePreview(); broadcastState();
  }));

  partsList.querySelectorAll(".up").forEach(btn => btn.addEventListener("click", () => {
    const idx=parts.findIndex(x=>x.id===btn.dataset.id); if(idx<=0) return;
    const [item]=parts.splice(idx,1); parts.splice(idx-1,0,item); renderParts(); broadcastState();
  }));
  partsList.querySelectorAll(".down").forEach(btn => btn.addEventListener("click", () => {
    const idx=parts.findIndex(x=>x.id===btn.dataset.id); if(idx===-1||idx>=parts.length-1) return;
    const [item]=parts.splice(idx,1); parts.splice(idx+1,0,item); renderParts(); broadcastState();
  }));

  // Appliquer le grisage selon le mode courant
  partsList.style.opacity       = mode === "countdown" ? "1"    : "0.35";
  partsList.style.pointerEvents = mode === "countdown" ? "auto" : "none";
}

/* ── Mise à jour légère des metas ── */
function updatePartsList() {
  if (!partsList) return;
  parts.forEach(p => {
    const el   = partsList.querySelector(`[data-part-id="${p.id}"]`); if (!el) return;
    const meta = el.querySelector(".part-meta");
    if (meta) {
      if (p.id === activePartId) {
        let rem=(p.plannedSeconds*1000)-(p.accumulated||0);
        if (p.running&&p.startTime) rem-=(Date.now()-p.startTime);
        if (rem<=0) { meta.textContent=`Dépassement ${formatMMSS(Math.abs(rem),true)}`; meta.style.color="#ff2020"; }
        else if (rem<=60000) { const s=Math.ceil(rem/1000); meta.textContent=`${s}s restante${s>1?"s":""}`; meta.style.color="#b85c00"; }
        else { const m=Math.ceil(rem/60000); meta.textContent=`${m} min restante${m>1?"s":""}`; meta.style.color="#888"; }
      } else { meta.textContent=`${Math.floor((p.plannedSeconds||0)/60)} min`; meta.style.color="#888"; }
    }
    const playBtn=el.querySelector(".play"); if(playBtn) playBtn.textContent=p.running?"⏸️":"▶";
  });
}

/* ══════════════════════════════════════════
   UPDATE PREVIEW & PROJECTOR
═══════════════════════════════════════════ */
function updatePreview() { pushState(); }

/* ── Aperçu : une vraie miniature du projecteur ──
   Même page (projector.html), rendue à la taille réelle de l'écran choisi puis réduite.
   L'aperçu et l'écran ne peuvent donc pas être différents. */
let previewFrame = null;
let previewReady = false;
let previewState = null;

function layoutPreview() {
  const { width, height } = selectedDisplay?.size || { width: 1920, height: 1080 };
  miniPreview.style.aspectRatio = `${width} / ${height}`;
  miniPreview.style.width       = `min(100%, 720px, ${52 * width / height}vh)`; // hauteur limitée (4:3, écran vertical)
  previewFrame.style.width     = `${width}px`;
  previewFrame.style.height    = `${height}px`;
  previewFrame.style.transform = `scale(${miniPreview.clientWidth / width})`;
}

function sendPreview() {
  if (previewReady && previewState) previewFrame.contentWindow.postMessage({ type: "preview", payload: previewState }, "*");
}

function renderPreview(state) {
  if (!miniPreview) return;
  if (!previewFrame) {
    previewFrame = document.createElement("iframe");
    previewFrame.title = "Aperçu de la projection";
    previewFrame.tabIndex = -1;
    previewFrame.addEventListener("load", () => { previewReady = true; sendPreview(); });
    // App compilée : .vite/renderer/main_window/index.html ; développement : racine du serveur Vite
    previewFrame.src = location.protocol === "file:" ? "../../../projector.html" : "/projector.html";
    miniPreview.replaceChildren(previewFrame);
    new ResizeObserver(layoutPreview).observe(miniPreview);
  }
  previewState = state;
  layoutPreview();
  sendPreview();
}

/* ══════════════════════════════════════════
   DISPLAY SELECTOR
═══════════════════════════════════════════ */
if (displaySelector) {
  displaySelector.addEventListener("change", () => {
    const selVal=displaySelector.value; if(!selVal) return;
    const target=displaysCache.find(d=>String(d.id)===String(selVal));
    if (target) {
      selectedDisplay=target;
      updatePreview();
    }
  });
}

// Actualiser la liste des écrans automatiquement quand on branche/débranche un écran
if (g && typeof g.onDisplaysChanged === "function") {
  g.onDisplaysChanged(async () => {
    await refreshDisplays();
    updatePreview(); // l'aperçu prend aussitôt le format du nouvel écran
    showToast("Liste des écrans mise à jour.", "info");
  });
}

if (btnOpenProjector) {
  btnOpenProjector.addEventListener("click", async () => {
    const displayId=displaySelector?.value?parseInt(displaySelector.value):null;
    const opts={...buildState(),displayId};
    try {
      const res=await g.openProjector(opts);
      if (res?.action==="opened") { btnOpenProjector.textContent="❌ Fermer projection"; btnOpenProjector.classList.add("active-proj"); }
      else if (res?.action==="closed") { btnOpenProjector.textContent="🖥️ Projeter"; btnOpenProjector.classList.remove("active-proj"); }
    } catch(e) { console.warn("openProjector failed:",e); }
  });
  (async()=>{
    try { if(!g||typeof g.isProjectorOpen!=="function") return; const res=await g.isProjectorOpen(); if(res?.open){btnOpenProjector.textContent="❌ Fermer projection";btnOpenProjector.classList.add("active-proj");} } catch(e){}
  })();
}

/* ══════════════════════════════════════════
   INPUTS
═══════════════════════════════════════════ */
[textSize, hourSize, nameSize, scaleTarget].forEach(el => { if(el) el.addEventListener("input", ()=>updatePreview()); });
if (showClockProj)    showClockProj.addEventListener("change",  ()=>{ if(showClockProj.checked) startClockInterval(); else stopClockInterval(); updatePreview(); });
if (projColorInput)   projColorInput.addEventListener("input",  ()=>updatePreview());
if (projFontInput)    projFontInput.addEventListener("change", ()=>updatePreview());
if (showPartNameInput) showPartNameInput.addEventListener("change", ()=>updatePreview());

/* ══════════════════════════════════════════
   APPAREILS CONNECTÉS (télécommandes)
═══════════════════════════════════════════ */
const devicesList  = document.getElementById("devicesList");
const devicesCount = document.getElementById("devicesCount");

function deviceName(userAgent) {
  const known = [["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["Mac", /Macintosh/], ["Linux", /Linux/]];
  return known.find(([, pattern]) => pattern.test(userAgent || ""))?.[0] || "Appareil";
}

function renderDevices(list) {
  if (!devicesList) return;
  const clients = Array.isArray(list) ? list : [];
  if (devicesCount) devicesCount.textContent = String(clients.length);

  if (clients.length === 0) {
    devicesList.innerHTML =
      `<div class="devices-empty" style="font-size:13px;color:var(--muted);">Aucun appareil connecté.</div>`;
    return;
  }

  devicesList.innerHTML = "";
  clients.forEach(c => {
    const internet = c.origin === "internet";
    const details = [deviceName(c.userAgent), internet ? "" : c.ip].filter(Boolean).join(" · ");
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px;border:1px solid #e7e7e7;border-radius:8px;";
    row.innerHTML = `
      <span style="font-size:18px;">${internet ? "🌐" : "📶"}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-weight:600;font-size:13px;">${internet ? "Internet" : "Réseau local"}</div>
        <div style="font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(details)}</div>
      </div>
      <button data-kick="${escapeHtml(c.id)}" title="Déconnecter cet appareil"
        style="padding:4px 10px;border:none;border-radius:6px;background:#ae2535;color:#fff;cursor:pointer;font-size:12px;">Supprimer</button>
    `;
    devicesList.appendChild(row);
  });

  devicesList.querySelectorAll("[data-kick]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-kick");
      if (id && g && typeof g.kickClient === "function") {
        g.kickClient(id);
        showToast("Appareil déconnecté.", "info");
      }
    });
  });
}

if (g && typeof g.onClientsUpdate === "function") {
  g.onClientsUpdate(list => renderDevices(list));
}
(async () => {
  try { if (g && typeof g.getClients === "function") renderDevices(await g.getClients()); }
  catch (e) { console.warn("getClients failed:", e); }
})();

/* ══════════════════════════════════════════
   TÉLÉCOMMANDE PAR INTERNET
═══════════════════════════════════════════ */
if (g?.internet) {
  const el = id => document.getElementById(id);
  const LABELS = {
    off: "Désactivée",
    connecting: "Connexion au relais… vérifiez Internet si cela dure",
    online: "Prête",
  };
  let current = { enabled: false, status: "off", url: null };

  const render = async info => {
    current = info;
    el("internetStatus").textContent = LABELS[info.status] || LABELS.off;
    el("internetStatus").dataset.status = info.status;
    el("internetAccess").hidden = !info.enabled;
    el("internetToggle").textContent = info.enabled ? "Désactiver" : "Activer";
    if (info.url) el("internetQr").src = await QRCode.toDataURL(info.url, { width: 360, margin: 2 });
  };

  el("internetToggle").addEventListener("click", async () => render(await g.internet.set(!current.enabled)));
  el("internetRenew").addEventListener("click", async () => {
    if (!confirm("Créer un nouveau QR code ?\n\nL'ancien ne fonctionnera plus : tous les téléphones connectés par Internet devront scanner le nouveau.")) return;
    await render(await g.internet.renew());
    showToast("Nouveau QR code prêt.", "success");
  });
  el("internetCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(current.url); showToast("Lien copié.", "success"); }
    catch (e) { showToast("Copie impossible.", "error"); }
  });
  g.internet.onUpdate(render);
  g.internet.get().then(render).catch(e => console.warn("internet:", e));
}

/* ══════════════════════════════════════════
   MODE SOMBRE (préférence mémorisée)
═══════════════════════════════════════════ */
const btnDarkMode = document.getElementById("btnDarkMode");
function applyDarkMode(on) {
  document.body.classList.toggle("dark", on);
  if (btnDarkMode) btnDarkMode.textContent = on ? "☀️" : "🌙";
  updatePreview(); // la preview suit le thème
}
try { applyDarkMode(localStorage.getItem("gml-dark") === "1"); } catch (e) {}
if (btnDarkMode) {
  btnDarkMode.addEventListener("click", () => {
    const on = !document.body.classList.contains("dark");
    applyDarkMode(on);
    try { localStorage.setItem("gml-dark", on ? "1" : "0"); } catch (e) {}
  });
}

/* ══════════════════════════════════════════
   EXPORT CSV
═══════════════════════════════════════════ */
if (btnExportCSV) {
  btnExportCSV.addEventListener("click", async () => {
    try {
      const historyRes=await g.getHistory(); if(!historyRes?.success){showToast("Erreur lecture historique.","error");return;}
      const allRows=[];
      for (const h of historyRes.history) {
        try {
          const content=await g.readHistoryFile(h.path);
          const lines=content.content.split("\n").map(l=>l.trim()).filter(Boolean);
          for (let i=1;i<lines.length;i++) {
            const cols=csvSplitLine(lines[i]); if(!cols||cols.length<5) continue;
            allRows.push({date:cols[0],part:cols[1],planned:parseInt(cols[2])||0,real:parseInt(cols[3])||0,overrun:parseInt(cols[4])||0});
          }
        } catch(e){}
      }
      if (allRows.length===0){showToast("Aucune donnée à exporter.","warning");return;}
      const now=systemDate(); const pad=n=>String(n).padStart(2,"0");
      const defaultName=`historique_${pad(now.getDate())}-${pad(now.getMonth()+1)}-${now.getFullYear()}_${pad(now.getHours())}h${pad(now.getMinutes())}.csv`;
      const res=await g.saveHistoryAs({rows:allRows,defaultName});
      if (res?.success) showToast(`Historique exporté (${allRows.length} entrées).`,"success");
      else if (!res?.canceled) showToast("Erreur enregistrement.","error");
    } catch(e){showToast("Erreur export.","error");}
  });
}

/* ══════════════════════════════════════════
   EXPORT PDF (durées en minutes)
═══════════════════════════════════════════ */
function buildHistoryPdfHtml(rows) {
  const min = sec => (sec / 60).toFixed(1);
  let tPlanned = 0, tReal = 0, tOverrun = 0;
  const trs = rows.map(r => {
    tPlanned += r.planned; tReal += r.real; tOverrun += r.overrun;
    return `<tr>
      <td>${escapeHtml(r.date)}</td>
      <td>${escapeHtml(r.part)}</td>
      <td class="num">${min(r.planned)}</td>
      <td class="num">${min(r.real)}</td>
      <td class="num ${r.overrun > 0 ? 'over' : ''}">${min(r.overrun)}</td>
    </tr>`;
  }).join("");
  const now = systemDate().toLocaleString("fr-FR");
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><style>
    body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;}
    h1{font-size:20px;margin:0 0 4px;}
    .sub{color:#666;font-size:12px;margin-bottom:16px;}
    table{width:100%;border-collapse:collapse;font-size:12px;}
    th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;}
    th{background:#f3f4f6;}
    .num{text-align:right;font-variant-numeric:tabular-nums;}
    .over{color:#c0392b;font-weight:bold;}
    tfoot td{font-weight:bold;border-top:2px solid #333;}
  </style></head><body>
    <h1>Historique GML Chrono</h1>
    <div class="sub">Durées en minutes — généré le ${escapeHtml(now)} — ${rows.length} entrées</div>
    <table>
      <thead><tr><th>Date</th><th>Partie</th><th class="num">Défini (min)</th><th class="num">Utilisé (min)</th><th class="num">Dépassement (min)</th></tr></thead>
      <tbody>${trs}</tbody>
      <tfoot><tr><td colspan="2">Total</td><td class="num">${min(tPlanned)}</td><td class="num">${min(tReal)}</td><td class="num">${min(tOverrun)}</td></tr></tfoot>
    </table>
  </body></html>`;
}

if (btnExportPDF) {
  btnExportPDF.addEventListener("click", async () => {
    try {
      const historyRes = await g.getHistory();
      if (!historyRes?.success) { showToast("Erreur historique.", "error"); return; }
      const allRows = [];
      for (const h of historyRes.history) {
        try {
          const content = await g.readHistoryFile(h.path);
          const lines = content.content.split("\n").map(l => l.trim()).filter(Boolean);
          for (let i = 1; i < lines.length; i++) {
            const cols = csvSplitLine(lines[i]); if (!cols || cols.length < 5) continue;
            allRows.push({ date: cols[0], part: cols[1], planned: parseInt(cols[2]) || 0, real: parseInt(cols[3]) || 0, overrun: parseInt(cols[4]) || 0 });
          }
        } catch (e) {}
      }
      if (allRows.length === 0) { showToast("Aucune donnée à exporter.", "warning"); return; }

      const now = systemDate(); const pad = n => String(n).padStart(2, "0");
      const defaultName = `historique_${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}_${pad(now.getHours())}h${pad(now.getMinutes())}.pdf`;
      const res = await g.saveHistoryPdf({ html: buildHistoryPdfHtml(allRows), defaultName });
      if (res?.success) showToast(`Historique PDF exporté (${allRows.length} entrées).`, "success");
      else if (!res?.canceled) showToast("Erreur enregistrement PDF.", "error");
    } catch (e) { showToast("Erreur export PDF.", "error"); }
  });
}

/* ══════════════════════════════════════════
   MODAL HISTORIQUE
═══════════════════════════════════════════ */
if (btnHistory) {
  btnHistory.addEventListener("click", async () => {
    try {
      const res=await g.getHistory(); if(!res?.success){showToast("Erreur historique.","error");return;}
      historyList.innerHTML=""; historyList.style.maxHeight="60vh"; historyList.style.overflowY="auto";

      for (const h of res.history) {
        let rows=[];
        try {
          const content=await g.readHistoryFile(h.path);
          const lines=content.content.split("\n").map(l=>l.trim()).filter(Boolean);
          for (let i=1;i<lines.length;i++) {
            const cols=csvSplitLine(lines[i]); if(!cols||cols.length<5) continue;
            rows.push({date:cols[0],part:cols[1],planned:parseInt(cols[2])||0,real:parseInt(cols[3])||0,overrun:parseInt(cols[4])||0});
          }
        } catch(e){}

        const container=document.createElement("div"); container.style.padding="8px 0 12px";
        const title=document.createElement("div");
        title.innerHTML=`<b>${escapeHtml(h.date)}</b> <small style="color:#888;">${escapeHtml(h.file)}</small>`;
        container.appendChild(title);

        if (rows.length>0) {
          const table=document.createElement("table");
          table.style.cssText="width:100%;border-collapse:collapse;margin-top:6px;font-size:12px;";
          table.innerHTML=`<thead><tr style="color:#aaa;border-bottom:1px solid #333;">
            <th style="text-align:left;padding:5px 8px;">Date</th>
            <th style="text-align:left;padding:5px 8px;">Partie</th>
            <th style="text-align:right;padding:5px 8px;">Défini (min)</th>
            <th style="text-align:right;padding:5px 8px;">Utilisé (min)</th>
            <th style="text-align:right;padding:5px 8px;">Dépassement (min)</th>
          </tr></thead>`;
          rows.forEach(r => {
            const tr=document.createElement("tr");
            tr.style.borderBottom="1px solid rgba(255,255,255,0.04)";
            tr.innerHTML=`
              <td style="padding:5px 8px;color:#888;font-size:11px;">${escapeHtml(r.date)}</td>
              <td style="padding:5px 8px;">${escapeHtml(r.part)}</td>
              <td style="padding:5px 8px;text-align:right;">${(r.planned/60).toFixed(1)}</td>
              <td style="padding:5px 8px;text-align:right;">${(r.real/60).toFixed(1)}</td>
              <td style="padding:5px 8px;text-align:right;color:${r.overrun>0?"#ff6b6b":"#aaa"};">${(r.overrun/60).toFixed(1)}</td>`;
            table.appendChild(tr);
          });
          container.appendChild(table);
        } else {
          const none=document.createElement("div"); none.textContent="(aucun détail)"; none.style.cssText="opacity:0.5;font-size:12px;padding:4px 0;"; container.appendChild(none);
        }

        const dl=document.createElement("a"); dl.href="#"; dl.textContent="Supprimer";
        dl.style.cssText="font-size:12px;color:#ef4444;margin-top:4px;display:inline-block;";
        dl.onclick=async ev=>{ ev.preventDefault(); if(!confirm("Supprimer ?")) return; const r=await g.deleteHistoryFile(h.path); if(r?.success){showToast("Supprimé.","success");container.remove();}else showToast("Erreur.","error"); };
        container.appendChild(dl);
        historyList.appendChild(container);
      }

      const clearBtn=document.createElement("button"); clearBtn.textContent="🗑️ Vider tout l'historique"; clearBtn.style.marginTop="12px";
      clearBtn.onclick=async()=>{ if(!confirm("Vider tout ?")) return; const r=await g.clearHistory(); if(r?.success){historyList.innerHTML="";showToast("Historique vidé.","success");}else showToast("Erreur.","error"); };
      historyList.appendChild(clearBtn);
      historyModal.style.display="flex";
    } catch(e){ showToast("Erreur historique.","error"); }
  });
  if (closeHistory) closeHistory.addEventListener("click", ()=>{ historyModal.style.display="none"; });
}

/* ══════════════════════════════════════════
   SERVER INFO
═══════════════════════════════════════════ */
function showServerInfo(info) {
  let footer=document.getElementById("serverInfo");
  if (!footer) { footer=document.createElement("div"); footer.id="serverInfo"; footer.style.cssText="padding:20px 12px;width:100%;display:flex;align-items:center;justify-content:center;box-sizing:border-box;margin-top:24px;"; (miniPreview?.parentElement||document.body).appendChild(footer); }
  if (!info?.ip&&!info?.url){footer.style.display="none";return;}
  footer.style.display="flex";
  const url=info.controlUrl||info.url||(info.ip?`http://${info.ip}:${info.port}/`:"");
  footer.innerHTML=`<div style="display:flex;align-items:center;gap:24px;background:linear-gradient(135deg,#667eea,#764ba2);padding:20px 28px;border-radius:16px;box-shadow:0 8px 24px rgba(102,126,234,0.3);width:100%;max-width:700px;margin:0 auto;box-sizing:border-box;">
    <div style="background:white;padding:12px;border-radius:12px;flex-shrink:0;"><img id="__localQr" alt="QR" src="" style="width:140px;height:140px;display:block;"/></div>
    <div style="flex:1;color:white;display:flex;flex-direction:column;gap:12px;">
      <div style="font-size:22px;font-weight:700;display:flex;align-items:center;gap:10px;"><span style="font-size:28px;">📱</span> Télécommande locale</div>
      <div style="font-size:14px;opacity:0.9;">Avec un téléphone sur le même Wi-Fi que ce PC : scannez le QR code ou ouvrez l'adresse</div>
      <a href="${escapeHtml(url)}" target="_blank" style="color:white;text-decoration:none;font-family:'Courier New',monospace;font-size:15px;font-weight:600;background:rgba(255,255,255,0.2);padding:8px 16px;border-radius:8px;border:2px solid rgba(255,255,255,0.3);display:inline-block;">${escapeHtml(url)}</a>
    </div></div>`;

  // Générer le QR LOCALEMENT (sans internet) ; repli sur un service en ligne si échec.
  const qrImg = footer.querySelector('#__localQr');
  if (qrImg) {
    if (info.qrDataUrl) {
      qrImg.src = info.qrDataUrl;
    } else {
      QRCode.toDataURL(url, { width: 140, margin: 1 })
        .then(d => { qrImg.src = d; })
        .catch(() => { qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(url)}`; });
    }
  }
}
if (g&&typeof g.onServerInfo==="function") g.onServerInfo(info=>{try{showServerInfo(info);}catch(e){}});
// Récupérer l'info serveur au chargement (si le serveur a démarré avant la page)
if (g&&typeof g.getServerInfo==="function") {
  g.getServerInfo().then(info=>{ if(info) try{showServerInfo(info);}catch(e){} }).catch(()=>{});
}

/* ══════════════════════════════════════════
   REMOTE CONTROL
═══════════════════════════════════════════ */
if (g&&typeof g.onRemoteCommand==="function") {
  g.onRemoteCommand(async cmd=>{
    try {
      if (!cmd?.cmd) return;
      switch(cmd.cmd) {
        case "get-state": broadcastState(); break;
        case "add-part": { const id=Date.now().toString(36); parts.push({id,name:cmd.name||"Partie",plannedSeconds:(parseInt(cmd.minutes)||1)*60,accumulated:0,running:false,startTime:null,overrunSeconds:0}); renderParts();updatePreview();broadcastState(); break; }
        case "mode": if(cmd.mode) setMode(cmd.mode); break;
        case "start": cmd.id?togglePartPlay(cmd.id):startPauseBtn?.click(); break;
        case "pause": if(startPauseBtn?.textContent.includes("Pause")) startPauseBtn.click(); break;
        case "toggle": if(cmd.id) togglePartPlay(cmd.id); break;
        case "reset":
          if (cmd.id) {
            const p=parts.find(x=>x.id===cmd.id); if(!p) break;
            if(p.running&&p.startTime){const ms=stopPart(p);await saveHistoryRow(p,ms);}
            p.accumulated=0;p.overrunSeconds=0;p.running=false;p.startTime=null;
            if(activePartId===p.id){activePartId=null;if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null;}if(displayArea){displayArea.classList.remove("negative","warning");displayArea.textContent=formatMMSS(p.plannedSeconds*1000);}}
            updatePartsList();renderParts();updatePreview();broadcastState();
          } else resetBtn?.click();
          break;
        case "move":
          if(cmd.id&&(cmd.dir==="up"||cmd.dir==="down")){const idx=parts.findIndex(x=>x.id===cmd.id);if(idx===-1)break;const[item]=parts.splice(idx,1);if(cmd.dir==="up")parts.splice(Math.max(0,idx-1),0,item);else parts.splice(Math.min(parts.length,idx+1),0,item);renderParts();broadcastState();}
          break;
        case "delete":
          if(cmd.id){const p=parts.find(x=>x.id===cmd.id);if(p?.running&&p.startTime){const ms=stopPart(p);await saveHistoryRow(p,ms);}parts=parts.filter(x=>x.id!==cmd.id);if(activePartId===cmd.id){activePartId=null;if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null;}}renderParts();updatePreview();broadcastState();}
          break;
        case "set-duration":
          if (cmd.id && cmd.minutes !== undefined) {
            const p = parts.find(x => x.id === cmd.id);
            if (p) {
              p.plannedSeconds = (parseInt(cmd.minutes) || 1) * 60;
              if (cmd.name && cmd.name.trim()) p.name = cmd.name.trim();
              updatePartsList(); renderParts(); updatePreview(); broadcastState();
            }
          }
          break;

        // Ajuster une taille (temps / nom / heure) depuis la télécommande
        case "adjust-size": {
          const map = { time: textSize, name: nameSize, hour: hourSize };
          const el = map[cmd.target];
          if (el) {
            let v = (parseInt(el.value) || 0) + (parseInt(cmd.delta) || 0);
            v = Math.max(0, Math.min(100, v));
            el.value = String(v);
            updatePreview(); broadcastState();
          }
          break;
        }

        // Cocher/décocher l'affichage du nom ou de l'heure (mode décompte)
        case "set-show": {
          if (cmd.target === "clock" && showClockProj) {
            showClockProj.checked = !!cmd.value;
            if (showClockProj.checked) startClockInterval(); else stopClockInterval();
          }
          if (cmd.target === "name" && showPartNameInput) {
            showPartNameInput.checked = !!cmd.value;
          }
          updatePreview(); broadcastState();
          break;
        }
      }
    } catch(e){console.error("remote cmd error:",e);}
  });
}

/* ══════════════════════════════════════════
   MENU ACTIONS
═══════════════════════════════════════════ */
if (g&&typeof g.onMenuAction==="function") {
  g.onMenuAction(async action=>{
    switch(action.action) {
      case "save-program": { const now=systemDate();const pad=n=>String(n).padStart(2,"0");const dn=`programme_${pad(now.getDate())}-${pad(now.getMonth()+1)}-${now.getFullYear()}.gml`;try{const res=await g.saveProgramAs({data:{parts,meta:{savedAt:new Date().toISOString(),version:APP_VERSION}},defaultName:dn});if(res?.success)showToast("Programme enregistré.","success");}catch(e){showToast("Erreur sauvegarde.","error");}break;}
      case "download-history": btnExportCSV?.click(); break;
      case "about": { const m=document.createElement("div");m.className="modal";m.style.display="flex";m.innerHTML=`<div class="modal-content" style="max-width:500px;text-align:center;"><h2 style="margin-top:0;">GML Chrono</h2><p style="font-size:14px;color:#666;">Version ${APP_VERSION}</p><hr style="border:none;border-top:1px solid #ddd;margin:20px 0;"><p>Application de gestion de chronomètre et décompte<br/>pour cultes et événements.</p><hr style="border:none;border-top:1px solid #ddd;margin:20px 0;"><p style="font-weight:600;">Développé par</p><p>Gamalliel Mpourou Obambi</p><p style="font-size:14px;color:#666;">gmlobambi@gmail.com</p><p style="font-size:12px;color:#999;">© 2025</p><button onclick="this.closest('.modal').remove()" style="margin-top:20px;padding:10px 30px;">Fermer</button></div>`;document.body.appendChild(m);m.addEventListener("click",e=>{if(e.target===m)m.remove();}); break; }
    }
  });
}

/* ══════════════════════════════════════════
   MISES À JOUR
   Bandeau dans la fenêtre de contrôle uniquement (jamais sur le projecteur).
═══════════════════════════════════════════ */
function renderUpdateBar(state) {
  let bar = document.getElementById("updateBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "updateBar";
    bar.className = "update-bar";
    bar.setAttribute("role", "status");
    document.querySelector(".topbar")?.after(bar);
  }
  bar.replaceChildren();

  const text = document.createElement("span");
  text.className = "update-text";
  bar.appendChild(text);
  const addButton = (label, onClick, secondary) => {
    const b = document.createElement("button");
    b.textContent = label;
    if (secondary) b.className = "secondary";
    b.addEventListener("click", onClick);
    bar.appendChild(b);
  };
  const later = () => addButton("Plus tard", () => bar.remove(), true);

  // textContent : les notes viennent d'Internet, jamais de HTML.
  text.title = state.notes || "";
  if (state.status === "available") {
    text.textContent = `GML Chrono ${state.version} est disponible (vous avez la ${APP_VERSION}).`;
    addButton("Télécharger", () => g.downloadUpdate()); later();
  } else if (state.status === "downloading") {
    text.textContent = `Téléchargement de la version ${state.version} : ${state.percent} %`;
  } else if (state.status === "ready") {
    text.textContent = `${state.message ? state.message + " " : ""}La version ${state.version} est prête à être installée.`;
    addButton("Installer", () => g.installUpdate()); later();
  } else if (state.status === "error") {
    text.textContent = state.message;
    addButton("Réessayer", () => g.downloadUpdate()); later();
  }
}
if (g && typeof g.onUpdateState === "function") g.onUpdateState(renderUpdateBar);

/* ══════════════════════════════════════════
   INIT
═══════════════════════════════════════════ */
(async function init() {
  console.log("🚀 Init renderer v2");
  setMode("clock");
  await refreshDisplays();
  renderParts();
  updatePreview();
  setTimeout(()=>broadcastState(), 1000);
})();