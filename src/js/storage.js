import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import {
  getFirestore,
  doc,
  collection,
  query,
  where,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  deleteDoc,
  runTransaction,
} from "firebase/firestore";
import { firebaseConfig } from "../../firebaseconfig.js";
import { state, DEFAULT_TIMER, getCoachLessons, isSuperAdmin } from "./state.js";
import { toast } from "./utils.js";

let db = null;
let auth = null;
let bc = null;
let onRender = () => {};

let unsubAdmin = null;
let unsubCoaches = null;
let unsubLessons = null;
let unsubStudents = null;
let unsubDay = null;
let unsubLogs = null;

export function setRenderCallback(fn) {
  onRender = fn;
}

function isFirebaseConfigured(cfg) {
  if (!cfg) return false;
  return ["apiKey", "projectId", "appId"].every((k) => {
    const v = cfg[k];
    return typeof v === "string" && v.trim() !== "" && !v.includes("your_") && !v.includes("여기에_");
  });
}

/* ===================== Firestore Paths ===================== */
const baseCol = (...segs) => collection(db, "artifacts", state.appId, "public", "data", ...segs);
const baseDoc = (...segs) => doc(db, "artifacts", state.appId, "public", "data", ...segs);

const adminDoc = () => baseDoc("system", "admin");
const coachesCol = () => baseCol("coaches");
const coachDoc = (coachId) => baseDoc("coaches", coachId);
const studentsCol = (coachId) => baseCol("coaches", coachId, "students");
const studentDoc = (coachId, studentId) => baseDoc("coaches", coachId, "students", studentId);

const lessonsCol = () => baseCol("lessons");
const lessonDoc = (lessonId) => baseDoc("lessons", lessonId);
const dayDoc = (lessonId, dateStr) => baseDoc("lessons", lessonId, "days", dateStr);
const logsCol = (lessonId) => baseCol("lessons", lessonId, "logs");
const logDoc = (lessonId, logId) => baseDoc("lessons", lessonId, "logs", logId);

/* ===================== LocalStorage Keys ===================== */
const K_ADMIN = "ttm_v4_admin";
const K_COACHES = "ttm_v4_coaches";
const K_LESSONS = "ttm_v4_lessons";
const K_SESSION = "ttm_v4_session";
const kStudents = (coachId) => `ttm_v4_students_${coachId}`;
const kDay = (lessonId, dateStr) => `ttm_v4_day_${lessonId}_${dateStr}`;
const kLogs = (lessonId) => `ttm_v4_logs_${lessonId}`;

export const lsGet = (k, fb) => {
  try {
    const v = JSON.parse(localStorage.getItem(k) || "null");
    return v ?? fb;
  } catch (_) {
    return fb;
  }
};

export const lsSet = (k, v, bcKind = "", extra = {}) => {
  localStorage.setItem(k, JSON.stringify(v));
  try {
    if (bc && bcKind) bc.postMessage({ kind: bcKind, ...extra });
  } catch (_) {}
};

function normalizeDayDoc(raw) {
  if (!raw || typeof raw !== "object") return { bookings: {}, dayStatus: null };
  return {
    bookings: raw.bookings && typeof raw.bookings === "object" ? raw.bookings : {},
    dayStatus: raw.dayStatus || null,
  };
}

export function saveSessionLocal(sessionObj) {
  if (sessionObj) localStorage.setItem(K_SESSION, JSON.stringify(sessionObj));
  else localStorage.removeItem(K_SESSION);
}

export function getSavedSessionLocal() {
  return lsGet(K_SESSION, null);
}

/* ===================== Local Mode Sync ===================== */
function setupLocalSync() {
  if (bc) {
    try { bc.close(); } catch (_) {}
  }
  if ("BroadcastChannel" in window) {
    bc = new BroadcastChannel("ttm_v4_sync");
    bc.onmessage = (e) => {
      if (state.mode !== "local") return;
      const k = e.data?.kind;
      if (k === "admin") loadLocalAdmin();
      if (k === "coaches") loadLocalCoaches();
      if (k === "lessons") loadLocalLessons();
      if (k === "students" && e.data.coachId === state.currentCoachId) loadLocalStudents();
      if (k === "day" && e.data.lessonId === state.currentLessonId && e.data.dateStr === state.selectedDate) loadLocalDay();
      if (k === "logs" && e.data.lessonId === state.currentLessonId) loadLocalMonthLogs();
    };
  }
  window.addEventListener("storage", (e) => {
    if (state.mode !== "local" || !e.key) return;
    if (e.key === K_ADMIN) loadLocalAdmin();
    else if (e.key === K_COACHES) loadLocalCoaches();
    else if (e.key === K_LESSONS) loadLocalLessons();
    else if (state.currentCoachId && e.key === kStudents(state.currentCoachId)) loadLocalStudents();
    else if (state.currentLessonId && e.key === kDay(state.currentLessonId, state.selectedDate)) loadLocalDay();
    else if (state.currentLessonId && e.key === kLogs(state.currentLessonId)) loadLocalMonthLogs();
  });
}

