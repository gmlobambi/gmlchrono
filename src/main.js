// src/main.js FINAL (avec communication serveur)
// src/cloudflare-tunnel.js
// Ce module gère le tunnel Cloudflare
import { neon, neonConfig } from "@neondatabase/serverless"; // import (et non require) : inclus par Vite
import licenseDb from "./license/neon.json"; // compte Neon limité + clé publique, exclu de Git

const { app, BrowserWindow, ipcMain, screen, dialog, powerSaveBlocker, shell, net } = require("electron");

const path = require("path");
const fs = require("fs");
const { fork, execFile, execFileSync } = require("child_process");
const { createHash, createPublicKey, verify } = require("crypto");


// ==========================================
// HEURE SYSTÈME WINDOWS
// Electron embarque sa propre base de fuseaux horaires, qui devient fausse quand
// un pays change ses règles (ex. Maroc repassé à GMT+0). On lit donc le décalage
// réellement appliqué par Windows, et on le relit régulièrement pour suivre tout
// changement sans redémarrer l'application.
// ==========================================
const CLOCK_POLL_MS = 5000;
const REG_EXE  = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
const REG_ARGS = ["query", "HKLM\\SYSTEM\\CurrentControlSet\\Control\\TimeZoneInformation", "/v", "ActiveTimeBias"];

// Minutes à soustraire à l'UTC pour obtenir l'heure Windows.
// null = inconnu (ou autre OS) : on garde alors le fuseau d'Electron.
let systemBias = null;

function parseSystemBias(stdout) {
  const m = /ActiveTimeBias\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(String(stdout));
  return m ? (parseInt(m[1], 16) | 0) : null; // | 0 : DWORD signé (négatif à l'est de Greenwich)
}

function setSystemBias(bias) {
  if (bias === null || bias === systemBias) return;
  systemBias = bias;
  BrowserWindow.getAllWindows().forEach(w => {
    try { w.webContents.send("system-bias", bias); } catch (e) {}
  });
}

function startSystemClockSync() {
  if (process.platform !== "win32") return;
  // Première lecture synchrone : l'heure est juste dès l'ouverture des fenêtres.
  try {
    setSystemBias(parseSystemBias(execFileSync(REG_EXE, REG_ARGS, { windowsHide: true, timeout: 3000 })));
  } catch (e) { console.error("Lecture du fuseau Windows impossible:", e.message); }

  setInterval(() => {
    execFile(REG_EXE, REG_ARGS, { windowsHide: true, timeout: 3000 }, (err, stdout) => {
      if (!err) setSystemBias(parseSystemBias(stdout));
    });
  }, CLOCK_POLL_MS);
}

ipcMain.on("get-system-bias", (event) => { event.returnValue = systemBias; });


// ==========================================
// CHARGEMENT MODULE CLOUDFLARE
// ==========================================

let startTunnel, stopTunnel, getStatus;

// Définir les fonctions directement dans main.js au lieu d'un module externe
function initCloudflare() {
  const { spawn } = require('child_process');
  
  let tunnelProcess = null;
  let tunnelUrl = null;
  let isRunning = false;

  startTunnel = function(localPort, onUrl) {
  return new Promise((resolve, reject) => {
    if (isRunning) {
      console.log('⚠️  Tunnel déjà actif');
      return resolve({ url: tunnelUrl, already_running: true });
    }

    let cloudflaredPath;
    
    if (app.isPackaged) {
      cloudflaredPath = path.join(process.resourcesPath, 'cloudflared.exe');
    } else {
      cloudflaredPath = path.join(__dirname, '..', '..', 'cloudflared.exe');
    }

    console.log('🔍 Chemin cloudflared:', cloudflaredPath);
    console.log('   Existe?', fs.existsSync(cloudflaredPath));

    if (!fs.existsSync(cloudflaredPath)) {
      console.error('❌ cloudflared.exe NON TROUVÉ');
      return reject(new Error('cloudflared.exe non trouvé: ' + cloudflaredPath));
    }

    console.log('🚀 Lancement cloudflared...');

    tunnelProcess = spawn(cloudflaredPath, [
      'tunnel',
      '--url', `http://localhost:${localPort}`,
      '--no-autoupdate'
    ]);

    let urlFound = false;

    // ✅ Fonction pour parser la sortie (stdout ET stderr)
    function parseCloudflareOutput(data) {
      const output = data.toString();
      
      // Ne logger que les premières lignes pour éviter le spam
      if (output.length < 300) {
        console.log('📋 Cloudflare:', output.trim());
      }

      // Chercher l'URL du tunnel
      const urlMatch = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      
      if (urlMatch && !urlFound) {
        urlFound = true;
        tunnelUrl = urlMatch[0];
        isRunning = true;
        
        console.log('==========================================');
        console.log('✅✅✅ TUNNEL CLOUDFLARE ACTIF ✅✅✅');
        console.log('🌐 URL:', tunnelUrl);
        console.log('==========================================');
        
        if (onUrl) onUrl(tunnelUrl);
        
        resolve({ url: tunnelUrl, success: true });
      }
    }

    // ✅ Écouter stdout
    tunnelProcess.stdout.on('data', parseCloudflareOutput);

    // ✅ IMPORTANT : Écouter AUSSI stderr (l'URL est dedans !)
    tunnelProcess.stderr.on('data', parseCloudflareOutput);

    tunnelProcess.on('error', (err) => {
      console.error('❌ Erreur processus tunnel:', err);
      isRunning = false;
      reject(err);
    });

    tunnelProcess.on('close', (code) => {
      console.log('🛑 Tunnel fermé, code:', code);
      isRunning = false;
      tunnelUrl = null;
      tunnelProcess = null;
      cloudflareURL = null;
      // Prévenir l'interface que le tunnel est tombé (sinon elle affiche un lien mort)
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('cloudflare:update', { url: null, status: 'disconnected' });
        }
      } catch (e) {}
    });

    // Timeout 30 secondes
    setTimeout(() => {
      if (!urlFound) {
        console.error('❌ TIMEOUT: URL du tunnel non trouvée après 30s');
        if (tunnelProcess) {
          tunnelProcess.kill();
          tunnelProcess = null;
        }
        reject(new Error('Timeout: URL du tunnel non trouvée après 30 secondes'));
      }
    }, 30000);
  });
};

  stopTunnel = function() {
    if (tunnelProcess) {
      console.log('🛑 Arrêt du tunnel...');
      tunnelProcess.kill();
      tunnelProcess = null;
      tunnelUrl = null;
      isRunning = false;
    }
  };

  getStatus = function() {
    return {
      running: isRunning,
      url: tunnelUrl
    };
  };
  
  console.log('✅ Module Cloudflare initialisé');
}

// Initialiser au démarrage
try {
  initCloudflare();
} catch (e) {
  console.error('❌ Erreur init Cloudflare:', e);
}

// Logger fichier — écriture synchrone fiable, avec plafond de taille vérifié
// périodiquement (pas à chaque ligne) pour éviter que le fichier grossisse sans fin.
const logPath = path.join(app.getPath('userData'), 'debug.log');
const originalLog = console.log;
const originalError = console.error;

