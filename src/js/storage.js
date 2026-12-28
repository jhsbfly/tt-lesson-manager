import { initializeApp, getApps } from "firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
} from "firebase/auth";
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

let app = null;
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

export function getFirebaseApp() {
  return app;
}

export function getAuthUid() {
  return auth?.currentUser?.uid || "local_uid";
}

export function isEmailAuthenticated() {
  if (state.mode !== "cloud") return true;
  const user = auth?.currentUser;
  if (!user || user.isAnonymous) return false;
  return true;
}

function isFirebaseConfigured(cfg) {
  if (!cfg) return false;
  return ["apiKey", "projectId", "appId"].every((k) => {
    const v = cfg[k];
    return typeof v === "string" && v.trim() !== "" && !v.includes("your_") && !v.includes("여기에_");
  });
}

function mapAuthError(err) {
  const code = err?.code || "";
  if (code === "auth/email-already-in-use") return "이미 사용 중인 이메일입니다. 로그인 탭을 이용해 주세요.";
  if (code === "auth/invalid-email") return "올바른 이메일 형식을 입력해 주세요.";
  if (code === "auth/weak-password") return "비밀번호는 6자 이상으로 입력해 주세요.";
  if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-credential") {
    return "이메일 또는 비밀번호가 일치하지 않습니다.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Firebase 콘솔 > Authentication > Sign-in method에서 [이메일/비밀번호] 로그인을 사용 설정해 주세요.";
  }
  if (code === "auth/requires-recent-login") {
    return "보안을 위해 다시 로그인한 뒤 비밀번호를 변경해 주세요.";
  }
  if (code === "auth/too-many-requests") {
    return "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.";
  }
  return err?.message || "인증 오류가 발생했습니다.";
}

