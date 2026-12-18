/**
 * CelyaVox - Pilote casque USB (HID Téléphonie)
 *
 * Tourne dans une fenêtre Electron cachée (headset.html) et utilise WebHID.
 * Compatible avec les casques qui exposent la page HID "Telephony" (0x0B) :
 * Jabra, Poly/Plantronics, EPOS/Sennheiser, Yealink, ...
 *
 * Entrées casque  → événements envoyés au processus principal :
 *   hook   { offHook: bool }  bouton/état décroché-raccroché (Hook Switch, absolu)
 *   hook   { toggle: true }   bouton décroché-raccroché à bascule (Hook Switch, relatif)
 *   mute   {}                 bouton muet (Phone Mute, front montant)
 *   reject {}                 bouton rejet/fin d'appel (Drop)
 *
 * État de l'appel (reçu de la page) → voyants et sonnerie du casque :
 *   { ringing, offHook, muted } → LED Off-Hook, LED Ring, Ringer, LED Mute
 */
(function () {
  'use strict';

  const bridge = window.headsetBridge;
  const log = (...args) => {
    const msg = args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    console.log('[Headset]', msg);
    if (bridge) bridge.log(msg);
  };

  if (!navigator.hid) {
    log('WebHID indisponible : gestion du casque désactivée');
    return;
  }

  // Usages HID étendus : (page << 16) | id
  const U = (page, id) => ((page << 16) | id) >>> 0;
  const PAGE_TELEPHONY = 0x0B;
  const USAGE = {
    HOOK_SWITCH: U(0x0B, 0x20),
    PHONE_MUTE: U(0x0B, 0x2F),
    DROP: U(0x0B, 0x26),
    LINE_BUSY: U(0x0B, 0x97),
    RINGER: U(0x0B, 0x9E),
    LED_MUTE: U(0x08, 0x09),
    LED_OFF_HOOK: U(0x08, 0x17),
    LED_RING: U(0x08, 0x18),
    LED_HOLD: U(0x08, 0x20),
  };
  const USAGE_NAMES = Object.fromEntries(Object.entries(USAGE).map(([k, v]) => [v, k]));

  let callState = { ringing: false, offHook: false, muted: false };
  const devices = new Map(); // HIDDevice -> contexte

  // ------------------------------------------------------------------
  // Analyse des descripteurs de rapports
  // ------------------------------------------------------------------
  function collectTelephonyCollections(collections, out = [], inTelephony = false) {
    for (const c of collections || []) {
      const isTel = inTelephony || c.usagePage === PAGE_TELEPHONY;
      if (isTel) out.push(c);
      collectTelephonyCollections(c.children, out, isTel);
    }
    return out;
  }

  function mapReport(report) {
    const fields = [];
    let bit = 0;
    for (const item of report.items || []) {
      const size = item.reportSize;
      const count = item.reportCount;
      let usages = [];
      if (item.isRange) {
        for (let u = item.usageMinimum; u <= item.usageMaximum && usages.length < 1024; u++) usages.push(u >>> 0);
      } else {
        usages = (item.usages || []).map(u => u >>> 0);
      }
      if (item.isArray) {
        fields.push({ array: true, bitOffset: bit, size, count, usages, logicalMin: item.logicalMinimum || 0 });
      } else if (!item.isConstant) {
        for (let i = 0; i < count; i++) {
          if (!usages.length) break;
          const usage = usages[Math.min(i, usages.length - 1)];
          fields.push({ usage, bitOffset: bit + i * size, size, isAbsolute: item.isAbsolute });
        }
      }
      bit += size * count;
    }
    return { reportId: report.reportId, fields, byteLength: Math.ceil(bit / 8) };
  }

  const hex = view => Array.from(
    new Uint8Array(view.buffer, view.byteOffset || 0, view.byteLength),
    b => b.toString(16).padStart(2, '0')
  ).join(' ');
  const usageHex = u => `0x${(u >>> 16).toString(16).padStart(4, '0')}:0x${(u & 0xFFFF).toString(16).padStart(4, '0')}`;

  // Résumé du descripteur : collections, rapports et usages (diagnostic)
  function describeDevice(device) {
    const lines = [];
    const usagesOf = r => (r.items || []).flatMap(it =>
      it.isRange ? [`${usageHex(it.usageMinimum >>> 0)}..${usageHex(it.usageMaximum >>> 0)}`]
                 : (it.usages || []).map(u => USAGE_NAMES[u >>> 0] || usageHex(u >>> 0))
    ).join(',');
    const walk = (cs, depth) => {
      for (const c of cs || []) {
        lines.push(`${'  '.repeat(depth)}collection ${usageHex(((c.usagePage << 16) | c.usage) >>> 0)}`);
        for (const r of c.inputReports || []) lines.push(`${'  '.repeat(depth + 1)}entrée ${r.reportId}: ${usagesOf(r)}`);
        for (const r of c.outputReports || []) lines.push(`${'  '.repeat(depth + 1)}sortie ${r.reportId}: ${usagesOf(r)}`);
        for (const r of c.featureReports || []) lines.push(`${'  '.repeat(depth + 1)}feature ${r.reportId}: ${usagesOf(r)}`);
        walk(c.children, depth + 1);
      }
    };
    walk(device.collections, 0);
    return lines.join('\n');
  }

  function readBits(view, bitOffset, size) {
    let value = 0;
    for (let k = 0; k < size; k++) {
      const pos = bitOffset + k;
      const byte = pos >> 3;
      if (byte >= view.byteLength) break;
      if (view.getUint8(byte) & (1 << (pos & 7))) value |= (1 << k);
    }
    return value;
  }

  function writeBits(bytes, bitOffset, size, value) {
    for (let k = 0; k < size; k++) {
      const pos = bitOffset + k;
      const byte = pos >> 3;
      if (byte >= bytes.length) break;
      if (value & (1 << k)) bytes[byte] |= (1 << (pos & 7));
      else bytes[byte] &= ~(1 << (pos & 7));
    }
  }

  // Valeurs { usage -> { value, isAbsolute } } d'un rapport d'entrée
  function decodeInput(map, view) {
    const values = new Map();
    for (const f of map.fields) {
      if (f.array) {
        for (const u of f.usages) if (!values.has(u)) values.set(u, { value: 0, isAbsolute: true });
        for (let i = 0; i < f.count; i++) {
          const raw = readBits(view, f.bitOffset + i * f.size, f.size);
          if (raw === 0 && f.logicalMin > 0) continue; // 0 = aucune touche
          const idx = raw - f.logicalMin;
          if (idx >= 0 && idx < f.usages.length && (f.usages[idx] & 0xFFFF) !== 0) {
            values.set(f.usages[idx], { value: 1, isAbsolute: true });
          }
        }
      } else {
        values.set(f.usage, { value: readBits(view, f.bitOffset, f.size), isAbsolute: f.isAbsolute });
      }
    }
    return values;
  }

  // ------------------------------------------------------------------
  // Entrées casque
  // ------------------------------------------------------------------
  function handleInput(ctx, event) {
    // Diagnostic : chaque rapport reçu est journalisé brut, pour pouvoir
    // analyser les casques dont les boutons ne sont pas reconnus.
    log(`${ctx.label} : rapport d'entrée ${event.reportId} [${hex(event.data)}]`);
    const map = ctx.inputMaps.get(event.reportId);
    if (!map) {
      log(`${ctx.label} : rapport ${event.reportId} absent du descripteur, ignoré`);
      return;
    }
    const values = decodeInput(map, event.data);

    for (const [usage, { value, isAbsolute }] of values) {
      const name = USAGE_NAMES[usage];
      const previous = ctx.lastValues.has(usage) ? ctx.lastValues.get(usage) : 0;
      ctx.lastValues.set(usage, value);
      if (value === previous) continue;

      const rising = value !== 0 && previous === 0;
      log(`${ctx.label} : ${name || usageHex(usage)} ${previous} → ${value}${isAbsolute ? '' : ' (relatif)'}`);
      if (!name) continue;

      switch (usage) {
        case USAGE.HOOK_SWITCH:
          if (isAbsolute) emit('hook', { offHook: value !== 0 });
          else if (rising) emit('hook', { toggle: true });
          break;
        case USAGE.PHONE_MUTE:
          if (rising) emit('mute', {});
          break;
        case USAGE.DROP:
          if (rising) emit('reject', {});
          break;
        // LINE_BUSY n'est pas un bouton : c'est un indicateur d'état que
        // certains casques (Yealink UH48...) lèvent au décroché, juste avant
        // HOOK_SWITCH. Le traiter comme un rejet raccrochait l'appel entrant.
        // Il reste listé dans USAGE pour apparaître dans les logs.
        default:
          break;
      }
    }
  }

  function emit(event, payload) {
    log(`→ ${event} ${JSON.stringify(payload)}`);
    if (bridge) bridge.emit(event, payload);
  }

  // ------------------------------------------------------------------
  // Sorties casque (voyants, sonnerie)
  // ------------------------------------------------------------------
  function outputValueFor(usage) {
    switch (usage) {
      case USAGE.LED_OFF_HOOK: return callState.offHook ? 1 : 0;
      case USAGE.LED_RING: return callState.ringing ? 1 : 0;
      // Sonnerie interne du casque : désactivée. L'application joue déjà sa
      // propre sonnerie, et de nombreux casques (Jabra, Yealink...) forcent
      // leur volume audio au maximum pendant leur sonnerie interne, ce que
      // l'OS voit comme un changement de volume du périphérique de sortie.
      // On n'utilise que le voyant (LED_RING) pour signaler l'appel.
      case USAGE.RINGER: return 0;
      case USAGE.LED_MUTE: return (callState.offHook && callState.muted) ? 1 : 0;
      case USAGE.LED_HOLD: return 0;
      default: return null;
    }
  }

  async function sendState(ctx) {
    for (const map of ctx.outputMaps) {
      const bytes = new Uint8Array(map.byteLength);
      let relevant = false;
      for (const f of map.fields) {
        if (f.array) continue;
        const v = outputValueFor(f.usage);
        if (v === null) continue;
        writeBits(bytes, f.bitOffset, f.size, v);
        relevant = true;
      }
      if (!relevant) continue;
      log(`${ctx.label} : rapport de sortie ${map.reportId} [${hex(new DataView(bytes.buffer))}]`);
      try {
        await ctx.device.sendReport(map.reportId, bytes);
      } catch (err) {
        log(`${ctx.label} : échec d'envoi du rapport ${map.reportId} : ${err.message}`);
      }
    }
  }

  // ------------------------------------------------------------------
  // Gestion des périphériques
  // ------------------------------------------------------------------
  // Au branchement à chaud, l'événement 'connect' arrive avant que le
  // périphérique soit complet / utilisable :
  //  - Windows : chaque collection HID (Téléphonie, Consumer, ...) est un
  //    périphérique Windows distinct, que Chromium regroupe au fil de leur
  //    apparition. Au 'connect', device.collections peut ne pas encore
  //    contenir la collection Téléphonie, et aucun événement ne signale
  //    l'arrivée des suivantes → on attend que les collections se stabilisent.
  //  - Linux : l'ACL udev "uaccess" sur /dev/hidraw* peut ne pas être posée,
  //    open() échoue → on réessaie l'ouverture.
  const OPEN_RETRY_DELAYS = [0, 250, 500, 1000, 2000, 3000];
  const SETTLE_POLL_MS = 250;
  const SETTLE_MAX_MS = 5000;
  const attaching = new Set(); // HIDDevice en cours d'ouverture
  const settling = new Set();  // HIDDevice branchés, en attente de stabilisation
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function collectionsSignature(device) {
    const walk = cs => (cs || []).map(c =>
      `${c.usagePage}:${c.usage}[${(c.inputReports || []).length},${(c.outputReports || []).length}](${walk(c.children)})`
    ).join(';');
    return walk(device.collections);
  }

  // Attend que la collection Téléphonie soit présente et que la liste des
  // collections n'évolue plus, puis attache le périphérique.
  async function attachWhenSettled(device) {
    if (devices.has(device) || attaching.has(device) || settling.has(device)) return;
    settling.add(device);
    try {
      let previous = null;
      for (let waited = 0; waited <= SETTLE_MAX_MS; waited += SETTLE_POLL_MS) {
        await sleep(SETTLE_POLL_MS);
        if (!settling.has(device)) return; // débranché entre-temps
        const sig = collectionsSignature(device);
        const hasTelephony = collectTelephonyCollections(device.collections).length > 0;
        if (hasTelephony && sig === previous) break;
        previous = sig;
      }
    } finally {
      settling.delete(device);
    }
    await attach(device);
  }

  async function openWithRetry(device, label) {
    let lastErr = null;
    for (let i = 0; i < OPEN_RETRY_DELAYS.length; i++) {
      if (OPEN_RETRY_DELAYS[i]) await sleep(OPEN_RETRY_DELAYS[i]);
      if (!attaching.has(device)) return false; // débranché entre-temps
      try {
        if (!device.opened) await device.open();
        if (i > 0) log(`${label} : ouvert après ${i + 1} tentative(s)`);
        return true;
      } catch (err) {
        lastErr = err;
      }
    }
    log(`${label} : ouverture impossible (${lastErr && lastErr.message}). Sous Linux, vérifier la règle udev ; sous Windows, vérifier qu'aucun autre logiciel (Jabra Direct, Poly Lens...) ne bloque le casque.`);
    return false;
  }

  async function attach(device) {
    if (devices.has(device) || attaching.has(device)) return;
    const telephony = collectTelephonyCollections(device.collections);
    if (!telephony.length) return; // pas un périphérique de téléphonie

    const ctx = {
      device,
      label: `${device.productName || 'Casque'} (${device.vendorId.toString(16).padStart(4, '0')}:${device.productId.toString(16).padStart(4, '0')})`,
      inputMaps: new Map(),
      outputMaps: [],
      lastValues: new Map(),
    };
    // Entrées : tous les rapports du périphérique (certains casques placent le
    // Hook Switch dans un rapport décrit hors de la collection Téléphonie).
    // Seuls les usages connus déclenchent une action.
    const walkInputs = cs => {
      for (const c of cs || []) {
        for (const r of c.inputReports || []) {
          if (!ctx.inputMaps.has(r.reportId)) ctx.inputMaps.set(r.reportId, mapReport(r));
        }
        walkInputs(c.children);
      }
    };
    walkInputs(device.collections);
    // Sorties : uniquement celles de la collection Téléphonie (voyants)
    for (const c of telephony) {
      for (const r of c.outputReports || []) ctx.outputMaps.push(mapReport(r));
    }
    log(`${ctx.label} descripteur :\n${describeDevice(device)}`);

    attaching.add(device);
    let opened;
    try {
      opened = await openWithRetry(device, ctx.label);
    } finally {
      attaching.delete(device);
    }
    if (!opened) return;

    ctx.onInput = event => handleInput(ctx, event);
    device.addEventListener('inputreport', ctx.onInput);
    devices.set(device, ctx);
    log(`${ctx.label} connecté (${ctx.inputMaps.size} rapport(s) d'entrée, ${ctx.outputMaps.length} de sortie)`);
    sendState(ctx);
  }

  function detach(device) {
    attaching.delete(device); // interrompt une ouverture en cours
    settling.delete(device);  // interrompt une attente de stabilisation
    const ctx = devices.get(device);
    if (!ctx) return;
    device.removeEventListener('inputreport', ctx.onInput);
    devices.delete(device);
    log(`${ctx.label} déconnecté`);
  }

  navigator.hid.addEventListener('connect', e => {
    const d = e.device;
    log(`branchement détecté : ${d.productName || 'périphérique HID'} (${d.vendorId.toString(16).padStart(4, '0')}:${d.productId.toString(16).padStart(4, '0')}), collections ${collectionsSignature(d) || 'aucune'}`);
    attachWhenSettled(d);
    // Filet de sécurité : selon l'OS, la collection Téléphonie peut arriver
    // sous un autre objet HIDDevice ; on réexamine la liste une fois stable.
    setTimeout(() => {
      navigator.hid.getDevices()
        .then(list => list.forEach(dev => attachWhenSettled(dev)))
        .catch(err => log(`getDevices a échoué : ${err.message}`));
    }, SETTLE_MAX_MS + 1000);
  });
  navigator.hid.addEventListener('disconnect', e => detach(e.device));

  if (bridge) {
    bridge.onCallState(state => {
      const next = {
        ringing: !!(state && state.ringing),
        offHook: !!(state && state.offHook),
        muted: !!(state && state.muted),
      };
      if (next.ringing === callState.ringing && next.offHook === callState.offHook && next.muted === callState.muted) return;
      callState = next;
      log(`état appel ${JSON.stringify(callState)}`);
      for (const ctx of devices.values()) sendState(ctx);
    });
  }

  navigator.hid.getDevices()
    .then(list => {
      log(`${list.length} périphérique(s) HID autorisé(s)`);
      return Promise.all(list.map(attach));
    })
    .catch(err => log(`getDevices a échoué : ${err.message}`));
})();
