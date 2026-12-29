/* Télécommande par Internet : liaison chiffrée entre UN PC et ses téléphones.
 *
 * Fichier partagé par l'application (server.js) et par la page du téléphone (remote.js).
 *
 * Les messages passent par des relais MQTT publics et gratuits, que n'importe qui peut écouter.
 * Tout repose donc sur le secret du PC (dans le QR code, jamais envoyé au relais) :
 *   - le nom du canal en est dérivé  -> deux PC ne partagent jamais un canal ;
 *   - la clé AES-GCM en est dérivée  -> un message étranger est illisible, donc ignoré ;
 *   - session + numéro croissant     -> un message intercepté ne peut pas être rejoué.
 *
 * L'application écoute tous les relais à la fois ; le téléphone prend le premier où elle répond.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.GmlRelay = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const BROKERS = ["wss://broker.hivemq.com:8884/mqtt", "wss://broker.emqx.io:8084/mqtt"];
  const SECRET_FORMAT = /^[A-Za-z0-9_-]{22}$/; // 16 octets en base64url
  const DEVICE_TIMEOUT = 30000;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const randomId = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
  const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));

  async function derive(secret) {
    if (!SECRET_FORMAT.test(secret)) throw new Error("Secret invalide");
    const channel = hex((await sha256("gmlchrono channel " + secret)).slice(0, 16));
    const key = await crypto.subtle.importKey("raw", await sha256("gmlchrono key " + secret), "AES-GCM", false, ["encrypt", "decrypt"]);
    // "app" : vers l'application ; "tel" : vers les téléphones
    return { key, topics: { app: `gmlchrono/${channel}/app`, tel: `gmlchrono/${channel}/tel` } };
  }

  async function seal(key, direction, message) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(direction) }, key, enc.encode(JSON.stringify(message))));
    const out = new Uint8Array(12 + data.length);
    out.set(iv);
    out.set(data, 12);
    return out;
  }

  /* Renvoie null pour tout ce qui n'a pas été chiffré avec la clé de ce PC. */
  async function unseal(key, direction, bytes) {
    try {
      const data = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: enc.encode(direction) }, key, bytes.slice(12));
      return JSON.parse(dec.decode(data));
    } catch (e) {
      return null;
    }
  }

  /* ---------- MQTT 3.1.1 minimal (QoS 0), avec reconnexion ---------- */
  function mqttLink({ url, topic, WebSocketImpl, onUp, onDown, onMessage }) {
    let ws = null, up = false, closed = false, attempts = 0, retry = null, watchdog = null;
    let lastReceived = 0, buffer = new Uint8Array(0);

    const field = (value) => {
      const bytes = typeof value === "string" ? enc.encode(value) : value;
      return [bytes.length >> 8, bytes.length & 255, ...bytes];
    };
    function packet(header, body) {
      const length = [];
      let n = body.length;
      do { length.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n > 0);
      const out = new Uint8Array(1 + length.length + body.length);
      out[0] = header;
      out.set(length, 1);
      out.set(body, 1 + length.length);
      if (ws && ws.readyState === 1) ws.send(out);
    }

    function handle(type, body) {
      if (type === 2) { // CONNACK
        if (body[1] !== 0) return drop();
        packet(0x82, [0, 1, ...field(topic), 0]);
      } else if (type === 9) { // SUBACK
        if (body[2] > 2) return drop();
        up = true;
        attempts = 0;
        onUp();
      } else if (type === 3) { // PUBLISH
        onMessage(body.slice(2 + (body[0] << 8) + body[1]));
      }
    }

    function receive(chunk) {
      lastReceived = Date.now();
      const merged = new Uint8Array(buffer.length + chunk.length);
      merged.set(buffer);
      merged.set(chunk, buffer.length);
      buffer = merged;
      for (;;) {
        let length = 0, i = 1, byte = 128;
        for (; byte & 128; i++) {
          if (i >= buffer.length) return; // paquet incomplet
          if (i > 4) return drop();
          byte = buffer[i];
          length += (byte & 127) * 128 ** (i - 1);
        }
        if (length > 262144) return drop();
        if (buffer.length < i + length) return;
        const type = buffer[0] >> 4, body = buffer.slice(i, i + length);
        buffer = buffer.slice(i + length);
        handle(type, body);
      }
    }

    function drop() {
      if (!ws) return;
      const old = ws;
      ws = null;
      old.onopen = old.onmessage = old.onclose = null;
      old.onerror = () => {};
      try { old.close(); } catch (e) {}
      clearInterval(watchdog);
      buffer = new Uint8Array(0);
      const wasUp = up;
      up = false;
      if (closed) return;
      const delay = Math.min(1000 * 2 ** attempts++, 30000);
      clearTimeout(retry);
      retry = setTimeout(open, delay);
      if (wasUp) onDown();
    }

    function open() {
      if (closed) return;
      try { ws = new WebSocketImpl(url, "mqtt"); }
      catch (e) { retry = setTimeout(open, 30000); return; }
      ws.binaryType = "arraybuffer";
      lastReceived = Date.now();
      ws.onopen = () => packet(0x10, [...field("MQTT"), 4, 2, 0, 40, ...field("gc" + randomId(9))]);
      ws.onmessage = (event) => receive(new Uint8Array(event.data));
      ws.onclose = drop;
      ws.onerror = drop;
      watchdog = setInterval(() => {
        const silence = Date.now() - lastReceived;
        if (silence > (up ? 45000 : 10000)) drop();
        else if (up && silence > 15000) packet(0xc0, []); // PINGREQ
      }, 5000);
    }

    open();
    return {
      get up() { return up; },
      publish(toTopic, bytes) { if (up) packet(0x30, [...field(toTopic), ...bytes]); },
      close() {
        closed = true;
        clearTimeout(retry);
        if (up) packet(0xe0, []); // DISCONNECT
        drop();
      },
    };
  }

  /* ---------- Côté application ---------- */
  function createHost({ secret, WebSocketImpl, brokers = BROKERS, onStatus, onDevices, onCommand, onJoin }) {
    const session = randomId(8);
    const devices = new Map(); // id -> { id, userAgent, connectedAt, lastSeen, link }
    const lastSeq = new Map(); // id -> dernier numéro accepté (gardé même après un départ)
    const removed = new Set();
    let links = [], keys = null, seq = 0, closed = false, queue = Promise.resolve();
    let pendingState = null, lastState = "", stateTimer = null;

    const list = () => Array.from(devices.values(), ({ id, userAgent, connectedAt }) => ({ id, userAgent, connectedAt }));
    const status = () => { if (!closed) onStatus(links.some((l) => l.up) ? "online" : "connecting"); };

    function send(message, link) {
      queue = queue.then(async () => {
        const bytes = await seal(keys.key, "tel", { ...message, s: session, q: ++seq });
        const targets = link ? [link] : new Set(Array.from(devices.values(), (d) => d.link));
        for (const target of targets) target.publish(keys.topics.tel, bytes);
      }).catch(() => {});
      return queue;
    }

    function forget(id) {
      if (devices.delete(id)) onDevices(list());
    }

    async function receive(link, bytes) {
      const m = await unseal(keys.key, "app", bytes);
      if (closed || !m || typeof m.id !== "string" || !/^[0-9a-f]{16}$/.test(m.id)) return;
      if (removed.has(m.id)) return void send({ t: "removed", to: m.id }, link);
      // "hello" n'enregistre rien : seul un message de la session en cours prouve qu'il est récent.
      if (m.t === "hello") return void send({ t: "welcome", to: m.id, nonce: m.nonce }, link);
      if (m.s !== session) return void send({ t: "resync", to: m.id }, link);
      if (!Number.isSafeInteger(m.q) || m.q <= (lastSeq.get(m.id) || 0)) return;
      lastSeq.set(m.id, m.q);
      if (m.t === "bye") return forget(m.id);

      const known = devices.get(m.id);
      if (known) {
        known.lastSeen = Date.now();
        known.link = link;
      } else {
        devices.set(m.id, {
          id: m.id, link, lastSeen: Date.now(), connectedAt: new Date().toISOString(),
          userAgent: String(m.ua || "").slice(0, 300),
        });
        onDevices(list());
        lastState = "";
        onJoin();
      }
      if (m.t === "ping") send({ t: "pong", to: m.id }, link);
      else if (m.t === "cmd" && m.d && typeof m.d.cmd === "string") onCommand(m.d);
    }

    const sweep = setInterval(() => {
      for (const d of devices.values()) if (Date.now() - d.lastSeen > DEVICE_TIMEOUT) forget(d.id);
    }, 5000);

    derive(secret).then((k) => {
      if (closed) return;
      keys = k;
      links = brokers.map((url) => {
        let order = Promise.resolve(); // déchiffrement asynchrone : garder l'ordre d'arrivée
        const link = mqttLink({
          url, topic: k.topics.app, WebSocketImpl, onUp: status, onDown: status,
          onMessage: (bytes) => { order = order.then(() => receive(link, bytes)).catch(() => {}); },
        });
        return link;
      });
      status();
    });

    return {
      /* L'application pousse son état 5 fois par seconde : n'envoyer que ce qui change. */
      sendState(state) {
        if (!devices.size) return;
        pendingState = JSON.stringify(state);
        if (pendingState === lastState || stateTimer) return;
        stateTimer = setTimeout(() => {
          stateTimer = null;
          if (pendingState === lastState) return;
          lastState = pendingState;
          send({ t: "state", d: JSON.parse(pendingState) });
        }, 120);
      },
      devices: list,
      remove(id) {
        const device = devices.get(id);
        if (!device) return false;
        removed.add(id);
        send({ t: "removed", to: id }, device.link);
        forget(id);
        return true;
      },
      async close() {
        if (closed) return;
        if (devices.size) await send({ t: "closed" });
        closed = true;
        clearInterval(sweep);
        clearTimeout(stateTimer);
        links.forEach((l) => l.close());
        devices.clear();
        onDevices([]);
      },
    };
  }

  /* ---------- Côté téléphone ---------- */
  function createPhone({ secret, WebSocketImpl, brokers = BROKERS, userAgent, onStatus, onState }) {
    const id = randomId(8);
    let keys = null, link = null, broker = 0, session = null, nonce = null, seq = 0, seen = 0;
    let lastHeard = 0, helloAt = 0, searchingSince = 0, pingAt = 0, closed = false;
    let outgoing = Promise.resolve();

    function send(message) {
      const target = link;
      outgoing = outgoing.then(async () => {
        if (target) target.publish(keys.topics.app, await seal(keys.key, "app", { ...message, id }));
      }).catch(() => {});
    }
    const sendInSession = (message) => send({ ...message, s: session, q: ++seq, ua: userAgent });

    function hello() {
      session = null;
      nonce = randomId(8);
      helloAt = Date.now();
      send({ t: "hello", nonce });
    }
    function lost() {
      if (session) onStatus("searching");
      session = null;
      searchingSince = Date.now();
    }
    function ping() {
      pingAt = Date.now();
      sendInSession({ t: "ping" });
    }

    async function receive(from, bytes) {
      const m = await unseal(keys.key, "tel", bytes);
      if (closed || from !== link || !m) return;
      if (m.to && m.to !== id) return;
      if (m.t === "welcome") {
        if (session || !nonce || m.nonce !== nonce) return;
        session = m.s;
        seen = m.q;
        nonce = null;
        lastHeard = Date.now();
        onStatus("connected");
        return ping(); // s'inscrit dans la liste des appareils
      }
      if (m.t === "resync") { if (session && Date.now() - helloAt > 2000) { lost(); hello(); } return; }
      if (m.s !== session || !(m.q > seen)) return;
      seen = m.q;
      lastHeard = Date.now();
      if (m.t === "state") onState(m.d);
      else if (m.t === "closed") lost();
      else if (m.t === "removed") { api.close(); onStatus("removed"); }
    }

    function connect() {
      if (link) link.close();
      searchingSince = Date.now();
      let order = Promise.resolve();
      const current = mqttLink({
        url: brokers[broker], topic: keys.topics.tel, WebSocketImpl,
        onUp: () => { if (current === link || !link) { searchingSince = Date.now(); hello(); } },
        onDown: () => { if (current === link) lost(); },
        onMessage: (bytes) => { order = order.then(() => receive(current, bytes)).catch(() => {}); },
      });
      link = current;
    }

    function tick() {
      if (closed || !keys) return;
      const now = Date.now();
      if (session) {
        if (now - lastHeard > 25000) { lost(); hello(); }
        else if (now - pingAt > 10000) ping();
      } else if (now - searchingSince > 9000) {
        broker = (broker + 1) % brokers.length; // l'application écoute peut-être sur l'autre relais
        connect();
      } else if (link.up && now - helloAt > 3000) hello();
    }
    const timer = setInterval(tick, 1000);

    const api = {
      get connected() { return !!session; },
      command(cmd) { if (session) sendInSession({ t: "cmd", d: cmd }); },
      bye() { if (session) sendInSession({ t: "bye" }); },
      /* Retour sur la page (téléphone rallumé) : la liaison est probablement morte. */
      wake() {
        if (closed || !keys) return;
        if (session && link.up && Date.now() - lastHeard < 5000) return;
        lost();
        connect();
      },
      close() { closed = true; session = null; clearInterval(timer); if (link) link.close(); },
    };
    onStatus("searching");
    derive(secret).then((k) => { keys = k; if (!closed) connect(); }, () => onStatus("invalid"));
    return api;
  }

  return { BROKERS, SECRET_FORMAT, createHost, createPhone, derive, seal, unseal };
});
