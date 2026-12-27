import { localDateStr, pad, toHM, toMin } from "./utils.js";
import { getCurrentLesson } from "./state.js";

export function checkOverlap(map, startTime, times, ignoreKeys = [], lessonOverride = null) {
  const lesson = lessonOverride || getCurrentLesson() || { startHour: 18, endHour: 22 };
  const ign = new Set(Array.isArray(ignoreKeys) ? ignoreKeys : [ignoreKeys].filter(Boolean));
  const startM = toMin(startTime);
  const minB = Number(lesson.startHour ?? 18) * 60;
  const maxB = Number(lesson.endHour ?? 22) * 60;

  if (startM < minB || startM + times * 15 > maxB) {
    return `운영 시간(${pad(lesson.startHour)}:00~${pad(lesson.endHour)}:00)을 벗어납니다.`;
  }

  const need = new Set([toHM(startM)]);
  if (times === 2) need.add(toHM(startM + 15));

  for (const b of Object.values(map || {})) {
    if (!b || ign.has(b.startTime)) continue;
    if (!["booked", "active", "done", "absent", "cancelled"].includes(b.status)) continue;
    const bs = toMin(b.startTime);
    const bc = Number(b.times) === 2 ? 2 : 1;
    for (let i = 0; i < bc; i++) {
      const slotKey = toHM(bs + i * 15);
      if (need.has(slotKey)) {
        if (b.status === "cancelled") return `${slotKey} 시간은 강사 결강으로 막혀 있습니다.`;
        if (b.status === "absent") return `${slotKey} 시간에 결석 표시가 남아 있습니다.`;
        return `${slotKey} 시간에 이미 예약 또는 완료 기록이 있습니다.`;
      }
    }
  }
  return null;
}

export function swapTwoBookings(map, timeA, timeB, markFirstLate = false) {
  const a = map[timeA];
  const b = map[timeB];
  if (!a || !b) throw new Error("교체할 예약을 찾을 수 없습니다.");

  const aM = toMin(timeA);
  const bM = toMin(timeB);
  const first = aM <= bM ? { ...a } : { ...b };
  const second = aM <= bM ? { ...b } : { ...a };
  if (markFirstLate) {
    if (first.startTime === timeA) first.isLate = true;
    else second.isLate = true;
  }

  const dur1 = (Number(first.times) === 2 ? 2 : 1) * 15;
  const dur2 = (Number(second.times) === 2 ? 2 : 1) * 15;
  const s1 = toMin(first.startTime);
  const s2 = toMin(second.startTime);

  delete map[first.startTime];
  delete map[second.startTime];

  if (s1 + dur1 === s2) {
    // Adjacent block swap preserves 15-min & 30-min lengths
    const newSecondStart = toHM(s1);
    const newFirstStart = toHM(s1 + dur2);
    map[newSecondStart] = { ...second, startTime: newSecondStart };
    map[newFirstStart] = { ...first, startTime: newFirstStart };
    return map;
  }

  if (dur1 === dur2) {
    const k1 = toHM(s1);
    const k2 = toHM(s2);
    map[k1] = { ...second, startTime: k1 };
    map[k2] = { ...first, startTime: k2 };
    return map;
  }

  const k1 = toHM(s1);
  const k2 = toHM(s2);
  const err1 = checkOverlap(map, k1, Number(second.times) === 2 ? 2 : 1);
  if (err1) throw new Error(`${second.studentName}님 이동 불가: ${err1}`);
  map[k1] = { ...second, startTime: k1 };
  const err2 = checkOverlap(map, k2, Number(first.times) === 2 ? 2 : 1);
  if (err2) throw new Error(`${first.studentName}님(${first.times}타임) 이동 불가: ${err2}`);
  map[k2] = { ...first, startTime: k2 };
  return map;
}

/**
 * Option A Delay Engine:
 * - Default break is 0 min (4 exact 15-min slots per hour)
 * - Delay only propagates when a lesson is extended (+5 min), runs over, or manual break is started
 * - Empty 15-min slots naturally absorb accumulated delay
 */