function loadLocalAdmin() {
  state.superAdmin = lsGet(K_ADMIN, null);
  tryRestoreSession();
  onRender();
}

function loadLocalCoaches() {
  state.coaches = lsGet(K_COACHES, []).sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
  syncAuthPickersAfterDirectoryLoad();
  tryRestoreSession();
  if (isSuperAdmin()) refreshAdminStudentCounts();
  onRender();
}

function loadLocalLessons() {
  state.lessons = lsGet(K_LESSONS, []).filter((l) => l && l.isActive !== false);
  syncAuthPickersAfterDirectoryLoad();
  syncLessonSelectionAfterDirectoryLoad();
  onRender();
}

function loadLocalStudents() {
  if (!state.currentCoachId) {
    state.students = [];
    return;
  }
  state.students = lsGet(kStudents(state.currentCoachId), []).sort((a, b) =>
    String(a.name).localeCompare(String(b.name), "ko")
  );
  onRender();
}

function loadLocalDay() {
  if (!state.currentLessonId) {
    state.bookings = {};
    state.dayStatus = null;
    return;
  }
  const d = normalizeDayDoc(lsGet(kDay(state.currentLessonId, state.selectedDate), null));
  state.bookings = d.bookings;
  state.dayStatus = d.dayStatus;
  onRender();
}

function loadLocalMonthLogs() {
  if (!state.currentLessonId) {
    state.monthLogs = [];
    return;
  }
  const all = lsGet(kLogs(state.currentLessonId), []);
  state.monthLogs = all.filter((l) => l.month === state.selectedMonth);
  onRender();
}

/* ===================== Subscriptions ===================== */
export function clearWorkspaceSubs() {
  [unsubStudents, unsubDay, unsubLogs].forEach((u) => { if (u) u(); });
  unsubStudents = unsubDay = unsubLogs = null;
}

export function subscribeDirectory() {
  if (unsubAdmin) { unsubAdmin(); unsubAdmin = null; }
  if (unsubCoaches) { unsubCoaches(); unsubCoaches = null; }
  if (unsubLessons) { unsubLessons(); unsubLessons = null; }

  if (state.mode === "cloud") {
    unsubAdmin = onSnapshot(
      adminDoc(),
      (snap) => {
        state.superAdmin = snap.exists() ? snap.data() : null;
        tryRestoreSession();
        onRender();
      },
      () => {}
    );

    unsubCoaches = onSnapshot(
      coachesCol(),
      (snap) => {
        state.syncStatus = "live";
        state.syncError = "";
        const rows = [];
        snap.forEach((s) => rows.push(s.data()));
        state.coaches = rows.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
        syncAuthPickersAfterDirectoryLoad();
        tryRestoreSession();
        if (isSuperAdmin()) refreshAdminStudentCounts();
        onRender();
      },
      (err) => {
        state.syncStatus = "error";
        state.syncError = `Firestore 연결 오류: ${err.code || err.message} (firestore.rules를 게시했는지 확인하세요)`;
        onRender();
      }
    );

    unsubLessons = onSnapshot(
      lessonsCol(),
      (snap) => {
        const rows = [];
        snap.forEach((s) => {
          const d = s.data();
          if (d && d.isActive !== false) rows.push(d);
        });
        state.lessons = rows.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "ko"));
        syncAuthPickersAfterDirectoryLoad();
        syncLessonSelectionAfterDirectoryLoad();
        onRender();
      },
      (err) => {
        toast(`레슨 목록 로드 오류: ${err.code || err.message}`, "error");
      }
    );
  } else {
    state.syncStatus = "local";
    setupLocalSync();
    loadLocalAdmin();
    loadLocalCoaches();
    loadLocalLessons();
  }
}

export async function refreshAdminStudentCounts() {
  const counts = {};
  for (const c of state.coaches) {
    try {
      const list = await fetchStudentsOnce(c.id);
      counts[c.id] = list.length;
    } catch (_) {
      counts[c.id] = 0;
    }
  }
  state.adminStudentCounts = counts;
  onRender();
}