let logWriteCount = 0;
const LOG_FILE_MAX = 5 * 1024 * 1024; // 5 Mo

function writeLog(line) {
  try {
    if ((logWriteCount++ % 200) === 0) {
      // Rotation simple : si le fichier dépasse la taille max, on repart de zéro.
      try {
        const st = fs.statSync(logPath);
        if (st.size > LOG_FILE_MAX) { fs.writeFileSync(logPath, line); return; }
      } catch (e) { /* fichier absent : appendFileSync le créera */ }
    }
    fs.appendFileSync(logPath, line);
  } catch (e) { /* ignore */ }
}

console.log = (...args) => {
  const message = args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ');
  writeLog(`[LOG] ${new Date().toISOString()} - ${message}\n`);
  originalLog(...args);
};

console.error = (...args) => {
  const message = args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' ');
  writeLog(`[ERROR] ${new Date().toISOString()} - ${message}\n`);
  originalError(...args);
};

console.log('📝 Logs enregistrés dans:', logPath);




/**
 * Obtient le chemin de l'icône selon la plateforme
 */
function getIconPath() {
  const isDev = !app.isPackaged;
  let iconPath;
  
  if (process.platform === 'darwin') {
    // macOS
    if (isDev) {
      iconPath = path.join(__dirname, "assets", "icons", "mac", "icon.icns");
      if (!fs.existsSync(iconPath)) {
        iconPath = path.join(__dirname, "assets", "gml.png");
      }
    } else {
      iconPath = path.join(process.resourcesPath, "icon.icns");
    }
  } else if (process.platform === 'win32') {
    // Windows
    if (isDev) {
      iconPath = path.join(__dirname, "assets", "icons", "win", "icon.ico");
      if (!fs.existsSync(iconPath)) {
        iconPath = path.join(__dirname, "assets", "gml.png");
      }
    } else {
      iconPath = path.join(process.resourcesPath, "icon.ico");
    }
  } else {
    // Linux
    if (isDev) {
      iconPath = path.join(__dirname, "assets", "gml.png");
    } else {
      iconPath = path.join(process.resourcesPath, "gml.png");
    }
  }

  // Vérifier si le fichier existe
  if (!fs.existsSync(iconPath)) {
    console.warn("⚠️  Icône non trouvée:", iconPath);
    return undefined;
  }
  
  console.log("✅ Icône trouvée:", iconPath);
  return iconPath;
}



let mainWindow = null;
let projectorWindow = null;
let currentProjectorDisplayId = null;
let isQuitting = false;
let serverChild = null; // AJOUTÉ: référence au processus serveur

let powerSaveBlockerDisplayId = null;
let powerSaveBlockerSystemId = null
let cloudflareURL = null;
let lastClients = []; // dernière liste connue des appareils connectés (télécommandes)
let lastServerInfo = null; // dernière info serveur local (ip/url/QR) connue


const userData = app.getPath("userData");
const sessionPath = path.join(userData, "session.json");
const historyDir = path.join(userData, "history");

try { fs.mkdirSync(historyDir, { recursive: true }); } catch(e){}

// Fonction pour activer le blocage de mise en veille
function enablePowerSaveBlocker() {
  try {
    console.log("🔒 enablePowerSaveBlocker() appelée");
    
    if (powerSaveBlockerDisplayId === null) {
      powerSaveBlockerDisplayId = powerSaveBlocker.start('prevent-display-sleep');
      console.log("✅ Blocage ÉCRAN activé (ID:", powerSaveBlockerDisplayId, ")");
    } else {
      console.log("⚠️ Blocage écran déjà actif");
    }
    
    if (powerSaveBlockerSystemId === null) {
      powerSaveBlockerSystemId = powerSaveBlocker.start('prevent-app-suspension');
      console.log("✅ Blocage SYSTÈME activé (ID:", powerSaveBlockerSystemId, ")");
    } else {
      console.log("⚠️ Blocage système déjà actif");
    }
  } catch (e) {
    console.error("❌ Erreur activation blocage:", e);
  }
}

function disablePowerSaveBlocker() {
  try {
    console.log("🔓 disablePowerSaveBlocker() appelée");
    
    if (powerSaveBlockerDisplayId !== null && powerSaveBlocker.isStarted(powerSaveBlockerDisplayId)) {
      powerSaveBlocker.stop(powerSaveBlockerDisplayId);
      console.log("✅ Blocage ÉCRAN désactivé");
      powerSaveBlockerDisplayId = null;
    }
    
    if (powerSaveBlockerSystemId !== null && powerSaveBlocker.isStarted(powerSaveBlockerSystemId)) {
      powerSaveBlocker.stop(powerSaveBlockerSystemId);
      console.log("✅ Blocage SYSTÈME désactivé");
      powerSaveBlockerSystemId = null;
    }
  } catch (e) {
    console.error("❌ Erreur désactivation blocage:", e);
  }
}

function checkPowerSaveBlocker() {
  console.log("🔍 ========== ÉTAT BLOCAGES ==========");
  if (powerSaveBlockerDisplayId !== null) {
    const isActive = powerSaveBlocker.isStarted(powerSaveBlockerDisplayId);
    console.log(`   📺 Écran (ID ${powerSaveBlockerDisplayId}): ${isActive ? '✅ ACTIF' : '❌ INACTIF'}`);
  } else {
    console.log("   📺 Écran: ⚪ NON INITIALISÉ");
  }
  
  if (powerSaveBlockerSystemId !== null) {
    const isActive = powerSaveBlocker.isStarted(powerSaveBlockerSystemId);
    console.log(`   💻 Système (ID ${powerSaveBlockerSystemId}): ${isActive ? '✅ ACTIF' : '❌ INACTIF'}`);
  } else {
    console.log("   💻 Système: ⚪ NON INITIALISÉ");
  }
  console.log("🔍 ====================================");
}

/**
 * Obtient le chemin correct d'un fichier selon l'environnement
 */
function getFilePath(filename) {
  const isDev = !app.isPackaged;
  
  if (isDev) {
    // En développement
    return path.join(__dirname, '..', '..', filename);
  } else {
    // En production (app packagée)
    if (process.platform === 'darwin') {
      return path.join(process.resourcesPath, 'app', filename);
    } else {
      return path.join(process.resourcesPath, 'app', filename);
    }
  }
}

/**
 * Résout le premier chemin existant parmi une liste de candidats.
 * Sert à charger les fichiers statiques (projector.html, ...)
 * de façon fiable en DEV (depuis les sources) comme en PROD (depuis resources),
 * sans dépendre de .vite/build (que Vite nettoie au démarrage).
 */
function resolveAsset(candidates) {
  for (const p of candidates) {
    try { if (p && fs.existsSync(p)) return p; } catch (e) {}
  }
  return null;
}

/**
 * Crée la fenêtre principale
 */