export function computeDelayInfo(bookingsMap, timer, dateStr) {
  const todayStr = localDateStr();
  const isToday = dateStr === todayStr;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;

  let cursorMin = isToday ? nowMin : -Infinity;
  let timerPushed = false;
  let prevSchedEnd = null;

  if (isToday && timer) {
    if (timer.status === "lesson") {
      const remSec = timer.isPaused
        ? Math.max(0, Number(timer.pausedRemainingSec || 0))
        : Math.max(0, (Number(timer.endTs || 0) - Date.now()) / 1000);
      cursorMin = nowMin + remSec / 60;
      if (Number(timer.delayAddedSec || 0) > 0) timerPushed = true;
      if (timer.bookingStartTime) {
        prevSchedEnd = toMin(timer.bookingStartTime) + (Number(timer.times) === 2 ? 2 : 1) * 15;
        if (cursorMin > prevSchedEnd + 0.5) timerPushed = true;
      }
    } else if (timer.status === "break") {
      const remSec = timer.isPaused
        ? Math.max(0, Number(timer.pausedRemainingSec || 0))
        : Math.max(0, (Number(timer.endTs || 0) - Date.now()) / 1000);
      cursorMin = nowMin + remSec / 60;
      if (remSec > 0) timerPushed = true;
    }
  }

  const booked = Object.values(bookingsMap || {})
    .filter((b) => b && b.status === "booked")
    .sort((a, b) => toMin(a.startTime) - toMin(b.startTime));

  const map = {};
  let prevDelayed = timerPushed;
  let maxDelayMin = 0;

  for (const b of booked) {
    const schedStart = toMin(b.startTime);
    const dur = (Number(b.times) === 2 ? 2 : 1) * 15;
    const schedEnd = schedStart + dur;
    let expStart = schedStart;
    let delayMin = 0;
    let absorbed = false;

    if (isToday) {
      const prevCursor = cursorMin;
      const hasGap = prevSchedEnd !== null && schedStart > prevSchedEnd + 0.5;
      expStart = Math.max(schedStart, cursorMin);
      delayMin = Math.max(0, Math.round(expStart - schedStart));
      if (delayMin > maxDelayMin) maxDelayMin = delayMin;
      if (delayMin === 0 && prevDelayed && hasGap && prevCursor <= schedStart) {
        absorbed = true;
      }
      cursorMin = expStart + dur;
      prevSchedEnd = schedEnd;
      prevDelayed = delayMin > 0;
    }

    map[b.startTime] = {
      schedStart,
      schedEnd,
      expStart,
      expEnd: expStart + dur,
      delayMin,
      absorbed,
    };
  }

  return { map, maxDelayMin };
}

export function buildCoverage(bookingsMap) {
  const cov = {};
  for (const b of Object.values(bookingsMap || {})) {
    if (!b || !["booked", "active", "done", "absent", "cancelled"].includes(b.status)) continue;
    const m = toMin(b.startTime);
    const tot = Number(b.times) === 2 ? 2 : 1;
    cov[toHM(m)] = { booking: b, part: 1, total: tot };
    if (tot === 2) cov[toHM(m + 15)] = { booking: b, part: 2, total: 2 };
  }
  return cov;
}

export function getNextBooked(bookingsMap) {
  return (
    Object.values(bookingsMap || {})
      .filter((b) => b && b.status === "booked")
      .sort((a, b) => toMin(a.startTime) - toMin(b.startTime))[0] || null
  );
}

export function findFirstEmptySlot(bookingsMap, lesson) {
  const sh = Number(lesson?.startHour ?? 18);
  const eh = Number(lesson?.endHour ?? 22);
  for (let h = sh; h < eh; h++) {
    for (const mm of [0, 15, 30, 45]) {
      const k = `${pad(h)}:${pad(mm)}`;
      if (!checkOverlap(bookingsMap, k, 1, [], lesson)) return k;
    }
  }
  return null;
}