export function subscribeStudents(coachId = state.currentCoachId) {
  if (unsubStudents) { unsubStudents(); unsubStudents = null; }
  if (!coachId) {
    state.students = [];
    return;
  }
  if (state.mode === "cloud") {
    unsubStudents = onSnapshot(studentsCol(coachId), (snap) => {
      const rows = [];
      snap.forEach((s) => rows.push(s.data()));
      state.students = rows.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
      if (state.currentUser?.role === "student") {
        const updated = state.students.find((x) => x.id === state.currentUser.id);
        if (updated) {
          state.currentUser = { ...updated, role: "student" };
        }
      }
      onRender();
    });
  } else {
    loadLocalStudents();
  }
}

export function subscribeDay(lessonId = state.currentLessonId, dateStr = state.selectedDate) {
  if (unsubDay) { unsubDay(); unsubDay = null; }
  if (!lessonId) {
    state.bookings = {};
    state.dayStatus = null;
    onRender();
    return;
  }
  if (state.mode === "cloud") {
    unsubDay = onSnapshot(dayDoc(lessonId, dateStr), (snap) => {
      const d = snap.exists() ? normalizeDayDoc(snap.data()) : { bookings: {}, dayStatus: null };
      state.bookings = d.bookings;
      state.dayStatus = d.dayStatus;
      onRender();
    });
  } else {
    loadLocalDay();
  }
}

export function subscribeMonthLogs(lessonId = state.currentLessonId, monthStr = state.selectedMonth) {
  if (unsubLogs) { unsubLogs(); unsubLogs = null; }
  if (!lessonId) {
    state.monthLogs = [];
    onRender();
    return;
  }
  if (state.mode === "cloud") {
    const q = query(logsCol(lessonId), where("month", "==", monthStr));
    unsubLogs = onSnapshot(
      q,
      (snap) => {
        const rows = [];
        snap.forEach((s) => rows.push(s.data()));
        state.monthLogs = rows;
        onRender();
      },
      (err) => toast(`월간 달력 로드 실패: ${err.code || err.message}`, "error")
    );
  } else {
    loadLocalMonthLogs();
  }
}

export function unsubscribeMonthLogs() {
  if (unsubLogs) { unsubLogs(); unsubLogs = null; }
}

function syncAuthPickersAfterDirectoryLoad() {
  if (state.currentUser) return;
  if (state.urlLessonId) {
    const l = state.lessons.find((x) => x.id === state.urlLessonId);
    if (l) {
      state.authSelectedCoachId = l.coachId;
      state.authSelectedLessonId = l.id;
      return;
    }
  }
  if (state.urlCoachId && state.coaches.some((c) => c.id === state.urlCoachId)) {
    state.authSelectedCoachId = state.urlCoachId;
  } else if (!state.authSelectedCoachId || !state.coaches.some((c) => c.id === state.authSelectedCoachId)) {
    state.authSelectedCoachId = state.coaches[0]?.id || "";
  }
  const cLessons = getCoachLessons(state.authSelectedCoachId);
  if (!state.authSelectedLessonId || !cLessons.some((l) => l.id === state.authSelectedLessonId)) {
    state.authSelectedLessonId = cLessons[0]?.id || "";
  }
}

function syncLessonSelectionAfterDirectoryLoad() {
  if (!state.currentUser || isSuperAdmin()) return;
  const coachLessons = getCoachLessons(state.currentCoachId);
  if (coachLessons.length > 0 && !coachLessons.some((l) => l.id === state.currentLessonId)) {
    state.currentLessonId = coachLessons[0].id;
    subscribeDay();
    if (state.activeTab === "calendar" || state.activeTab === "students") subscribeMonthLogs();
  }
}