/* ===================== Firebase Auth Wrappers (Admin & Coach) ===================== */
export async function authRegisterEmail(email, password) {
  if (state.mode !== "cloud") return { uid: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, email };
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (state.syncStatus === "error" || !unsubCoaches) subscribeDirectory();
    return { uid: cred.user.uid, email: cred.user.email || email };
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function authSignInEmail(email, password) {
  if (state.mode !== "cloud") return null;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    if (state.syncStatus === "error" || !unsubCoaches) subscribeDirectory();
    return { uid: cred.user.uid, email: cred.user.email || email };
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

/**
 * Secondary Firebase App helper so Super Admin can create a Coach Email/Password
 * account WITHOUT signing out the Super Admin's primary session.
 */
export async function authAdminCreateEmailUser(email, password) {
  if (state.mode !== "cloud") {
    return { uid: `coach_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, email };
  }
  try {
    const helperName = "tt-admin-helper";
    const existing = getApps().find((a) => a.name === helperName);
    const helperApp = existing || initializeApp(firebaseConfig, helperName);
    const helperAuth = getAuth(helperApp);
    const cred = await createUserWithEmailAndPassword(helperAuth, email, password);
    const uid = cred.user.uid;
    await signOut(helperAuth);
    return { uid, email };
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function authSendPasswordReset(email) {
  if (state.mode !== "cloud") {
    throw new Error("로컬 테스트 모드에서는 이메일 발송이 지원되지 않습니다.");
  }
  try {
    await sendPasswordResetEmail(auth, email);
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function authUpdateOwnPassword(newPassword) {
  if (state.mode !== "cloud") return;
  if (!auth?.currentUser || auth.currentUser.isAnonymous) {
    throw new Error("이메일 로그인 상태에서만 비밀번호를 변경할 수 있습니다.");
  }
  try {
    await updatePassword(auth.currentUser, newPassword);
  } catch (err) {
    throw new Error(mapAuthError(err));
  }
}

export async function authSignOutToAnonymous() {
  if (state.mode !== "cloud" || !auth) return;
  try {
    if (auth.currentUser && !auth.currentUser.isAnonymous) {
      clearWorkspaceSubs();
      clearDirectorySubs();
      state.syncStatus = "connecting";
      state.syncError = "";
      await signOut(auth);
      await signInAnonymously(auth);
      subscribeDirectory();
    }
  } catch (err) {
    state.syncStatus = "error";
    state.syncError = `인증 전환 오류: ${err?.code || err?.message || "알 수 없는 오류"}`;
    toast(state.syncError, "error");
    onRender();
  }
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
const pushTokenDoc = (tokenId) => baseDoc("pushTokens", tokenId);

/* ===================== LocalStorage Keys ===================== */
const K_ADMIN = "ttm_v42_admin";
const K_COACHES = "ttm_v42_coaches";
const K_LESSONS = "ttm_v42_lessons";
const K_SESSION = "ttm_v42_session";
const kStudents = (coachId) => `ttm_v42_students_${coachId}`;
const kDay = (lessonId, dateStr) => `ttm_v42_day_${lessonId}_${dateStr}`;
const kLogs = (lessonId) => `ttm_v42_logs_${lessonId}`;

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
    bc = new BroadcastChannel("ttm_v42_sync");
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

let activeLogStartDate = "";
let activeLogEndDate = "";

function filterLogsByActiveWindow(all) {
  if (activeLogStartDate && activeLogEndDate) {
    return all.filter((l) => l && l.date >= activeLogStartDate && l.date <= activeLogEndDate);
  }
  return all.filter((l) => l && l.month === state.selectedMonth);
}

function loadLocalMonthLogs() {
  if (!state.currentLessonId) {
    state.monthLogs = [];
    return;
  }
  const all = lsGet(kLogs(state.currentLessonId), []);
  state.monthLogs = filterLogsByActiveWindow(all);
  onRender();
}

/* ===================== Subscriptions ===================== */
export function clearWorkspaceSubs() {
  [unsubStudents, unsubDay, unsubLogs].forEach((u) => { if (u) u(); });
  unsubStudents = unsubDay = unsubLogs = null;
}

export function clearDirectorySubs() {
  if (unsubAdmin) { unsubAdmin(); unsubAdmin = null; }
  if (unsubCoaches) { unsubCoaches(); unsubCoaches = null; }
  if (unsubLessons) { unsubLessons(); unsubLessons = null; }
}

export function subscribeDirectory() {
  clearDirectorySubs();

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
        toast(state.syncError, "error");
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

export function subscribeLogsRange(lessonId = state.currentLessonId, startDate = "", endDate = "") {
  if (unsubLogs) { unsubLogs(); unsubLogs = null; }
  activeLogStartDate = startDate || "";
  activeLogEndDate = endDate || "";

  if (!lessonId) {
    state.monthLogs = [];
    onRender();
    return;
  }
  if (state.mode === "cloud") {
    const q =
      startDate && endDate
        ? query(logsCol(lessonId), where("date", ">=", startDate), where("date", "<=", endDate))
        : query(logsCol(lessonId), where("month", "==", state.selectedMonth));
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

export function subscribeMonthLogs(lessonId = state.currentLessonId, monthStr = state.selectedMonth) {
  const ym = monthStr || state.selectedMonth;
  const [y, m] = ym.split("-").map(Number);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const nextLastDay = new Date(nextY, nextM, 0).getDate();
  const startDate = `${prevY}-${String(prevM).padStart(2, "0")}-01`;
  const endDate = `${nextY}-${String(nextM).padStart(2, "0")}-${String(nextLastDay).padStart(2, "0")}`;
  subscribeLogsRange(lessonId, startDate, endDate);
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

  // 1) In cloud mode, check active Firebase Email/Password auth first (Super Admin or Coach)
  if (state.mode === "cloud" && auth?.currentUser && !auth.currentUser.isAnonymous) {
    const uid = auth.currentUser.uid;
    if (state.superAdmin && state.superAdmin.adminUid === uid) {
      state.currentUser = { ...state.superAdmin, role: "superadmin" };
      refreshAdminStudentCounts();
      onRender();
      return;
    }
    const foundCoach = state.coaches.find((c) => c.authUid === uid || c.id === uid);
    if (foundCoach) {
      const saved = getSavedSessionLocal();
      state.currentUser = { ...foundCoach, role: "instructor", coachId: foundCoach.id };
      state.currentCoachId = foundCoach.id;
      const myLessons = getCoachLessons(foundCoach.id);
      if (saved?.lessonId && myLessons.some((l) => l.id === saved.lessonId)) {
        state.currentLessonId = saved.lessonId;
      } else if (state.urlLessonId && myLessons.some((l) => l.id === state.urlLessonId)) {
        state.currentLessonId = state.urlLessonId;
      } else {
        state.currentLessonId = myLessons[0]?.id || "";
      }
      subscribeStudents(foundCoach.id);
      subscribeDay();
      onRender();
      return;
    }
  }

  // 2) Saved session restore (Student in cloud/local, or Admin/Coach in local mode)
  const saved = getSavedSessionLocal();
  if (!saved || !saved.id || !saved.role) return;

  if (saved.role === "superadmin" && state.mode === "local") {
    if (state.superAdmin && state.superAdmin.passwordHash === saved.passwordHash) {
      state.currentUser = { ...state.superAdmin, role: "superadmin" };
      refreshAdminStudentCounts();
      onRender();
    }
    return;
  }

  if (saved.role === "instructor" && state.mode === "local") {
    const found = state.coaches.find((c) => c.id === saved.id && c.passwordHash === saved.passwordHash);
    if (!found) return;
    state.currentUser = { ...found, role: "instructor", coachId: found.id };
    state.currentCoachId = found.id;
    const myLessons = getCoachLessons(found.id);
    state.currentLessonId = (saved.lessonId && myLessons.some((l) => l.id === saved.lessonId))
      ? saved.lessonId
      : myLessons[0]?.id || "";
    subscribeStudents(found.id);
    subscribeDay();
    onRender();
    return;
  }

  if (saved.role === "student" && saved.coachId) {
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

function waitForInitialAuth(authInstance) {
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(authInstance, (user) => {
      unsub();
      resolve(user);
    });
  });
}

export async function initStorage() {
  if (isFirebaseConfigured(firebaseConfig)) {
    try {
      state.appId = firebaseConfig.projectId || "tt-lesson-manager";
      app = initializeApp(firebaseConfig);
      auth = getAuth(app);
      db = getFirestore(app);
      // Preserve persisted Email/Password Coach/Admin session; only sign in anonymously if signed out
      const existingUser = await waitForInitialAuth(auth);
      if (!existingUser) {
        await signInAnonymously(auth);
      }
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

export async function patchStudentFields(coachId, studentId, partialFields) {
  const payload = { ...partialFields, updatedAt: Date.now() };
  if (state.mode === "cloud") {
    await setDoc(studentDoc(coachId, studentId), payload, { merge: true });
  } else {
    const list = lsGet(kStudents(coachId), []).map((s) =>
      s.id === studentId ? { ...s, ...payload } : s
    );
    lsSet(kStudents(coachId), list, "students", { coachId });
    if (coachId === state.currentCoachId) {
      state.students = list;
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
      state.monthLogs = filterLogsByActiveWindow(all);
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
      state.monthLogs = filterLogsByActiveWindow(all);
      onRender();
    }
  }
}

export async function savePushTokenDoc(tokenId, payload) {
  if (state.mode !== "cloud" || !tokenId) return;
  try {
    await setDoc(pushTokenDoc(tokenId), payload, { merge: true });
  } catch (_) {}
}
