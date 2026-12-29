/**
 * SERVER.JS – Télécommande + WebSocket + Communication avec Electron
 */

// ==========================================
// LOGS
// ==========================================
const fs = require('fs');
const path = require('path');
const os = require('os');

const logPath = path.join(os.tmpdir(), 'gml-server-debug.log');

function writeLog(msg) {
  const message = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(logPath, message);
    console.log(msg);
  } catch (e) {
    console.error('Erreur log:', e);
  }
}

const log = writeLog;

log('==========================================');
log('🚀 DÉMARRAGE SERVEUR GML CHRONO');
log('==========================================');
log('📍 CWD: ' + process.cwd());
log('📍 __dirname: ' + __dirname);
log('📍 __filename: ' + __filename);
log('📍 Node: ' + process.version);
log('📍 Platform: ' + process.platform);
log('📍 Env PACKAGED: ' + process.env.PACKAGED);
log('📍 Env RESOURCES_PATH: ' + process.env.RESOURCES_PATH);

// Capturer les erreurs
process.on('uncaughtException', (err) => {
  log('❌❌❌ UNCAUGHT EXCEPTION ❌❌❌');
  log('Message: ' + err.message);
  log('Stack: ' + err.stack);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  log('❌❌❌ UNHANDLED REJECTION ❌❌❌');
  log('Raison: ' + reason);
  process.exit(1);
});

log('✅ Handlers d\'erreurs installés');

