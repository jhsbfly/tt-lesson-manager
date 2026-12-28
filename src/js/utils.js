export const pad = (n) => String(n).padStart(2, "0");

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));

export const localDateStr = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const localMonthStr = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

export const fmtHMS = (d = new Date()) =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export const parseDate = (s) => {
  const [y, m, d] = String(s || localDateStr()).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
};

export const addDays = (s, delta) => {
  const dt = parseDate(s);
  dt.setDate(dt.getDate() + delta);
  return localDateStr(dt);
};

export const shiftMonth = (ym, delta) => {
  const [y, m] = String(ym || localMonthStr()).split("-").map(Number);
  return localMonthStr(new Date(y, (m || 1) - 1 + delta, 1, 12, 0, 0));
};

export const dayKo = ["일", "월", "화", "수", "목", "금", "토"];
export const getDayKo = (s) => dayKo[parseDate(s).getDay()] || "";

export const toMin = (hm) => {
  const [h, m] = String(hm || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const toHM = (m) => {
  const t = Math.max(0, Math.round(m));
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

export const fmtClock = (m) => {
  const t = Math.max(0, Math.round(m));
  const h = Math.floor(t / 60);
  return h >= 24 ? `${pad(h % 24)}:${pad(t % 60)}(+1)` : `${pad(h)}:${pad(t % 60)}`;
};

export const fmtCountdown = (sec) => {
  const a = Math.abs(Math.floor(sec));
  return `${sec < 0 ? "-" : ""}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
};

export const genId = (prefix = "id") =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

export const getLogType = (l) =>
  l && (l.recordType === "absent" || l.recordType === "cancel") ? l.recordType : "lesson";

export const isBlockCancelLog = (l) =>
  getLogType(l) === "cancel" &&
  (l.cancelScope === "day" ||
    String(l.studentName || "").startsWith("강사 결강") ||
    l.studentName === "시간 결강");

export function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

export async function sha256(str) {
  const text = `tt-multi-v4:${String(str)}`;
  if (window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h) ^ text.charCodeAt(i);
  return "fb_" + (h >>> 0).toString(16);
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (_) {}
  document.body.removeChild(ta);
  return ok;
}

export function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toast(msg, type = "info") {
  const wrap = document.getElementById("toastWrap");
  if (!wrap) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

export function buildHourOptionsHtml(selectedHour, from = 6, to = 24) {
  const opts = [];
  for (let h = from; h <= to; h++) {
    opts.push(`<option value="${h}" ${Number(selectedHour) === h ? "selected" : ""}>${pad(h)}:00</option>`);
  }
  return opts.join("");
}

/* =========================================================================
 * Mobile Mute-Safe Audio (<audio> WAV Loop + AudioSession), Vibration, Flash & Wake Lock
 * Supports 1회(0) / 10초 / 20초 / 30초 continuous alarm with instant stop.
 * ========================================================================= */
let audioCtx = null;
let sharedAudioEl = null;
const wavUrlCache = {};

let alarmStopTimeout = null;
let alarmVibrateInterval = null;
let alarmFallbackInterval = null;
let alarmActive = false;
const alarmStateListeners = new Set();

function notifyAlarmState() {
  for (const cb of alarmStateListeners) {
    try {
      cb(alarmActive);
    } catch (_) {}
  }
}

export function isAlarmRinging() {
  return alarmActive;
}

export function onAlarmStateChange(cb) {
  if (typeof cb === "function") alarmStateListeners.add(cb);
  return () => alarmStateListeners.delete(cb);
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

function buildChimeWavUrl(kind) {
  if (wavUrlCache[kind]) return wavUrlCache[kind];
  const sampleRate = 22050;
  const notes =
    kind === "silent"
      ? [{ freq: 440, start: 0, dur: 0.04, amp: 0.0 }]
      : kind === "break"
      ? [
          { freq: 659.25, start: 0.0, dur: 0.32, amp: 0.72 },
          { freq: 880.0, start: 0.24, dur: 0.52, amp: 0.78 },
        ]
      : [
          { freq: 523.25, start: 0.0, dur: 0.28, amp: 0.75 },
          { freq: 659.25, start: 0.22, dur: 0.28, amp: 0.78 },
          { freq: 783.99, start: 0.44, dur: 0.28, amp: 0.82 },
          { freq: 1046.5, start: 0.66, dur: 0.65, amp: 0.85 },
        ];

  // Include ~0.5s clean pause at the tail so looping sounds rhythmic and clear
  const totalSec = kind === "silent" ? 0.05 : kind === "break" ? 1.35 : 1.9;
  const numSamples = Math.floor(sampleRate * totalSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sum = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.dur) {
        const localT = t - n.start;
        const attack = Math.min(1, localT / 0.015);
        const decay = Math.exp(-3.2 * (localT / n.dur));
        const wave =
          Math.sin(2 * Math.PI * n.freq * localT) * 0.75 +
          Math.sin(2 * Math.PI * n.freq * 2 * localT) * 0.25;
        sum += wave * n.amp * attack * decay;
      }
    }
    const clamped = Math.max(-0.98, Math.min(0.98, sum));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const url = URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
  wavUrlCache[kind] = url;
  return url;
}

function ensureAudioSession() {
  try {
    if ("audioSession" in navigator && navigator.audioSession) {
      navigator.audioSession.type = "playback";
    }
  } catch (_) {}
}

function getAudioElement() {
  if (!sharedAudioEl) {
    sharedAudioEl = document.createElement("audio");
    sharedAudioEl.setAttribute("playsinline", "");
    sharedAudioEl.preload = "auto";
    sharedAudioEl.volume = 1.0;
  }
  return sharedAudioEl;
}

export function unlockAudio() {
  ensureAudioSession();
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch (_) {}
  try {
    const el = getAudioElement();
    if (!el.src) {
      el.loop = false;
      el.src = buildChimeWavUrl("silent");
      const p = el.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
  } catch (_) {}
}

function playWebAudioFallback(kind) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const notes = kind === "break" ? [659.25, 880] : [523.25, 659.25, 783.99, 1046.5];
    const t0 = audioCtx.currentTime;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.001, t0 + i * 0.22);
      g.gain.exponentialRampToValueAtTime(0.35, t0 + i * 0.22 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.22 + 0.45);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(t0 + i * 0.22);
      osc.stop(t0 + i * 0.22 + 0.5);
    });
  } catch (_) {}
}

export function triggerVibration(kind = "lesson") {
  try {
    if ("vibrate" in navigator) {
      const pattern = kind === "break" ? [220, 120, 220] : [280, 110, 280, 110, 480];
      navigator.vibrate(pattern);
    }
  } catch (_) {}
}

export function stopAlarm() {
  if (alarmStopTimeout) {
    clearTimeout(alarmStopTimeout);
    alarmStopTimeout = null;
  }
  if (alarmVibrateInterval) {
    clearInterval(alarmVibrateInterval);
    alarmVibrateInterval = null;
  }
  if (alarmFallbackInterval) {
    clearInterval(alarmFallbackInterval);
    alarmFallbackInterval = null;
  }
  try {
    if (sharedAudioEl) {
      sharedAudioEl.loop = false;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    }
  } catch (_) {}
  try {
    if ("vibrate" in navigator) navigator.vibrate(0);
  } catch (_) {}

  if (alarmActive) {
    alarmActive = false;
    notifyAlarmState();
  }
}

export function playChime(kind = "lesson", enabled = true, durationSec = 0) {
  stopAlarm();
  const dur = Math.max(0, Number(durationSec) || 0);
  const continuous = dur > 0;

  triggerVibration(kind);
  if (continuous) {
    alarmActive = true;
    notifyAlarmState();
    alarmVibrateInterval = setInterval(() => triggerVibration(kind), 2100);
    alarmStopTimeout = setTimeout(() => stopAlarm(), dur * 1000);
  }

  if (!enabled) return;
  ensureAudioSession();

  const startFallback = () => {
    playWebAudioFallback(kind);
    if (continuous && !alarmFallbackInterval) {
      alarmFallbackInterval = setInterval(
        () => playWebAudioFallback(kind),
        kind === "break" ? 1350 : 1900
      );
    }
  };

  try {
    const el = getAudioElement();
    el.pause();
    el.loop = continuous;
    el.src = buildChimeWavUrl(kind);
    el.currentTime = 0;
    el.volume = 1.0;
    el.onended = () => {
      if (!continuous && alarmActive) {
        alarmActive = false;
        notifyAlarmState();
      }
    };
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => startFallback());
    }
  } catch (_) {
    startFallback();
  }
}

export function showVisualFlashAlert({ kind = "lesson", title, subtitle }) {
  const overlay = document.getElementById("flashOverlay");
  if (!overlay) return;
  overlay.classList.toggle("is-break", kind === "break");
  document.getElementById("flashIcon").textContent = kind === "break" ? "☕" : "🔔";
  document.getElementById("flashTitle").textContent =
    title || (kind === "break" ? "휴식 시간이 종료되었습니다!" : "레슨 시간이 종료되었습니다!");
  document.getElementById("flashSub").textContent = subtitle || "";
  overlay.classList.remove("hidden");
}

export function hideVisualFlashAlert() {
  stopAlarm();
  document.getElementById("flashOverlay")?.classList.add("hidden");
}

/* ===================== Screen Wake Lock ===================== */
let wakeLockSentinel = null;

function updateWakeLockBadge() {
  const el = document.getElementById("wakeLockBadge");
  if (el) el.classList.toggle("hidden", !wakeLockSentinel);
}

export async function syncScreenWakeLock(shouldKeepAwake) {
  if (!("wakeLock" in navigator) || !navigator.wakeLock) return;
  try {
    if (shouldKeepAwake && !document.hidden) {
      if (!wakeLockSentinel) {
        wakeLockSentinel = await navigator.wakeLock.request("screen");
        wakeLockSentinel.addEventListener("release", () => {
          wakeLockSentinel = null;
          updateWakeLockBadge();
        });
        updateWakeLockBadge();
      }
    } else if (!shouldKeepAwake && wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
      updateWakeLockBadge();
    }
  } catch (_) {
    wakeLockSentinel = null;
    updateWakeLockBadge();
  }
}


const AVATAR_PALETTES = [
  { bg: "#ccfbf1", fg: "#0f766e" },
  { bg: "#e0e7ff", fg: "#3730a3" },
  { bg: "#fef3c7", fg: "#b45309" },
  { bg: "#ffe4e6", fg: "#be123c" },
  { bg: "#e0f2fe", fg: "#0369a1" },
  { bg: "#ede9fe", fg: "#6d28d9" },
  { bg: "#dcfce7", fg: "#15803d" },
  { bg: "#ffedd5", fg: "#c2410c" },
];

export function getAvatarMeta(name) {
  const clean = String(name || "?").trim();
  const initial = clean ? clean.slice(0, 1) : "?";
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  const palette = AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
  return { initial, bg: palette.bg, fg: palette.fg };
}
