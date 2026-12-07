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
    const map = ctx.inputMaps.get(event.reportId);
    if (!map) return;
    const values = decodeInput(map, event.data);

    for (const [usage, { value, isAbsolute }] of values) {
      const name = USAGE_NAMES[usage];
      if (!name) continue;
      const previous = ctx.lastValues.has(usage) ? ctx.lastValues.get(usage) : 0;
      ctx.lastValues.set(usage, value);
      if (value === previous) continue;

      const rising = value !== 0 && previous === 0;
      log(`${ctx.label} : ${name} ${previous} → ${value}${isAbsolute ? '' : ' (relatif)'}`);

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
      case USAGE.RINGER: return callState.ringing ? 1 : 0;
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
  async function attach(device) {
    if (devices.has(device)) return;
    const telephony = collectTelephonyCollections(device.collections);
    if (!telephony.length) return;

    const ctx = {
      device,
      label: `${device.productName || 'Casque'} (${device.vendorId.toString(16).padStart(4, '0')}:${device.productId.toString(16).padStart(4, '0')})`,
      inputMaps: new Map(),
      outputMaps: [],
      lastValues: new Map(),
    };
    for (const c of telephony) {
      for (const r of c.inputReports || []) ctx.inputMaps.set(r.reportId, mapReport(r));
      for (const r of c.outputReports || []) ctx.outputMaps.push(mapReport(r));
    }

    try {
      if (!device.opened) await device.open();
    } catch (err) {
      log(`${ctx.label} : ouverture impossible (${err.message}). Sous Linux, vérifier la règle udev.`);
      return;
    }

    ctx.onInput = event => handleInput(ctx, event);
    device.addEventListener('inputreport', ctx.onInput);
    devices.set(device, ctx);
    log(`${ctx.label} connecté (${ctx.inputMaps.size} rapport(s) d'entrée, ${ctx.outputMaps.length} de sortie)`);
    sendState(ctx);
  }

  function detach(device) {
    const ctx = devices.get(device);
    if (!ctx) return;
    device.removeEventListener('inputreport', ctx.onInput);
    devices.delete(device);
    log(`${ctx.label} déconnecté`);
  }

  navigator.hid.addEventListener('connect', e => attach(e.device));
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