function createWindow() {
  if (!isLicenseValid(readLicense())) {
    if (!licenseWindow) createLicenseWindow();
    return;
  }

  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.bounds;
  const iconPath = getIconPath();

  mainWindow = new BrowserWindow({
    width: width,
    height: height,
    fullscreen: false,
    frame: true,
    skipTaskbar: false,
    show: false,
    icon: iconPath,
    title: "GML Chrono",
    backgroundThrottling: false,  // ✅ AJOUTER : empêche le throttling en arrière-plan
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false  // ✅ AJOUTER 
    }
  });

  mainWindow.maximize();
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // Remonter warnings/erreurs du renderer dans le log principal (utile au support)
  mainWindow.webContents.on('console-message', (e, level, message, line, sourceId) => {
    if (level >= 2) console.error(`RENDERER[${level}] ${message} (${sourceId}:${line})`);
  });

  // Les liens externes (target="_blank" : URL Cloudflare, lien local...) s'ouvrent
  // dans le NAVIGATEUR PAR DÉFAUT, jamais dans une nouvelle fenêtre Electron vide.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      try { shell.openExternal(url); } catch (e) {}
    }
    return { action: 'deny' };
  });

  // Quand la page est prête, (re)pousser l'info serveur local + la liste des
  // appareils. Corrige la "race" où le serveur démarre avant que la page
  // n'ait enregistré ses écouteurs (sinon le QR local n'apparaissait jamais).
  mainWindow.webContents.on('did-finish-load', () => {
    announceUpdate(); // mise à jour trouvée pendant l'activation de la licence
    if (lastServerInfo) { try { mainWindow.webContents.send('server-info', lastServerInfo); } catch (e) {} }
    if (lastClients && lastClients.length) { try { mainWindow.webContents.send('clients-update', lastClients); } catch (e) {} }
  });

  // Charger index.html
  const isDev = !app.isPackaged;
  
  if (isDev) {
    // En développement : charger via le serveur Vite.
    // electron-forge+Vite injecte l'URL dans la globale MAIN_WINDOW_VITE_DEV_SERVER_URL
    // (le typeof évite un ReferenceError si elle n'est pas définie).
    const devUrl =
      (typeof MAIN_WINDOW_VITE_DEV_SERVER_URL !== 'undefined' && MAIN_WINDOW_VITE_DEV_SERVER_URL) ||
      process.env.VITE_DEV_SERVER_URL ||
      process.env.MAIN_WINDOW_VITE_DEV_SERVER_URL ||
      null;

    if (devUrl) {
      console.log('🔍 Chargement index (dev) via Vite:', devUrl);
      mainWindow.loadURL(devUrl);
    } else {
      // Repli : renderer COMPILÉ par Vite (assets en chemins relatifs → fonctionne).
      // NE PAS charger index.html racine : son <script src="/renderer.js"> échoue en file://.
      const builtIndex = resolveAsset([
        path.join(__dirname, '..', 'renderer', 'main_window', 'index.html'),
        path.join(app.getAppPath(), '.vite', 'renderer', 'main_window', 'index.html'),
        path.join(process.cwd(), '.vite', 'renderer', 'main_window', 'index.html'),
      ]);
      if (builtIndex) {
        console.log('🔍 Chargement index (dev, build) depuis:', builtIndex);
        mainWindow.loadFile(builtIndex);
      } else {
        console.error('❌ Renderer introuvable en dev (ni serveur Vite ni build .vite/renderer). Lancez via "npm start".');
      }
    }
  } else {
    // En production : fichier compilé par Vite
    const indexPath = path.join(__dirname, '..', 'renderer', 'main_window', 'index.html');
    
    console.log('🔍 Chargement index (prod) depuis:', indexPath);
    console.log('   __dirname:', __dirname);
    console.log('   Existe?', fs.existsSync(indexPath));
    
    if (fs.existsSync(indexPath)) {
      mainWindow.loadFile(indexPath);
    } else {
      console.error('❌ index.html non trouvé:', indexPath);
      
      // Essayer des chemins alternatifs
      const altPaths = [
        path.join(__dirname, '..', 'app', 'index.html'),
        path.join(process.resourcesPath, 'app', 'index.html'),
        path.join(__dirname, 'index.html')
      ];
      
      let loaded = false;
      for (const altPath of altPaths) {
        console.log('   Essai:', altPath, '→', fs.existsSync(altPath));
        if (fs.existsSync(altPath)) {
          mainWindow.loadFile(altPath);
          loaded = true;
          break;
        }
      }
      
      if (!loaded) {
        const errorHtml = `
          <html>
            <body style="font-family:sans-serif;padding:40px;">
              <h1>❌ Erreur de chargement</h1>
              <p>Impossible de trouver index.html</p>
              <p style="font-size:12px;color:#666;">Chemin testé: ${indexPath}</p>
              <p style="font-size:12px;color:#999;">__dirname: ${__dirname}</p>
            </body>
          </html>
        `;
        mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(errorHtml)}`);
      }
    }
  }

  mainWindow.on("close", (e) => {
    if (isQuitting) return;
    isQuitting = true;
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    if (projectorWindow && !projectorWindow.isDestroyed()) {
      try { projectorWindow.close(); } catch(e){}
      projectorWindow = null;
      currentProjectorDisplayId = null;
    }
  });

  startServerChild();
  addFirewallRule();
}


// ==========================================
// MISES À JOUR (GitHub Releases)
// L'app lit la dernière « release » du dépôt indiqué dans package.json
// (champ "repository") et SIGNALE une version plus récente. Rien n'est téléchargé
// ni installé sans un clic de l'utilisateur.
// ==========================================
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
const SETUP_NAME = /^GMLChronoSetup_[\w.-]+\.exe$/i;

let updateInfo = null;        // { version, notes, pageUrl, setup: { url, size, sha256 } | null }
let updateFile = null;        // installateur téléchargé et vérifié
let updateBusy = false;

function getUpdateRepo() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
    const url = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url || "");
    return m ? m[1] + "/" + m[2] : null;
  } catch (e) { return null; }
}

// "v2.10.0" > "2.9.1"
function isNewerVersion(candidate, current) {
  const parse = v => String(v).replace(/^v/i, "").split("-")[0].split(".").map(n => parseInt(n, 10) || 0);
  const a = parse(candidate), b = parse(current);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

function sendUpdateState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send("update-state", state); } catch (e) {}
  }
}

// Renvoie la mise à jour disponible, ou null si l'app est à jour. Lève une erreur si la vérification échoue.
async function checkForUpdate() {
  const repo = getUpdateRepo();
  if (!repo) throw new Error("Aucun dépôt GitHub n'est configuré.");

  const res = await net.fetch("https://api.github.com/repos/" + repo + "/releases/latest", {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });
  if (res.status === 404) return null; // aucune version publiée
  if (!res.ok) throw new Error("GitHub a répondu " + res.status);

  const release = await res.json();
  if (!isNewerVersion(release.tag_name, app.getVersion())) return null;

  const version = String(release.tag_name).replace(/^v/i, "");
  if (updateInfo && updateInfo.version === version) return updateInfo;

  const asset = process.platform === "win32" ? (release.assets || []).find(a => SETUP_NAME.test(a.name)) : null;
  const sha = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest || "");
  updateFile = null;
  updateInfo = {
    version,
    notes: String(release.body || ""),
    pageUrl: "https://github.com/" + repo + "/releases/latest",
    setup: asset && sha ? { url: asset.browser_download_url, size: asset.size, sha256: sha[1].toLowerCase() } : null
  };
  return updateInfo;
}

function announceUpdate() {
  if (!updateInfo || updateBusy) return;
  sendUpdateState({ status: updateFile ? "ready" : "available", version: updateInfo.version, notes: updateInfo.notes });
}

async function checkForUpdateSilently() {
  if (updateBusy) return;
  try { if (await checkForUpdate()) announceUpdate(); }
  catch (e) { console.warn("Vérification des mises à jour impossible:", e.message); } // hors ligne : on n'embête personne
}

async function checkForUpdateFromMenu() {
  if (updateBusy) return; // téléchargement ou installation déjà en cours
  try {
    if (await checkForUpdate()) { announceUpdate(); return; }
    dialog.showMessageBox(mainWindow, { type: "info", title: "Mises à jour", message: "GML Chrono est à jour.", detail: "Version " + app.getVersion(), buttons: ["OK"] });
  } catch (e) {
    dialog.showMessageBox(mainWindow, { type: "warning", title: "Mises à jour", message: "Impossible de vérifier les mises à jour.", detail: "Vérifiez la connexion Internet puis réessayez.\n\n" + e.message, buttons: ["OK"] });
  }
}

function startUpdateChecks() {
  if (!app.isPackaged) return; // pas de vérification automatique en développement
  setTimeout(checkForUpdateSilently, 5000);
  setInterval(checkForUpdateSilently, UPDATE_CHECK_MS);
}

async function downloadUpdate() {
  if (!updateInfo || updateBusy) return;
  if (!updateInfo.setup) { shell.openExternal(updateInfo.pageUrl); return; } // Mac/Linux, ou installateur absent
  updateBusy = true;
  const { version, notes, setup } = updateInfo;
  let dir = null, out = null;
  try {
    sendUpdateState({ status: "downloading", version, percent: 0 });
    dir = fs.mkdtempSync(path.join(app.getPath("temp"), "gml-chrono-maj-"));
    const file = path.join(dir, "GMLChronoSetup_" + version.replace(/[^\w.-]/g, "") + ".exe");
    const res = await net.fetch(setup.url);
    if (!res.ok || !res.body) throw new Error("téléchargement refusé (" + res.status + ")");

    const hash = createHash("sha256");
    out = await fs.promises.open(file, "w");
    let received = 0, lastPercent = 0;
    for await (const chunk of res.body) {
      hash.update(chunk);
      await out.writeFile(chunk);
      received += chunk.length;
      const percent = Math.min(100, Math.floor(received * 100 / setup.size));
      if (percent !== lastPercent) { lastPercent = percent; sendUpdateState({ status: "downloading", version, percent }); }
    }
    await out.close(); out = null;
    // Ne jamais lancer un fichier incomplet ou altéré.
    if (received !== setup.size || hash.digest("hex") !== setup.sha256) throw new Error("fichier incomplet ou altéré");
    updateFile = file;
    sendUpdateState({ status: "ready", version, notes });
  } catch (e) {
    console.error("Téléchargement de la mise à jour échoué:", e.message);
    if (out) await out.close().catch(() => {});
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {} }
    sendUpdateState({ status: "error", version, message: "Le téléchargement a échoué : " + e.message });
  } finally {
    updateBusy = false;
  }
}

async function installUpdate() {
  if (!updateFile || updateBusy) return;
  updateBusy = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: "question",
      title: "Installer la mise à jour",
      message: "Installer GML Chrono " + updateInfo.version + " maintenant ?",
      detail: "L'application va se fermer puis se rouvrir. Le décompte en cours sera arrêté : enregistrez votre programme avant de continuer.",
      buttons: ["Installer", "Annuler"], defaultId: 0, cancelId: 1
    });
    if (response !== 0) return;

    // Start-Process permet la demande d'autorisation Windows (l'installateur exige
    // les droits administrateur) et échoue si elle est refusée : on reste alors ouvert.
    await new Promise((resolve, reject) => {
      execFile("powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Start-Process -FilePath $env:GML_SETUP -ArgumentList '/SILENT','/NORESTART'"],
        { windowsHide: true, env: { ...process.env, GML_SETUP: updateFile } },
        err => err ? reject(err) : resolve());
    });
    isQuitting = true;
    app.quit();
  } catch (e) {
    console.error("Lancement de la mise à jour échoué:", e.message);
    sendUpdateState({ status: "ready", version: updateInfo.version, notes: updateInfo.notes, message: "L'installation n'a pas démarré." });
  } finally {
    updateBusy = false;
  }
}

ipcMain.on("update-download", downloadUpdate);
ipcMain.on("update-install", installUpdate);


// ==========================================
// LICENCE
// Le code est vérifié UNE fois en ligne, par la fonction activate_license() de la base Neon.
// Le compte utilisé ici ne peut RIEN faire d'autre (ni lire, ni modifier les licences).
// La base renvoie une signature de « code|machineId », contrôlée ensuite hors ligne à chaque
// démarrage : copier license.json sur un autre PC ne fonctionne donc pas.
// Installation côté base : licenses/setup-activation.js
// ==========================================
const LICENSE_PUBLIC_KEY = createPublicKey({ key: Buffer.from(licenseDb.publicKey, "base64"), format: "der", type: "spki" });
const LICENSE_ERRORS = {
  FORMAT: "Format attendu : GML-XXXX-XXXX-XXXX-XXXX",
  INCONNU: "Ce code de licence n'existe pas.",
  REVOQUE: "Cette licence a été désactivée.",
  AUTRE_PC: "Cette licence est déjà utilisée sur un autre ordinateur."
};
neonConfig.fetchFunction = (url, options) => net.fetch(url, options); // respecte le proxy du système
const LICENSE_FORMAT = /^GML(-[A-Z2-9]{4}){4}$/;
const licensePath = path.join(app.getPath("userData"), "license.json");

let licenseWindow = null;
let machineId = null;

// Identifiant stable de l'ordinateur, haché (l'identifiant réel ne quitte jamais le PC).
function getMachineId() {
  if (machineId) return machineId;
  let raw = null;
  try {
    if (process.platform === "win32") {
      const out = execFileSync(REG_EXE, ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"], { windowsHide: true, timeout: 3000 });
      raw = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(String(out))?.[1];
    } else if (process.platform === "darwin") {
      const out = execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { timeout: 3000 });
      raw = /"IOPlatformUUID" = "([^"]+)"/.exec(String(out))?.[1];
    } else {
      raw = fs.readFileSync("/etc/machine-id", "utf8").trim();
    }
  } catch (e) { console.error("Identifiant de l'ordinateur illisible:", e.message); }
  if (raw) machineId = createHash("sha256").update("gmlchrono|" + raw.toLowerCase()).digest("hex");
  return machineId;
}

function readLicense() {
  try { return JSON.parse(fs.readFileSync(licensePath, "utf8")); } catch (e) { return null; }
}

function isLicenseValid(license) {
  const id = getMachineId();
  if (!id || typeof license?.code !== "string" || typeof license?.signature !== "string") return false;
  try {
    return verify("sha256", Buffer.from(license.code + "|" + id), LICENSE_PUBLIC_KEY, Buffer.from(license.signature, "base64"));
  } catch (e) { return false; }
}

async function activateLicense(input) {
  const code = String(input || "").trim().toUpperCase();
  if (!LICENSE_FORMAT.test(code)) return { success: false, message: LICENSE_ERRORS.FORMAT };
  const id = getMachineId();
  if (!id) return { success: false, message: "Impossible d'identifier cet ordinateur." };

  let result;
  try {
    const sql = neon(licenseDb.url, { fetchOptions: { signal: AbortSignal.timeout(20000) } });
    [{ result }] = await sql`select activate_license(${code}, ${id}) as result`;
  } catch (e) {
    console.error("Activation impossible:", e.message);
    return { success: false, message: "Serveur de licences injoignable. Vérifiez la connexion Internet puis réessayez." };
  }
  if (!result.signature) return { success: false, message: LICENSE_ERRORS[result.error] || "Licence refusée." };

  const license = { code, signature: result.signature, activatedAt: new Date().toISOString() };
  if (!isLicenseValid(license)) return { success: false, message: "Réponse du serveur de licences invalide." };
  try { fs.writeFileSync(licensePath, JSON.stringify(license, null, 2)); }
  catch (e) { return { success: false, message: "Impossible d'enregistrer la licence : " + e.message }; }
  return { success: true };
}

function createLicenseWindow() {
  const dir = path.join(app.getAppPath(), "src", "license");
  licenseWindow = new BrowserWindow({
    width: 550, height: 690, useContentSize: true,
    resizable: false, maximizable: false, fullscreenable: false,
    icon: getIconPath(),
    title: "Activation GML Chrono",
    webPreferences: { preload: path.join(dir, "license-preload.js"), contextIsolation: true, nodeIntegration: false }
  });
  licenseWindow.setMenu(null);
  licenseWindow.loadFile(path.join(dir, "license.html"));
  licenseWindow.on("closed", () => { licenseWindow = null; });
}

ipcMain.handle("license:activate", (event, code) => activateLicense(code));

// Code d'une ancienne version : proposé d'office, pour ne pas avoir à le retaper.
ipcMain.handle("license:saved-code", () => {
  const code = readLicense()?.code;
  return typeof code === "string" && LICENSE_FORMAT.test(code) ? code : "";
});

ipcMain.on("license:close", () => {
  if (!isLicenseValid(readLicense())) return;
  // Ouvrir la fenêtre principale AVANT de fermer celle-ci : à 0 fenêtre, l'app quitterait.
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (licenseWindow && !licenseWindow.isDestroyed()) licenseWindow.close();
});


/* ---------- PARE-FEU AUTOMATIQUE ---------- */
function addFirewallRule() {
  if (process.platform !== 'win32') return;
  
  const { exec } = require('child_process');
  const appName = "GML Chrono";
  const port = 3350;
  
  // Vérifier d'abord si la règle existe
  exec(`netsh advfirewall firewall show rule name="${appName}"`, (error, stdout) => {
    if (stdout.includes(appName)) {
      console.log("✅ Règle pare-feu déjà existante");
      return;
    }
    
    // Ajouter la règle
    const command = `netsh advfirewall firewall add rule name="${appName}" dir=in action=allow protocol=TCP localport=${port}`;
    
    exec(command, (error, stdout, stderr) => {
      if (error) {
        console.warn("⚠️ Impossible d'ajouter la règle pare-feu automatiquement");
        console.warn("   Raison:", error.message);
      } else {
        console.log("✅ Règle pare-feu ajoutée avec succès");
      }
    });
  });
}



/* Mémorise l'info serveur local (ip/url/QR) et l'envoie au renderer.
   Le renderer peut aussi la redemander (get-server-info) au chargement,
   ce qui évite de rater l'événement si le serveur démarre avant la page. */
function sendServerInfo(info) {
  lastServerInfo = info;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send("server-info", info); } catch (e) {}
  }
}

/* ---------- START SERVER CHILD (CORRIGÉ avec communication IPC) ---------- */
function startServerChild() {
  try {
    let serverPath;
    
    if (app.isPackaged) {
      // ✅ Utiliser le serveur bundlé
      serverPath = path.join(process.resourcesPath, "dist", "index.js");
    } else {
      serverPath = path.join(__dirname, '..', '..', "server.js");
    }
    
    console.log('🔍 Chemin server:', serverPath);
    console.log('   Existe?', fs.existsSync(serverPath));
    
    if (!fs.existsSync(serverPath)) {
      console.error("❌ server bundlé non trouvé");
      return;
    }
    
    const env = {
      ...process.env,
      // ⚠️ Doit refléter le vrai état : en dev, server.js doit servir depuis le
      // dossier projet (où se trouve control/), pas depuis resources d'Electron.
      PACKAGED: app.isPackaged ? 'true' : 'false',
      RESOURCES_PATH: process.resourcesPath,
      CWD: process.cwd()
    };
    
    serverChild = fork(serverPath, [], { 
      silent: true,
      env: env
    });
    console.log("✅ Serveur démarré avec PID:", serverChild.pid);

    // Écouter les messages du serveur
    serverChild.on('message', (msg) => {
  try {
    console.log("📥 Message du serveur:", msg);
    if (msg && msg.type === 'remote-command') {
      // Transmettre la commande au renderer
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("remote-command", msg.command);
      }
      if (projectorWindow && !projectorWindow.isDestroyed()) {
        projectorWindow.webContents.send("remote-command", msg.command);
      }
    }
    
    // ✅ AJOUTER : Répondre aux demandes d'état
    if (msg && msg.type === 'request-state') {
      console.log('📤 Demande d\'état reçue du serveur');
      // Demander au renderer d'envoyer son état
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("remote-command", { cmd: 'get-state' });
      }
    }

    // Liste des appareils connectés (local + Cloudflare)
    if (msg && msg.type === 'clients-update') {
      lastClients = Array.isArray(msg.clients) ? msg.clients : [];
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("clients-update", lastClients);
      }
    }
  } catch (e) {
    console.warn("⚠️ Erreur traitement message serveur:", e);
  }
});

    serverChild.stdout.on('data', (buf) => {
      const text = String(buf);
      console.log("📋 Server:", text.trim());

      // Parser l'IP du serveur
      const m = text.match(/http:\/\/([0-9.]+):(\d+)/);
      if (m) {
        const ip = m[1];
        const port = m[2];
        const url = `http://${ip}:${port}/`;
        // Ne traiter qu'une fois par URL (le stdout peut répéter la ligne)
        if (!lastServerInfo || lastServerInfo.url !== url) {
          const controlUrl = `http://${ip}:${port}/control/index.html`;
          const dns = `${ip}.local`;
          // Le QR est généré côté renderer (Vite bundle qrcode) — voir showServerInfo.
          sendServerInfo({ ip, port, url, controlUrl, dns });
        }
      }
    });

    serverChild.stderr.on('data', (buf) => {
      console.warn("⚠️ Server stderr:", String(buf).trim());
    });
    
    serverChild.on('error', (err) => {
      console.error("❌ Server error:", err?.message);
    });
    
    serverChild.on('exit', (code) => {
      console.log("🛑 Server exited with code:", code);
      serverChild = null;
    });

    global._serverChild = serverChild;
  } catch (e) {
    console.error("❌ startServerChild failed:", e);
  }
}

