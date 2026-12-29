// projector.js — refonte complète v2
"use strict";

const g = window.gml;

/* Date/heure à AFFICHER : suit l'heure de Windows en continu (voir preload.js). */
function systemDate() {
  return new Date(g && typeof g.systemNow === "function" ? g.systemNow() : Date.now());
}

/* ── Éléments DOM ── */
const root     = document.getElementById("root");
const timeArea = document.getElementById("timeArea");
const nameArea = document.getElementById("nameArea");
const metaArea = document.getElementById("metaArea");

/* ── Éléments injectés ── */
let overrunMsg    = null;
let warningBanner = null;
let clockTickId   = null;

/* ── État interne ── */
let currentAccent = "#ae2535";
let currentState  = "normal"; // "normal" | "warning" | "negative"

/* ══════════════════════════════════════════
   INIT DOM
═══════════════════════════════════════════ */
function initDOM() {
  warningBanner = document.createElement("div");
  warningBanner.className = "proj-warning-banner";
  warningBanner.textContent = "⚠ Moins d'1 minute";
  root.appendChild(warningBanner);

  overrunMsg = document.createElement("div");
  overrunMsg.className = "proj-overrun-msg";
  overrunMsg.textContent = "Temps écoulé";
  root.appendChild(overrunMsg);
}

/* ══════════════════════════════════════════
   COULEUR ACCENT
   Applique uniquement si l'état n'est PAS négatif.
   En négatif, le CSS !important prend le dessus.
═══════════════════════════════════════════ */
function applyAccentColor(hex) {
  if (!hex) return;
  currentAccent = hex;
  // Toujours mettre à jour la variable — le CSS !important dans
  // .state-negative écrasera la valeur pour les éléments concernés.
  // On NE force PAS --negative-color ici, on laisse le CSS travailler.
  document.documentElement.style.setProperty("--accent", hex);
}

/* ══════════════════════════════════════════
   ÉTAT VISUEL
═══════════════════════════════════════════ */
function setState(newState) {
  if (currentState === newState) return;
  currentState = newState;
  root.classList.remove("state-normal", "state-warning", "state-negative");
  root.classList.add("state-" + newState);
}

/* ══════════════════════════════════════════
   TAILLES
   Calculées ici, d'après l'écran réel : curseurs 0–100 → pixels à 1920×1080,
   mis à l'échelle, puis réduits si le contenu ne tient pas dans l'écran.
═══════════════════════════════════════════ */
let sliders = { szTime: 60, szName: 40, szHour: 40 };

function setSizes(factor) {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080) * factor;
  const css = document.documentElement.style;
  css.setProperty("--proj-time-size", (60 + sliders.szTime * 6.4)  * scale + "px"); // 60→700px
  css.setProperty("--proj-name-size", (16 + sliders.szName * 1.84) * scale + "px"); // 16→200px
  css.setProperty("--proj-meta-size", (16 + sliders.szHour * 3.84) * scale + "px"); // 16→400px
}

/* Part de l'écran disponible / occupée : < 1 si le contenu déborde. */
function measureFit() {
  const style  = getComputedStyle(root);
  const availW = root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  // La bannière « Moins d'1 minute » est en haut : réserver sa place (des deux côtés, le contenu étant centré)
  const margin = currentState === "warning"
    ? Math.max(parseFloat(style.paddingTop), warningBanner.offsetTop + warningBanner.offsetHeight)
    : parseFloat(style.paddingTop);
  const availH = root.clientHeight - 2 * margin;
  const shown  = [nameArea, timeArea, metaArea, overrunMsg].filter(el => el && el.offsetHeight > 0);
  const width  = Math.max(1, ...shown.map(el => el.scrollWidth));
  const height = shown.reduce((sum, el) => sum + el.offsetHeight, 0) + parseFloat(style.rowGap) * (shown.length - 1);
  return Math.min(availW / width, availH / Math.max(1, height));
}

function fitToScreen() {
  let factor = 1;
  setSizes(factor);
  // Plusieurs passes : un nom long peut changer de nombre de lignes en rétrécissant.
  for (let i = 0; i < 5; i++) {
    const fit = measureFit();
    if (fit >= 1) break;
    factor *= fit * 0.995;
    setSizes(factor);
  }
}

window.addEventListener("resize", fitToScreen);

/* ══════════════════════════════════════════
   HORLOGE LOCALE
═══════════════════════════════════════════ */
function startLocalClock() {
  if (clockTickId) return;
  clockTickId = setInterval(() => {
    if (metaArea && metaArea.style.display !== "none") {
      metaArea.textContent = systemDate().toLocaleTimeString("fr-FR");
    }
  }, 500);
}

function stopLocalClock() {
  if (clockTickId) { clearInterval(clockTickId); clockTickId = null; }
}

/* ══════════════════════════════════════════
   RESET VISUEL COMPLET
   Appelé lors d'un changement de mode
═══════════════════════════════════════════ */
function resetVisual() {
  setState("normal");
  stopLocalClock();
  if (nameArea)  { nameArea.style.display  = "none"; nameArea.textContent  = ""; }
  if (metaArea)  { metaArea.style.display  = "none"; metaArea.textContent  = ""; }
  if (timeArea)  { timeArea.textContent = "00:00"; }
}