// ==========================================
// CHARGEMENT MODULES
// ==========================================
try {
  log('📦 Chargement modules...');
  
  const http = require('http');
  log('  ✅ http');
  
  const WebSocket = require('ws');
  const relay = require('./control/relay.js');
  log('  ✅ ws');
  
  log('✅ Tous les modules chargés');

  // ==========================================
  // CONFIGURATION
  // ==========================================
  
  const PORT = 3350;
  const isPackaged = process.env.PACKAGED === 'true';
  const resourcesPath = process.env.RESOURCES_PATH || __dirname;
  
  log('🔧 Mode: ' + (isPackaged ? 'PRODUCTION' : 'DEV'));
  log('📂 Resources path: ' + resourcesPath);
  
  // Définir le dossier de base pour les fichiers
  let baseDir;
  if (isPackaged) {
    baseDir = resourcesPath;
  } else {
    baseDir = __dirname;
  }
  
  log('📂 Base dir: ' + baseDir);

  // Dossiers où chercher les fichiers statiques (control/, etc.), par ordre de priorité.
  // Rend le serveur robuste en dev comme en prod, quel que soit l'emplacement réel.
  const staticDirs = [];
  [baseDir, __dirname, process.env.CWD, resourcesPath].forEach(d => {
    if (d && !staticDirs.includes(d)) staticDirs.push(d);
  });
  log('📂 Dossiers statiques: ' + staticDirs.join(' | '));

  // ==========================================
  // FONCTION: Trouver l'IP locale
  // ==========================================
  
  function getLocalIP(quiet) {
    const log = quiet ? () => {} : writeLog;
    const nets = os.networkInterfaces();
    const candidates = [];

    log("🔍 Détection des interfaces réseau...");
    
    for (const ifaceName in nets) {
      const iface = nets[ifaceName];
      const lowerName = ifaceName.toLowerCase();

      log(`  Interface: ${ifaceName}`);
      
      // Exclure les interfaces virtuelles
      if (lowerName.includes("vmware") || 
          lowerName.includes("virtualbox") || 
          lowerName.includes("vethernet") ||
          lowerName.includes("vboxnet") ||
          lowerName.includes("docker")) {
          log(`    ❌ Ignorée (virtuelle)`);
        continue;
      }
      
      for (const net of iface) {
        if (net.family === "IPv4" && !net.internal) {
          const addr = net.address;
          log(`    📍 IPv4: ${addr}`);
          
          // Exclure APIPA
          if (addr.startsWith("169.254")) {
            log(`      ❌ APIPA (auto-config)`);
            continue;
          }
          
          // Priorité aux réseaux locaux
          if (addr.startsWith("192.168")) {
            log(`      ✅ Réseau local (priorité haute)`);
            candidates.unshift({ addr, iface: ifaceName, priority: 1 });
          } else if (addr.startsWith("10.") || 
                     (addr.startsWith("172.") && parseInt(addr.split('.')[1]) >= 16 && parseInt(addr.split('.')[1]) <= 31)) {
            log(`      ✅ Réseau privé`);
            candidates.push({ addr, iface: ifaceName, priority: 2 });
          } else {
            log(`      ⚠️ Réseau public/inconnu`);
            candidates.push({ addr, iface: ifaceName, priority: 3 });
          }
        }
      }
    }
    
    candidates.sort((a, b) => a.priority - b.priority);
    
    const selected = candidates[0]?.addr || "127.0.0.1";
    log(`✅ IP sélectionnée: ${selected} (${candidates[0]?.iface || 'localhost'})`);
    
    return selected;
  }

  // ==========================================
  // SERVEUR HTTP
  // ==========================================
  
  const server = http.createServer((req, res) => {
    let reqPath = req.url;
    log(`📥 Requête: ${reqPath}`);

    // Redirection racine
    if (reqPath === "/" || reqPath === "") {
      res.writeHead(302, { Location: "/control/index.html" });
      return res.end();
    }

    // Sécurité : refuser toute remontée de dossier
    const cleanPath = reqPath.split('?')[0];
    if (cleanPath.includes('..')) {
      res.writeHead(400);
      return res.end("Bad Request");
    }

    // Chercher le fichier dans les dossiers candidats
    let filePath = null;
    for (const d of staticDirs) {
      const candidate = path.join(d, cleanPath);
      if (fs.existsSync(candidate)) { filePath = candidate; break; }
    }

    log(`  📂 Fichier résolu: ${filePath || '(introuvable)'}`);

    if (!filePath) {
      log(`  ❌ Introuvable dans les dossiers statiques: ${cleanPath}`);
      res.writeHead(404);
      return res.end("404 Not Found");
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        log(`  ❌ Erreur lecture: ${err.message}`);
        res.writeHead(404);
        return res.end("404 Not Found");
      }

      let ext = path.extname(filePath);
      const mime = {
        ".html": "text/html",
        ".css": "text/css",
        ".js": "application/javascript",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".svg": "image/svg+xml",
        ".json": "application/json"
      };

      res.writeHead(200, { "Content-Type": mime[ext] || "text/plain" });
      res.end(data);
      log(`  ✅ Fichier envoyé`);
    });
  });

  // ==========================================
  // GESTION ERREURS SERVEUR
  // ==========================================
  
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      log(`❌ Port ${PORT} déjà utilisé`);
      
      const randomPort = 3350 + Math.floor(Math.random() * 1000);
      log(`🔄 Tentative port ${randomPort}...`);
      
      server.listen(randomPort, '0.0.0.0', () => {
        const ip = getLocalIP();
        log(`✅ Serveur démarré sur port ${randomPort}`);
        printServerInfo(ip, server.address().port);
      });
    } else {
      log('❌ Erreur serveur: ' + err.message);
      log('   Code: ' + err.code);
      log('   Stack: ' + err.stack);
      process.exit(1);
    }
  });

  // ==========================================
  // DÉMARRAGE SERVEUR
  // ==========================================
  
  server.listen(PORT, "0.0.0.0", () => {
    const ip = getLocalIP();
    log(`✅✅✅ SERVEUR DÉMARRÉ ✅✅✅`);
    printServerInfo(ip, server.address().port);
  });
  
  // Changement de réseau (autre Wi-Fi, box redémarrée) : annoncer la nouvelle adresse,
  // sinon l'app garderait un QR code qui ne mène plus nulle part.
  let announcedIP = null;
  setInterval(() => {
    if (!announcedIP) return; // pas encore démarré
    const ip = getLocalIP(true);
    if (ip !== announcedIP) printServerInfo(ip, server.address().port);
  }, 5000);

  function printServerInfo(ip, port) {
    announcedIP = ip;
    log("----------------------------------------------------");
    log(`🌐 Télécommande : http://${ip}:${port}/`);
    log(`📱 Mobile : http://${ip}:${port}/control/index.html`);
    log(`💬 WebSocket : ws://${ip}:${port}`);
    log("----------------------------------------------------");
    
    // Envoyer à Electron via stdout
    console.log(`SERVER_INFO:${JSON.stringify({ ip, port, url: `http://${ip}:${port}/`, controlUrl: `http://${ip}:${port}/control/index.html` })}`);
  }

  // ==========================================
  // WEBSOCKET
  // ==========================================
  
  const wss = new WebSocket.Server({ server });
  // ws relaie les erreurs du serveur HTTP. Sans écouteur ici, un port 3350 déjà pris
  // arrêtait tout le serveur au lieu de passer sur un autre port (voir server.on('error')).
  wss.on('error', () => {});
log('✅ WebSocket créé');

  // ==========================================
  // SUIVI DES APPAREILS CONNECTÉS
  // ==========================================
  let clientSeq = 0;
  const clients = new Map(); // id -> { id, ws, ip, connectedAt, userAgent }

  function clientsList() {
    const local = Array.from(clients.values()).map(c => ({
      id: c.id, ip: c.ip, origin: 'local',
      connectedAt: c.connectedAt, userAgent: c.userAgent
    }));
    const internet = internetHost ? internetHost.devices().map(d => ({ ...d, origin: 'internet' })) : [];
    return [...local, ...internet];
  }

  // ==========================================
  // TÉLÉCOMMANDE PAR INTERNET (voir control/relay.js)
  // ==========================================
  let internetHost = null;

  function sendToApp(message) {
    if (!process.send) return;
    try { process.send(message); } catch (e) { log('⚠️ Erreur process.send: ' + e.message); }
  }

  // secret : celui du QR code, ou null pour couper l'accès
  function setInternetAccess(secret) {
    if (internetHost) internetHost.close();
    internetHost = null;
    if (!secret || !relay.SECRET_FORMAT.test(secret)) {
      sendToApp({ type: 'internet-status', status: 'off' });
      return;
    }
    const host = relay.createHost({
      secret,
      WebSocketImpl: WebSocket,
      onStatus: (status) => { if (internetHost === host) sendToApp({ type: 'internet-status', status }); },
      onDevices: () => sendClientsUpdate(),
      onJoin: () => sendToApp({ type: 'request-state' }),
      onCommand: (command) => {
        log('📨 Commande Internet: ' + command.cmd);
        sendToApp({ type: 'remote-command', command });
      },
    });
    internetHost = host;
  }

  // Uniquement ce que la page du téléphone affiche
  function sendStateToInternet(data) {
    if (!internetHost || !data || data.type !== 'state' || !data.payload) return;
    const { mode, parts, displayText, showClock, showPartName, warning, negative, szTime, szName, szHour } = data.payload;
    internetHost.sendState({ mode, parts, displayText, showClock, showPartName, warning, negative, szTime, szName, szHour });
  }

  function sendClientsUpdate() {
    if (process.send) {
      try { process.send({ type: 'clients-update', clients: clientsList() }); }
      catch (e) { log('⚠️ Erreur envoi liste clients: ' + e.message); }
    }
  }

// ✅ AJOUTER : Envoyer l'état initial à chaque nouvelle connexion
wss.on("connection", (ws, req) => {
  log("🔗 Client WebSocket connecté");
  log("   Origin: " + (req.headers.origin || 'none'));
  log("   Protocol: " + (req.headers['sec-websocket-protocol'] || 'none'));

  // ── Enregistrer l'appareil ──
  const ip = ((req.socket && req.socket.remoteAddress) || 'inconnu').replace(/^::ffff:/, '');
  const clientId = 'c' + (++clientSeq);
  ws._clientId = clientId;
  clients.set(clientId, {
    id: clientId, ws, ip,
    connectedAt: new Date().toISOString(),
    userAgent: req.headers['user-agent'] || ''
  });
  log(`   📱 Appareil enregistré: ${clientId} (${ip})`);
  sendClientsUpdate();

  // Demander l'état à Electron
  if (process.send) {
    try {
      process.send({ type: 'request-state' });
      log("📤 Demande d'état envoyée à Electron");
    } catch (e) {
      log("⚠️  Erreur demande état: " + e.message);
    }
  }

  ws.on("message", (message) => {
    const msgStr = message.toString();
    let parsed = null;
    
    try { 
      parsed = JSON.parse(msgStr); 
      log("📨 Message WS: " + (parsed.cmd || parsed.type));
    } catch (e) {
      log("⚠️ Erreur parse: " + e.message);
    }

    // 1. Broadcaster aux clients WebSocket
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msgStr);
      }
    });

    // 2. Envoyer au process parent (Electron)
    if (process.send && parsed) {
      try {
        process.send({ 
          type: 'remote-command', 
          command: parsed 
        });
        log("📤 Envoyé au process parent");
      } catch (e) {
        log("⚠️ Erreur process.send: " + e.message);
      }
    }
  });

  ws.on("close", () => {
    log("❌ Client WS déconnecté: " + clientId);
    clients.delete(clientId);
    sendClientsUpdate();
  });

  ws.on("error", (err) => log("⚠️ Erreur WS: " + err.message));
});

  // ==========================================
  // IPC: Écouter messages d'Electron
  // ==========================================
  
  if (process.on) {
    process.on('message', (msg) => {
      try {
        if (msg && msg.type === 'internet') { // contient le secret : ne pas l'écrire dans le journal
          setInternetAccess(msg.secret);
          return;
        }
        log("📥 Message du process parent: " + JSON.stringify(msg));
        if (msg && msg.type === 'broadcast-to-websocket') {
          sendStateToInternet(msg.data);
          const payload = JSON.stringify(msg.data);
          wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(payload);
            }
          });
          log("📤 Broadcasté à " + wss.clients.size + " clients");
        }

        // Déconnecter un appareil précis (demandé depuis l'app)
        if (msg && msg.type === 'kick-client') {
          if (internetHost) internetHost.remove(msg.id);
          const c = clients.get(msg.id);
          if (c && c.ws) {
            try { c.ws.close(4001, "Déconnecté par l'administrateur"); } catch (e) {}
            log("🚫 Appareil déconnecté par l'admin: " + msg.id);
          }
        }

        // Renvoyer la liste courante (quand l'app la redemande)
        if (msg && msg.type === 'request-clients') {
          sendClientsUpdate();
        }
      } catch (e) {
        log("⚠️ Erreur message parent: " + e.message);
      }
    });
  }

  log("✅ Serveur prêt avec communication IPC");

} catch (error) {
  log('❌❌❌ ERREUR FATALE ❌❌❌');
  log('Message: ' + error.message);
  log('Stack: ' + error.stack);
  process.exit(1);
}