async function tryRestoreSession() {
  if (state.currentUser) return;
  const saved = getSavedSessionLocal();
  if (!saved || !saved.id || !saved.role) return;

  if (saved.role === "superadmin") {
    if (state.superAdmin && state.superAdmin.pinHash === saved.pinHash) {
      state.currentUser = { ...state.superAdmin, role: "superadmin" };
      refreshAdminStudentCounts();
      onRender();
    }
    return;
  }

  if (saved.role === "instructor") {
    const found = state.coaches.find((c) => c.id === saved.id && c.pinHash === saved.pinHash);
    if (!found) return;
    state.currentUser = { ...found, role: "instructor", coachId: found.id };
    state.currentCoachId = found.id;
    const myLessons = getCoachLessons(found.id);
    if (saved.lessonId && myLessons.some((l) => l.id === saved.lessonId)) {
      state.currentLessonId = saved.lessonId;
    } else if (state.urlLessonId && myLessons.some((l) => l.id === state.urlLessonId)) {
      state.currentLessonId = state.urlLessonId;
    } else {
      state.currentLessonId = myLessons[0]?.id || "";
    }
    subscribeStudents(found.id);
    subscribeDay();
    onRender();
  } else if (saved.role === "student" && saved.coachId) {
    if (!state.coaches.some((c) => c.id === saved.coachId)) return;
    const roster = await fetchStudentsOnce(saved.coachId);
    const found = roster.find((s) => s.id === saved.id && s.pinHash === saved.pinHash);
    if (!found) return;
    state.currentUser = { ...found, role: "student" };
    state.currentCoachId = saved.coachId;
    const coachLessons = getCoachLessons(saved.coachId);
    if (state.urlLessonId && coachLessons.some((l) => l.id === state.urlLessonId)) {
      state.currentLessonId = state.urlLessonId;
    } else if (saved.lessonId && coachLessons.some((l) => l.id === saved.lessonId)) {
      state.currentLessonId = saved.lessonId;
    } else {
      state.currentLessonId = found.lessonIds?.[0] || coachLessons[0]?.id || "";
    }
    subscribeStudents(saved.coachId);
    subscribeDay();
    onRender();
  }
}

export async function initStorage() {
  if (isFirebaseConfigured(firebaseConfig)) {
    try {
      state.appId = firebaseConfig.projectId || "tt-lesson-manager";
      const app = initializeApp(firebaseConfig);
      auth = getAuth(app);
      db = getFirestore(app);
      await signInAnonymously(auth);
      state.mode = "cloud";
    } catch (err) {
      state.mode = "local";
      state.syncStatus = "error";
      state.syncError = `Firebase 인증 실패 (${err.code || err.message}) — 로컬 테스트 모드로 동작합니다.`;
    }
  } else {
    state.mode = "local";
    state.syncStatus = "local";
  }
  subscribeDirectory();
}

/* ===================== CRUD Operations ===================== */
export async function saveSuperAdmin(adminObj) {
  const payload = { id: "superadmin", ...adminObj, updatedAt: Date.now() };
  if (state.mode === "cloud") {
    await setDoc(adminDoc(), payload, { merge: true });
  } else {
    lsSet(K_ADMIN, payload, "admin");
    state.superAdmin = payload;
    onRender();
  }
}

export async function saveCoach(coachObj) {
  if (state.mode === "cloud") {
    await setDoc(coachDoc(coachObj.id), coachObj, { merge: true });
  } else {
    const list = lsGet(K_COACHES, []).filter((c) => c.id !== coachObj.id);
    list.push(coachObj);
    lsSet(K_COACHES, list, "coaches");
    state.coaches = list.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
    onRender();
  }
}

export async function deleteCoachDoc(coachId) {
  if (state.mode === "cloud") {
    await deleteDoc(coachDoc(coachId));
  } else {
    const list = lsGet(K_COACHES, []).filter((c) => c.id !== coachId);
    lsSet(K_COACHES, list, "coaches");
    state.coaches = list;
    onRender();
  }
}

export async function saveLesson(lessonObj) {
  const payload = {
    timer: { ...DEFAULT_TIMER },
    isActive: true,
    delayNotice: "",
    delayNoticeAt: 0,
    ...lessonObj,
    updatedAt: Date.now(),
  };
  if (state.mode === "cloud") {
    await setDoc(lessonDoc(payload.id), payload, { merge: true });
  } else {
    const list = lsGet(K_LESSONS, []).filter((l) => l.id !== payload.id);
    const existing = lsGet(K_LESSONS, []).find((l) => l.id === payload.id) || {};
    list.push({ ...existing, ...payload });
    lsSet(K_LESSONS, list, "lessons");
    state.lessons = list.filter((l) => l.isActive !== false);
    onRender();
  }
}

export async function updateLessonFields(lessonId, patch) {
  const payload = { ...patch, updatedAt: Date.now() };
  if (state.mode === "cloud") {
    await setDoc(lessonDoc(lessonId), payload, { merge: true });
  } else {
    const list = lsGet(K_LESSONS, []).map((l) => (l.id === lessonId ? { ...l, ...payload } : l));
    lsSet(K_LESSONS, list, "lessons");
    state.lessons = list.filter((l) => l.isActive !== false);
    onRender();
  }
}

export async function archiveLesson(lessonId) {
  await updateLessonFields(lessonId, { isActive: false });
}