/* ══════════════════════════════════════════
   RENDER PRINCIPAL
   Ordre important :
   1. Tailles
   2. Déterminer l'état final (negative > warning > normal)
   3. Appliquer la couleur accent SEULEMENT si état ≠ negative
      (en négatif, le CSS !important gère tout)
   4. Mettre à jour le contenu texte
═══════════════════════════════════════════ */
function render(payload) {
  if (!payload) return;

  /* 1. Tailles (appliquées à la fin, une fois le contenu en place) */
  for (const key of Object.keys(sliders)) if (Number.isFinite(payload[key])) sliders[key] = payload[key];

  /* 2. État final */
  const isNeg  = !!(payload.mode === "countdown" && payload.negative);
  const isWarn = !isNeg && !!(payload.mode === "countdown" && payload.warning);
  const newState = isNeg ? "negative" : isWarn ? "warning" : "normal";

  /* 3. Couleur accent */
  if (payload.projColor) applyAccentColor(payload.projColor);

  /* 3b. Police de projection */
  if (payload.projFont && root) root.style.fontFamily = payload.projFont;

  /* 4. Appliquer l'état */
  setState(newState);

  /* 5. Texte du temps (toujours affiché) */
  if (payload.displayText !== undefined && timeArea) {
    timeArea.textContent = payload.displayText;
  }

  // Réinitialiser les order CSS à chaque render
  if (nameArea)  nameArea.style.order  = "1";
  if (timeArea)  timeArea.style.order  = "2";
  if (metaArea)  metaArea.style.order  = "3";
  if (overrunMsg) overrunMsg.style.order = "4";

  if (isNeg) {
    /* ── NÉGATIF
       Ordre : horloge (haut) → timer → "Temps écoulé" ── */
    if (nameArea) nameArea.style.display = "none";

    if (payload.showClock && metaArea) {
      metaArea.textContent   = systemDate().toLocaleTimeString("fr-FR");
      metaArea.style.display = "";
      metaArea.style.order   = "1";  // horloge monte en haut
      if (timeArea)  timeArea.style.order  = "2";
      if (overrunMsg) overrunMsg.style.order = "3";
      startLocalClock();
    } else if (metaArea) {
      metaArea.style.display = "none";
      stopLocalClock();
    }

    if (overrunMsg) overrunMsg.style.display = "block";

  } else if (isWarn) {
    /* ── WARNING
       Ordre : bannière (haut, via CSS absolu) → timer → horloge (bas) ── */
    if (nameArea) nameArea.style.display = "none";

    if (payload.showClock && metaArea) {
      metaArea.textContent   = systemDate().toLocaleTimeString("fr-FR");
      metaArea.style.display = "";
      metaArea.style.order   = "3";  // horloge reste en bas
      startLocalClock();
    } else if (metaArea) {
      metaArea.style.display = "none";
      stopLocalClock();
    }

    if (overrunMsg) overrunMsg.style.display = "none";

  } else {
    /* ── NORMAL
       Ordre : nom → timer → horloge ── */
    const showName = !!payload.showPartName && payload.mode === "countdown";
    if (showName && payload.parts && payload.activePartId) {
      const part = payload.parts.find(x => x.id === payload.activePartId);
      if (part && nameArea) {
        nameArea.textContent   = part.name || "";
        nameArea.style.display = "";
      } else if (nameArea) {
        nameArea.style.display = "none";
      }
    } else if (nameArea) {
      nameArea.style.display = "none";
    }

    if (payload.showClock && payload.mode === "countdown" && metaArea) {
      metaArea.textContent   = systemDate().toLocaleTimeString("fr-FR");
      metaArea.style.display = "";
      startLocalClock();
    } else if (metaArea) {
      metaArea.style.display = "none";
      stopLocalClock();
    }

    if (overrunMsg) overrunMsg.style.display = "none";
  }

  fitToScreen();
}

/* ══════════════════════════════════════════
   HANDLERS IPC
═══════════════════════════════════════════ */
if (g && typeof g.onProjectorConfig === "function") {
  g.onProjectorConfig(cfg => {
    if (!cfg) return;
    // Config initiale : reset visuel puis render
    resetVisual();
    render(cfg);
  });
}

if (g && typeof g.onProjectorUpdate === "function") {
  g.onProjectorUpdate(payload => {
    if (!payload) return;
    render(payload);
  });
}

if (g && typeof g.onRemoteCommand === "function") {
  g.onRemoteCommand(cmd => {
    // Le projector ne traite pas les commandes remote directement
    console.log("projector: remote cmd ignored (renderer handles it)", cmd?.cmd);
  });
}

/* Aperçu dans la fenêtre de contrôle : cette même page, dans un cadre réduit */
if (window.parent !== window) {
  window.addEventListener("message", e => {
    if (e.source === window.parent && e.data?.type === "preview") render(e.data.payload);
  });
}

/* ── Init ── */
initDOM();
root.classList.add("state-normal");
fitToScreen();