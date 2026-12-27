export const pad = (n) => String(n).padStart(2, "0");

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));

export const cleanCode = (v) =>
  String(v || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 16);

export const genLessonCode = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "TT-";
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
};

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
  const text = `tt-multi-v3:${String(str)}`;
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
  setTimeout(() => el.remove(), 2900);
}

let audioCtx = null;
export function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch (_) {}
}

export function playChime(kind = "lesson", enabled = true) {
  if (!enabled) return;
  try {
    unlockAudio();
    if (!audioCtx) return;
    const notes = kind === "break" ? [659.25, 880] : [523.25, 659.25, 783.99];
    const t0 = audioCtx.currentTime;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0.001, t0 + i * 0.22);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + i * 0.22 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.22 + 0.45);
      osc.connect(g);
      g.connect(audioCtx.destination);
      osc.start(t0 + i * 0.22);
      osc.stop(t0 + i * 0.22 + 0.5);
    });
  } catch (_) {}
}

export function buildHourOptionsHtml(selectedHour, from = 6, to = 24) {
  const opts = [];
  for (let h = from; h <= to; h++) {
    opts.push(`<option value="${h}" ${Number(selectedHour) === h ? "selected" : ""}>${pad(h)}:00</option>`);
  }
  return opts.join("");
}