export async function fetchStudentsOnce(coachId) {
  if (!coachId) return [];
  if (state.mode === "cloud") {
    const snap = await getDocs(studentsCol(coachId));
    const rows = [];
    snap.forEach((s) => rows.push(s.data()));
    return rows;
  }
  return lsGet(kStudents(coachId), []);
}

export async function saveStudent(coachId, studentObj) {
  const payload = { ...studentObj, coachId, updatedAt: Date.now() };
  if (state.mode === "cloud") {
    await setDoc(studentDoc(coachId, payload.id), payload, { merge: true });
  } else {
    const list = lsGet(kStudents(coachId), []).filter((s) => s.id !== payload.id);
    const existing = lsGet(kStudents(coachId), []).find((s) => s.id === payload.id) || {};
    list.push({ ...existing, ...payload });
    lsSet(kStudents(coachId), list, "students", { coachId });
    if (coachId === state.currentCoachId) {
      state.students = list.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
      onRender();
    }
  }
}

export async function deleteStudentDoc(coachId, studentId) {
  if (state.mode === "cloud") {
    await deleteDoc(studentDoc(coachId, studentId));
  } else {
    const list = lsGet(kStudents(coachId), []).filter((s) => s.id !== studentId);
    lsSet(kStudents(coachId), list, "students", { coachId });
    if (coachId === state.currentCoachId) {
      state.students = list;
      onRender();
    }
  }
}

export async function readDayDocOnce(lessonId, dateStr) {
  if (!lessonId) return { bookings: {}, dayStatus: null };
  if (state.mode === "cloud") {
    const snap = await getDoc(dayDoc(lessonId, dateStr));
    return snap.exists() ? normalizeDayDoc(snap.data()) : { bookings: {}, dayStatus: null };
  }
  return normalizeDayDoc(lsGet(kDay(lessonId, dateStr), null));
}

export async function mutateDayDoc(lessonId, dateStr, fn) {
  if (!lessonId) throw new Error("선택된 레슨이 없습니다.");
  if (state.mode === "cloud") {
    const ref = dayDoc(lessonId, dateStr);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists() ? normalizeDayDoc(snap.data()) : { bookings: {}, dayStatus: null };
      const copy = {
        bookings: JSON.parse(JSON.stringify(cur.bookings || {})),
        dayStatus: cur.dayStatus ? JSON.parse(JSON.stringify(cur.dayStatus)) : null,
      };
      const next = fn(copy);
      tx.set(ref, { bookings: next.bookings, dayStatus: next.dayStatus || null, updatedAt: Date.now() });
    });
  } else {
    const cur = normalizeDayDoc(lsGet(kDay(lessonId, dateStr), null));
    const copy = {
      bookings: JSON.parse(JSON.stringify(cur.bookings || {})),
      dayStatus: cur.dayStatus ? JSON.parse(JSON.stringify(cur.dayStatus)) : null,
    };
    const next = fn(copy);
    lsSet(kDay(lessonId, dateStr), { bookings: next.bookings, dayStatus: next.dayStatus || null, updatedAt: Date.now() }, "day", {
      lessonId,
      dateStr,
    });
    if (lessonId === state.currentLessonId && dateStr === state.selectedDate) {
      state.bookings = next.bookings;
      state.dayStatus = next.dayStatus || null;
      onRender();
    }
  }
}

export async function mutateDayBookings(lessonId, dateStr, bookingsFn) {
  return mutateDayDoc(lessonId, dateStr, (docObj) => {
    docObj.bookings = bookingsFn(docObj.bookings);
    return docObj;
  });
}

export async function saveLogDoc(lessonId, logObj) {
  if (!lessonId) return;
  if (state.mode === "cloud") {
    await setDoc(logDoc(lessonId, logObj.id), logObj);
  } else {
    const all = lsGet(kLogs(lessonId), []).filter((x) => x.id !== logObj.id);
    all.push(logObj);
    lsSet(kLogs(lessonId), all, "logs", { lessonId });
    if (lessonId === state.currentLessonId) {
      state.monthLogs = all.filter((l) => l.month === state.selectedMonth);
      onRender();
    }
  }
}

export async function deleteLogDoc(lessonId, logId) {
  if (!lessonId || !logId) return;
  if (state.mode === "cloud") {
    await deleteDoc(logDoc(lessonId, logId));
  } else {
    const all = lsGet(kLogs(lessonId), []).filter((l) => l.id !== logId);
    lsSet(kLogs(lessonId), all, "logs", { lessonId });
    if (lessonId === state.currentLessonId) {
      state.monthLogs = all.filter((l) => l.month === state.selectedMonth);
      onRender();
    }
  }
}