/* ---------- IPC HANDLERS ---------- */

ipcMain.handle("get-displays", () => {
  try {
    const all = screen.getAllDisplays();
    const primaryId = screen.getPrimaryDisplay().id;
    return all.map((d, i) => ({
      id: d.id,
      // Vrai nom fourni par le système si disponible (Electron `label`),
      // sinon un libellé lisible avec repère principal / numéro.
      name: (d.label && d.label.trim())
        ? d.label.trim()
        : `Écran ${i + 1}${d.id === primaryId ? " (principal)" : ""}`,
      bounds: d.bounds,
      size: d.size
    }));
  } catch (e) {
    return [];
  }
});

ipcMain.handle("is-projector-open", () => ({
  open: !!projectorWindow,
  displayId: currentProjectorDisplayId
}));

ipcMain.handle("open-projector", (event, opts) => {
  try {
    console.log("🎬 Ouverture projecteur demandée");
    
    const displays = screen.getAllDisplays();
    if (!displays || displays.length === 0) {
      console.log("❌ Aucun écran trouvé");
      return { success: false, error: "No displays" };
    }

    let display;
    if (opts?.displayId) {
      const did = typeof opts.displayId === "string" ? parseInt(opts.displayId) : opts.displayId;
      display = displays.find(d => d.id === did) || displays[0];
    } else {
      display = displays.find(d => d.bounds && (d.bounds.x !== 0 || d.bounds.y !== 0)) || displays[0];
    }

    console.log("📺 Écran sélectionné:", display.id);

    // Si projecteur déjà ouvert
    if (projectorWindow && !projectorWindow.isDestroyed()) {
      // Toggle : fermer si même écran
      if (currentProjectorDisplayId === display.id) {
        console.log("❌ Fermeture projecteur (toggle)");
        projectorWindow.close();
        projectorWindow = null;
        currentProjectorDisplayId = null;
        
        // ⭐ DÉSACTIVER BLOCAGE VEILLE
        console.log("🔓 Désactivation blocage veille...");
        disablePowerSaveBlocker();
        checkPowerSaveBlocker();
        
        return { success: true, action: "closed" };
      }
      
      // Changer d'écran : fermer l'ancien
      console.log("🔄 Changement d'écran");
      projectorWindow.close();
      projectorWindow = null;
      currentProjectorDisplayId = null;
      
      // ⭐ DÉSACTIVER BLOCAGE VEILLE
      console.log("🔓 Désactivation blocage veille...");
      disablePowerSaveBlocker();
    }

    currentProjectorDisplayId = display.id;

    console.log("🖼️ Création fenêtre projecteur...");
    projectorWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      fullscreen: true,
      skipTaskbar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const openedWindow = projectorWindow;

    try { projectorWindow.setExcludedFromShownWindowsMenu(true); } catch(e){}
    
    // Forcer la fenêtre à rester au premier plan
    projectorWindow.setAlwaysOnTop(true, 'screen-saver');
    projectorWindow.setIgnoreMouseEvents(false);

    const projPath = path.join(app.getAppPath(), "projector.html");
    const projURL = `file://${projPath.replace(/\\/g, "/")}`;
    projectorWindow.loadURL(projURL);

    projectorWindow.webContents.on("did-finish-load", () => {
      console.log("✅ Projecteur chargé");
      const cfg = Object.assign({}, opts || {}, {
        displayInfo: { id: display.id, size: display.size }
      });
      try { projectorWindow.webContents.send("projector-config", cfg); } catch(e){}
    });

    projectorWindow.on("closed", () => {
      // Changement d'écran : l'ancienne fenêtre se ferme APRÈS l'ouverture de la nouvelle,
      // qu'il ne faut pas oublier (elle ne recevrait plus les mises à jour).
      if (projectorWindow !== openedWindow) return;
      console.log("❌ Projecteur fermé (événement)");
      projectorWindow = null;
      currentProjectorDisplayId = null;
      
      // ⭐ DÉSACTIVER BLOCAGE VEILLE
      console.log("🔓 Désactivation blocage veille...");
      disablePowerSaveBlocker();
      checkPowerSaveBlocker();
      
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("projector-closed");
      }
    });

    // ⭐⭐⭐ ACTIVER BLOCAGE VEILLE ⭐⭐⭐
    console.log("🔒 Activation blocage veille...");
    enablePowerSaveBlocker();
    
    // Vérifier que c'est bien actif
    setTimeout(() => {
      checkPowerSaveBlocker();
    }, 500);

    console.log("✅ Projecteur ouvert avec succès");
    return { success: true, action: "opened", displayId: display.id };
    
  } catch (e) {
    console.error("❌ Erreur open-projector:", e);
    return { success: false, error: e.message };
  }
});

ipcMain.on("projector-update", (event, payload) => {
  if (projectorWindow && !projectorWindow.isDestroyed()) {
    try { projectorWindow.webContents.send("projector-update", payload); } catch(e){}
  }
});

// ==========================================
// APPAREILS CONNECTÉS (télécommandes)
// ==========================================
ipcMain.handle("get-clients", () => {
  // Demander au serveur une liste fraîche, et renvoyer la dernière connue.
  if (serverChild && !serverChild.killed) {
    try { serverChild.send({ type: 'request-clients' }); } catch (e) {}
  }
  return lastClients;
});

ipcMain.on("kick-client", (event, id) => {
  if (!id) return;
  if (serverChild && !serverChild.killed) {
    try { serverChild.send({ type: 'kick-client', id }); } catch (e) {}
  }
});

// Le renderer récupère l'info serveur local (ip/url/QR) au chargement de la page.
ipcMain.handle("get-server-info", () => lastServerInfo);

// Export PDF de l'historique (durées en minutes). Utilise printToPDF (intégré à
// Electron, aucune dépendance) via une fenêtre cachée qui rend le HTML du renderer.
ipcMain.handle("save-history-pdf", async (event, payload) => {
  let pdfWin = null;
  let tmpHtml = null;
  try {
    const html = payload?.html || "<h1>Historique vide</h1>";
    const defaultName = payload?.defaultName || "historique.pdf";

    // HTML dans un fichier temporaire (robuste pour les gros historiques).
    tmpHtml = path.join(app.getPath("temp"), `gml-history-${Date.now()}.html`);
    fs.writeFileSync(tmpHtml, html, "utf8");

    pdfWin = new BrowserWindow({ show: false, webPreferences: { offscreen: false } });
    await pdfWin.loadFile(tmpHtml);
    const data = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: "A4",
      margins: { marginType: "default" }
    });

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Enregistrer l'historique en PDF",
      defaultPath: path.join(app.getPath("documents"), defaultName),
      filters: [{ name: "PDF", extensions: ["pdf"] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    fs.writeFileSync(filePath, data);
    return { success: true, path: filePath };
  } catch (e) {
    console.error("❌ Erreur export PDF:", e?.message);
    return { success: false, error: e?.message };
  } finally {
    try { if (pdfWin && !pdfWin.isDestroyed()) pdfWin.close(); } catch (e) {}
    try { if (tmpHtml && fs.existsSync(tmpHtml)) fs.unlinkSync(tmpHtml); } catch (e) {}
  }
});

ipcMain.handle("show-open-dialog", async (_, opts = {}) => {
  try {
    return await dialog.showOpenDialog(mainWindow, Object.assign({
      title: "Choisir fichier programme",
      filters: [{ name: "CSV / GML", extensions: ["csv", "gml", "json"] }],
      properties: ["openFile"]
    }, opts));
  } catch (e) {
    return { canceled: true, filePaths: [] };
  }
});

ipcMain.handle("save-program-as", async (event, payload) => {
  try {
    const defaultName = payload?.defaultName || `program-${new Date().toISOString().replace(/[:.]/g,'-')}.gml`;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Enregistrer le programme (.gml)",
      defaultPath: path.join(app.getPath("documents"), defaultName),
      filters: [{ name: "GML program", extensions: ["gml"] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    fs.writeFileSync(filePath, JSON.stringify(payload.data || {}, null, 2), "utf8");
    return { success: true, path: filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

ipcMain.handle("open-program-file", async () => {
  try {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Ouvrir programme (.gml/.json/.csv)",
      filters: [{ name: "GML/JSON/CSV", extensions: ["gml", "json", "csv"] }],
      properties: ["openFile"]
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) 
      return { success: false, canceled: true };
    
    const file = res.filePaths[0];
    const raw = fs.readFileSync(file, "utf8");
    
    if (file.endsWith(".gml") || file.endsWith(".json")) {
      const parsed = JSON.parse(raw);
      return { success: true, path: file, data: parsed };
    }
    return { success: true, path: file, data: { csv: raw } };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// src/main.js FINAL - PARTIE 2/2 (suite de la partie 1)

/* ---------- Session ---------- */
ipcMain.handle("save-session", (event, data) => {
  try { 
    fs.writeFileSync(sessionPath, JSON.stringify(data || {}, null, 2), "utf8"); 
    return { success: true, path: sessionPath }; 
  } catch (e) { 
    return { success: false, error: e.message }; 
  }
});

ipcMain.handle("load-session", () => {
  try { 
    if (!fs.existsSync(sessionPath)) return { success: true, data: null }; 
    const raw = fs.readFileSync(sessionPath,"utf8"); 
    const data = JSON.parse(raw); 
    return { success: true, data }; 
  } catch (e) { 
    return { success: false, error: e.message }; 
  }
});

/* ---------- FONCTION: Format date lisible ---------- */
function formatDateReadable(isoDate) {
  const d = new Date(isoDate);
  // Aligner sur l'heure Windows (voir HEURE SYSTÈME WINDOWS)
  if (systemBias !== null) d.setTime(d.getTime() + (d.getTimezoneOffset() - systemBias) * 60000);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${day}:${month}:${year}/${hours}:${minutes}:${seconds}`;
}

/* ---------- Export / History (CORRIGÉ avec format date) ---------- */
ipcMain.handle("export-csv", (event, payload) => {
  try {
    const rows = payload?.rows || [];
    const now = new Date();
    const fname = `history-${now.toISOString().replace(/[:.]/g, "-")}.csv`;
    const fpath = path.join(historyDir, fname);
    
    // Lire l'historique existant
    let existingRows = [];
    if (fs.existsSync(fpath)) {
      const content = fs.readFileSync(fpath, "utf8");
      const lines = content.split("\n").slice(1).filter(l => l.trim());
      existingRows = lines.map(line => {
        const cols = line.split(/,(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)/);
        return {
          date: cols[0],
          part: cols[1]?.replace(/^"|"$/g, "") || "",
          planned: parseInt(cols[2]) || 0,
          real: parseInt(cols[3]) || 0,
          overrun: parseInt(cols[4]) || 0
        };
      });
    }
    
    // Fusionner avec les nouvelles données
    const allRows = [...existingRows, ...rows];
    
    const header = "date,part,planned_seconds,real_seconds,overrun_seconds\n";
    const csv = header + allRows.map(r => {
      const part = (r.part || "").replace(/"/g, '""');
      const dateFormatted = formatDateReadable(r.date);
      return `${dateFormatted},"${part}",${r.planned},${r.real},${r.overrun}`;
    }).join("\n");
    
    fs.writeFileSync(fpath, csv, "utf8");
    console.log("✅ Historique cumulé sauvegardé:", fpath);
    return { success: true, path: fpath };
  } catch (e) {
    console.error("❌ Erreur export CSV:", e);
    return { success: false, error: e.message };
  }
});

ipcMain.handle("get-history", () => {
  try {
    const files = fs.readdirSync(historyDir).filter(f => f.endsWith(".csv")).sort().reverse();
    const hist = files.map(f => {
      const p = path.join(historyDir, f);
      const s = fs.statSync(p);
      return { file: f, path: p, date: formatDateReadable(s.mtime.toISOString()) };
    });
    return { success: true, history: hist };
  } catch (e) {
    return { success: false, error: e.message };
  }
});


ipcMain.handle("delete-history-file", (event, filePath) => {
  try { 
    if (!filePath || !fs.existsSync(filePath)) 
      return { success: false, error: "no-file" }; 
    fs.unlinkSync(filePath); 
    return { success: true }; 
  } catch (e) { 
    return { success: false, error: e.message }; 
  }
});

ipcMain.handle("clear-history", () => {
  try { 
    const files = fs.readdirSync(historyDir).filter(f => f.endsWith(".csv")); 
    files.forEach(f => fs.unlinkSync(path.join(historyDir,f))); 
    return { success: true }; 
  } catch (e) { 
    return { success: false, error: e.message }; 
  }
});

ipcMain.handle("read-history-file", (event, filePath) => {
  try { 
    if (!filePath || !fs.existsSync(filePath)) 
      return { success: false, error: "no-file" }; 
    const raw = fs.readFileSync(filePath,"utf8"); 
    return { success: true, content: raw }; 
  } catch (e) { 
    return { success: false, error: e.message }; 
  }
});

ipcMain.handle("load-history-into-program", (event, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) 
      return { success: false, error: "no-file" };
    const raw = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(x => x.trim().length>0);
    if (raw.length <=1) return { success:false, error:"empty-file" };
    const rows = raw.slice(1).map(line => {
      const cols = line.split(/,(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)/);
      return { 
        part: cols[1]?.replace(/^"|"$/g,"")||"", 
        planned: parseInt(cols[2]||0), 
        real: parseInt(cols[3]||0), 
        overrun: parseInt(cols[4]||0) 
      };
    });
    const parts = rows.map((r, idx) => ({ 
      id: "loaded_"+idx, 
      name: r.part, 
      plannedSeconds: r.planned, 
      realSeconds: r.real, 
      overrunSeconds: r.overrun, 
      running:false, 
      accumulated: r.real*1000, 
      startTime:null 
    }));
    return { success:true, parts };
  } catch (e) { 
    return { success:false, error: e.message }; 
  }
});

ipcMain.handle("save-history-as", async (event, payload) => {
  try {
    const rows = payload?.rows || [];
    const defaultName = payload?.defaultName || `history-${new Date().toISOString().replace(/[:.]/g,'-')}.csv`;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "Enregistrer l'historique (.csv)",
      defaultPath: path.join(app.getPath("documents"), defaultName),
      filters: [{ name: "CSV", extensions: ["csv"] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    const header = "date,part,planned_seconds,real_seconds,overrun_seconds\n";
    const csv = header + rows.map(r => {
      const part = (r.part || "").replace(/"/g, '""');
      const dateFormatted = formatDateReadable(r.date);
      return `${dateFormatted},"${part}",${r.planned},${r.real},${r.overrun}`;
    }).join("\n");
    fs.writeFileSync(filePath, csv, "utf8");
    return { success: true, path: filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

/* ---------- BROADCAST REMOTE (CORRIGÉ avec envoi au serveur) ---------- */
ipcMain.handle("broadcast-remote", (event, cmd) => {
  try {
    console.log("📤 Broadcast remote:", cmd.type || cmd.cmd);
    
    // 1. Envoyer aux fenêtres Electron
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("remote-command", cmd);
    }
    if (projectorWindow && !projectorWindow.isDestroyed()) {
      projectorWindow.webContents.send("remote-command", cmd);
    }
    
    // 2. IMPORTANT: Envoyer au serveur WebSocket via IPC
    if (serverChild && !serverChild.killed) {
      try {
        serverChild.send({
          type: 'broadcast-to-websocket',
          data: cmd
        });
        console.log("✅ Envoyé au serveur WebSocket");
      } catch (e) {
        console.warn("⚠️ Erreur envoi au serveur:", e.message);
      }
    } else {
      console.warn("⚠️ Serveur non disponible");
    }
    
    return { success: true };
  } catch (e) { 
    console.error("❌ Erreur broadcast:", e);
    return { success: false, error: e.message }; 
  }
});

/* ---------- App lifecycle ---------- */
const { Menu } = require("electron"); // S'assurer que Menu est importé en haut

function createApplicationMenu() {
  const template = [
    {
      label: 'Fichier',
      submenu: [
        /*{
          label: 'Ouvrir programme',
          accelerator: 'CmdOrCtrl+O',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('menu-action', { action: 'open-program' });
            }
          }
        },*/
        {
          label: 'Enregistrer programme',
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('menu-action', { action: 'save-program' });
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Télécharger l\'historique',
          accelerator: 'CmdOrCtrl+H',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('menu-action', { action: 'download-history' });
            }
          }
        },
        { type: 'separator' },
        /*{
          label: 'Outils de développement',
          accelerator: 'F12',
          role: 'toggleDevTools'
        },*/
        {
          label: 'Quitter',
          accelerator: 'CmdOrCtrl+Q',
          role: 'quit'
        }
      ]
    },
    
    {
      label: 'Aide',
      submenu: [
        {
          label: 'À propos',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('menu-action', { action: 'about' });
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Rechercher les mises à jour…',
          click: () => checkForUpdateFromMenu()
        },
        {
          label: 'Version',
          click: () => {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Version',
              message: 'GML Chrono',
              detail: 'Version ' + app.getVersion() + '\n\nApplication de gestion de chronomètre et décompte pour cultes.\n\nDéveloppé par Gamalliel Mpourou Obambi\ngmlobambi@gmail.com',
              buttons: ['OK']
            });
          }
        },
        {
          label: 'Licence',
          click: () => {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Licence',
              message: 'Licence propriétaire',
              detail: 'Copyright (c) 2025 Gamalliel Mpourou Obambi\n\nPermission est accordée, à toute personne obtenant une copie de ce logiciel et des fichiers de documentation associés.',
              buttons: ['OK']
            });
          }
        },
        { type: 'separator' },
        {
          label: 'Contact',
          click: () => {
            const { shell } = require('electron');
            shell.openExternal('mailto:gmlobambi@gmail.com');
          }
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

if (process.platform === 'win32') {
  const iconPath = path.join(__dirname, "assets/gml.ico");
  if (fs.existsSync(iconPath)) {
    app.setAppUserModelId("com.gml.chrono");
    console.log("✅ App ID défini pour Windows");
  }
}

// Pour macOS, l'icône est gérée par le .icns dans le dossier Resources
if (process.platform === 'darwin') {
  const iconPath = path.join(__dirname, "assets/gml.icns");
  if (fs.existsSync(iconPath)) {
    app.dock.setIcon(iconPath);
    console.log("✅ Icône Dock définie pour macOS");
  }
}


// ==========================================
// CLOUDFLARE TUNNEL HANDLERS
// ==========================================

ipcMain.handle('cloudflare:start', async () => {
  try {
    console.log('🌐 Démarrage tunnel Cloudflare...');
    
    const result = await startTunnel(3350, (url) => {
      cloudflareURL = url;
      console.log('✅ Tunnel URL:', url);
      
      // Envoyer au renderer
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cloudflare:update', { url, status: 'connected' });
      }
    });
    
    return {
      success: true,
      url: result.url || cloudflareURL
    };
    
  } catch (err) {
    console.error('❌ Erreur tunnel:', err.message);
    return {
      success: false,
      error: err.message
    };
  }
});

ipcMain.handle('cloudflare:stop', async () => {
  console.log('🛑 Arrêt tunnel Cloudflare...');
  stopTunnel();
  cloudflareURL = null;
  
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cloudflare:update', { url: null, status: 'disconnected' });
  }
  
  return { success: true };
});

ipcMain.handle('cloudflare:status', async () => {
  return getStatus();
});





// Utilisez votre app.whenReady() habituel
app.whenReady().then(() => {
  startSystemClockSync(); // avant la création des fenêtres

  console.log('🚀 App ready');
  //console.log('📍 __dirname:', __dirname);
  //console.log('📍 isPackaged:', app.isPackaged);
  //console.log('📍 resourcesPath:', process.resourcesPath);


  createApplicationMenu();  // ← Créer le menu

  createWindow();
  startUpdateChecks();

  addFirewallRule(); // Toujours ajouter la règle

  // Actualiser la liste des écrans automatiquement quand on branche/débranche/
  // reconfigure un écran (plus besoin de fermer/rouvrir l'app).
  const notifyDisplaysChanged = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      try { mainWindow.webContents.send("displays-changed"); } catch (e) {}
    }
  };
  screen.on("display-added", notifyDisplaysChanged);
  screen.on("display-removed", notifyDisplaysChanged);
  screen.on("display-metrics-changed", notifyDisplaysChanged);
});


app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && mainWindowReady) {
    createWindow();
  }
});

app.on("window-all-closed", () => {
  // Tuer le serveur child
  if (serverChild && !serverChild.killed) {
    try {
      serverChild.kill();
      console.log("🛑 Serveur arrêté");
    } catch (e) {}
  }
  
  if (process.platform !== "darwin") app.quit();
});



// Après app.on("window-all-closed", ...)
app.on('will-quit', () => {
  console.log('🛑 Fermeture app...');

  // Arrêter le tunnel
  stopTunnel();

  // Tuer le serveur
  if (serverChild && !serverChild.killed) {
    try {
      serverChild.kill();
      console.log("🛑 Serveur arrêté");
    } catch (e) {}
  }

});



app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});