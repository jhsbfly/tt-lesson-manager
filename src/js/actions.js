import {
  DEFAULT_TIMER,
  getCurrentCoach,
  getCurrentLesson,
  getCurrentTimer,
  getCoachLessons,
  isCoach,
  isDayCancelled,
  isMyBooking,
  isSuperAdmin,
  state,
} from "./state.js";
import {
  addDays,
  copyText,
  csvCell,
  downloadFile,
  fmtClock,
  fmtHMS,
  genId,
  fmtCoachLabel,
  getCurrentCycleRange,
  getDayKo,
  getEffectiveCycleStartDay,
  getLogType,
  getStudentRegularSchedules,
  getWeekDatesFrom,
  normalizeRegularSchedules,
  parseDate,
  hideVisualFlashAlert,
  isBlockCancelLog,
  localDateStr,
  pad,
  sha256,
  stopAlarm,
  syncScreenWakeLock,
  toast,
  toHM,
  toMin,
  unlockAudio,
} from "./utils.js";
import { checkOverlap, computeDelayInfo, swapTwoBookings } from "./scheduleLogic.js";
import {
  archiveLesson,
  authAdminCreateEmailUser,
  authRegisterEmail,
  authSendPasswordReset,
  authSignInEmail,
  authSignOutToAnonymous,
  authUpdateOwnPassword,
  clearWorkspaceSubs,
  deleteCoachDoc,
  deleteLogDoc,
  deleteStudentDoc,
  fetchStudentsOnce,
  getAuthUid,
  mutateDayBookings,
  mutateDayDoc,
  patchStudentFields,
  readDayDocOnce,
  refreshAdminStudentCounts,
  saveCoach,
  saveLesson,
  saveLogDoc,
  saveSessionLocal,
  saveStudent,
  saveSuperAdmin,
  subscribeDay,
  subscribeMonthLogs,
  subscribeStudents,
  unsubscribeMonthLogs,
  updateLessonFields,
} from "./storage.js";
import { syncFcmTokenIfAvailable } from "./pushNotifications.js";

let triggerRender = () => {};
export function setActionsRenderCallback(fn) {
  triggerRender = fn;
}

/* ===================== Session & Lesson Switching ===================== */
export function selectLesson(lessonId, { updateUrl = true } = {}) {
  if (!lessonId || lessonId === state.currentLessonId) return;
  const target = state.lessons.find((l) => l.id === lessonId);
  if (!target) return;
  state.currentLessonId = lessonId;
  if (state.currentUser && !isSuperAdmin()) {
    saveSessionLocal({
      role: state.currentUser.role,
      id: state.currentUser.id,
      coachId: state.currentCoachId,
      pinHash: state.currentUser.pinHash || "",
      passwordHash: state.currentUser.passwordHash || "",
      lessonId,
    });
  }
  if (updateUrl) {
    const u = new URL(window.location.href);
    u.searchParams.set("lesson", lessonId);
    window.history.replaceState(null, "", u.toString());
  }
  subscribeDay(lessonId, state.selectedDate);
  if (state.activeTab === "calendar" || state.activeTab === "students") {
    subscribeMonthLogs(lessonId, state.selectedMonth);
  }
  syncFcmTokenIfAvailable();
  triggerRender();
}

export function enterCoachWorkspace(targetTab = "schedule", lessonId = null) {
  if (!isCoach()) return;
  if (lessonId && lessonId !== state.currentLessonId) {
    selectLesson(lessonId);
  }
  state.coachHubPending = false;
  if (targetTab && targetTab !== "schedule") {
    switchTab(targetTab);
  } else {
    state.activeTab = "schedule";
    triggerRender();
  }
}

export function switchTab(tab) {
  if (tab === "students" && !isCoach()) return;
  state.activeTab = tab;
  if (tab === "calendar") {
    const lesson = getCurrentLesson();
    const effDay = isCoach()
      ? Number(lesson?.cycleStartDay || 1)
      : getEffectiveCycleStartDay(state.currentUser, lesson);
    if (effDay > 1) {
      state.calPeriodMode = "cycle";
      const curCycle = getCurrentCycleRange(effDay);
      state.selectedMonth = curCycle.anchorMonth;
    }
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  } else if (tab === "students") {
    subscribeMonthLogs(state.currentLessonId, localDateStr().slice(0, 7));
  } else {
    unsubscribeMonthLogs();
  }
  triggerRender();
}

export async function logoutUser() {
  saveSessionLocal(null);
  clearWorkspaceSubs();
  hideVisualFlashAlert();
  syncScreenWakeLock(false);
  await authSignOutToAnonymous();
  state.currentUser = null;
  state.currentCoachId = "";
  state.bookings = {};
  state.dayStatus = null;
  state.students = [];
  state.monthLogs = [];
  state.activeTab = "schedule";
  state.coachHubPending = false;
  state.authStep = "gate";
  state.authMode = "login";
  triggerRender();
}

/* ===================== Super Admin Auth (Email + Password) & Coach CRUD ===================== */
export async function registerSuperAdmin({ name, email, password }) {
  if (state.superAdmin) throw new Error("이미 최고 관리자가 등록되어 있습니다. 로그인해 주세요.");
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("올바른 이메일을 입력해 주세요.");
  if (password.length < 6) throw new Error("비밀번호는 6자 이상으로 입력해 주세요.");

  const { uid } = await authRegisterEmail(cleanEmail, password);
  const obj = {
    id: "superadmin",
    adminUid: uid,
    name: cleanName,
    email: cleanEmail,
    ...(state.mode === "local" ? { passwordHash: await sha256(password) } : {}),
    createdAt: Date.now(),
  };
  await saveSuperAdmin(obj);
  state.currentUser = { ...obj, role: "superadmin" };
  saveSessionLocal({ role: "superadmin", id: "superadmin", passwordHash: obj.passwordHash || "" });
  await refreshAdminStudentCounts();
  triggerRender();
}

export async function loginSuperAdmin({ email, password }) {
  if (!state.superAdmin) throw new Error("등록된 최고 관리자가 없습니다. 먼저 최초 설정을 진행해 주세요.");
  const cleanEmail = email.trim().toLowerCase();

  if (state.mode === "cloud") {
    const res = await authSignInEmail(cleanEmail, password);
    if (state.superAdmin.adminUid !== res.uid) {
      await authSignOutToAnonymous();
      throw new Error("최고 관리자 권한이 없는 이메일 계정입니다.");
    }
    state.currentUser = { ...state.superAdmin, role: "superadmin" };
  } else {
    const pwHash = await sha256(password);
    if ((state.superAdmin.email || "").toLowerCase() !== cleanEmail || state.superAdmin.passwordHash !== pwHash) {
      throw new Error("최고 관리자 이메일 또는 비밀번호가 일치하지 않습니다.");
    }
    state.currentUser = { ...state.superAdmin, role: "superadmin" };
    saveSessionLocal({ role: "superadmin", id: "superadmin", passwordHash: pwHash });
  }
  await refreshAdminStudentCounts();
  triggerRender();
}

export async function updateSuperAdminProfile({ name, newPassword }) {
  if (!isSuperAdmin() || !state.superAdmin) return;
  if (newPassword) {
    if (newPassword.length < 6) throw new Error("새 비밀번호는 6자 이상으로 입력해 주세요.");
    await authUpdateOwnPassword(newPassword);
  }
  const next = {
    ...state.superAdmin,
    name: name.trim() || state.superAdmin.name,
    ...(state.mode === "local" && newPassword ? { passwordHash: await sha256(newPassword) } : {}),
  };
  await saveSuperAdmin(next);
  state.currentUser = { ...next, role: "superadmin" };
  if (state.mode === "local") {
    saveSessionLocal({ role: "superadmin", id: "superadmin", passwordHash: next.passwordHash || "" });
  }
  toast("최고 관리자 정보가 저장되었습니다", "success");
  triggerRender();
}

export async function adminCreateCoach({ name, email, clubName, firstLessonTitle, startHour, endHour, cycleStartDay = 1, password }) {
  if (!isSuperAdmin()) return;
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanName) throw new Error("강사 이름을 입력해 주세요.");
  if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("강사 로그인 이메일을 올바르게 입력해 주세요.");
  if (!password || password.length < 6) throw new Error("초기 비밀번호는 6자 이상으로 입력해 주세요.");
  if (state.coaches.some((c) => (c.email || "").toLowerCase() === cleanEmail)) {
    throw new Error("이미 등록된 강사 이메일입니다.");
  }

  const { uid } = await authAdminCreateEmailUser(cleanEmail, password);
  const coachObj = {
    id: uid,
    authUid: uid,
    email: cleanEmail,
    name: cleanName,
    clubName: (clubName || "").trim(),
    ...(state.mode === "local" ? { passwordHash: await sha256(password) } : {}),
    createdAt: Date.now(),
  };

  const sh = Math.max(6, Math.min(22, Number(startHour) || 18));
  const eh = Math.max(sh + 1, Math.min(24, Number(endHour) || 22));
  const lessonId = genId("lsn");

  await saveCoach(coachObj);
  await saveLesson({
    id: lessonId,
    coachId: uid,
    coachAuthUid: uid,
    coachName: cleanName,
    clubName: coachObj.clubName,
    title: (firstLessonTitle || "기본 레슨반").trim(),
    startHour: sh,
    endHour: eh,
    cycleStartDay: Math.max(1, Math.min(31, Number(cycleStartDay) || 1)),
    weekdaysLabel: "월~금",
    description: "",
    isActive: true,
    delayNotice: "",
    delayNoticeAt: 0,
    timer: { ...DEFAULT_TIMER },
    createdAt: Date.now(),
  });
  await refreshAdminStudentCounts();
  toast(`${cleanName} 강사가 등록되었습니다`, "success");
}

export async function adminUpdateCoach({ coachId, name, clubName, newPassword }) {
  if (!isSuperAdmin()) return;
  const existing = state.coaches.find((c) => c.id === coachId);
  if (!existing) throw new Error("강사 정보를 찾을 수 없습니다.");
  const cleanName = name.trim();
  if (!cleanName) throw new Error("강사 이름을 입력해 주세요.");

  const next = {
    ...existing,
    name: cleanName,
    clubName: (clubName || "").trim(),
    ...(state.mode === "local" && newPassword ? { passwordHash: await sha256(newPassword) } : {}),
    updatedAt: Date.now(),
  };
  await saveCoach(next);
  for (const l of getCoachLessons(coachId)) {
    await updateLessonFields(l.id, { coachName: next.name, clubName: next.clubName });
  }
  toast(`${cleanName} 강사 정보가 수정되었습니다`, "success");
}

export async function sendCoachPasswordReset(email) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    throw new Error("비밀번호를 재설정할 이메일을 입력해 주세요.");
  }
  await authSendPasswordReset(cleanEmail);
  toast(`${cleanEmail}로 비밀번호 재설정 메일을 발송했습니다.`, "success");
}

export async function adminDeleteCoach(coachId) {
  if (!isSuperAdmin()) return;
  const target = state.coaches.find((c) => c.id === coachId);
  if (!target) return;
  const lessons = getCoachLessons(coachId);
  const ok = confirm(
    `[${target.name} 강사]를 삭제할까요?\n해당 강사의 운영 레슨 ${lessons.length}개도 모두 비활성화되어 수강생 선택 목록에서 사라집니다.`
  );
  if (!ok) return;
  for (const l of lessons) {
    await archiveLesson(l.id);
  }
  await deleteCoachDoc(coachId);
  await refreshAdminStudentCounts();
  toast(`${target.name} 강사가 삭제되었습니다`, "info");
}

export async function adminArchiveLesson(lessonId) {
  if (!isSuperAdmin()) return;
  const l = state.lessons.find((x) => x.id === lessonId);
  if (!l) return;
  if (!confirm(`[${l.title}] 레슨을 삭제(비활성화)할까요?`)) return;
  await archiveLesson(lessonId);
  toast(`[${l.title}] 레슨이 삭제되었습니다`, "info");
}

/* ===================== Coach Auth (Email + Password) & Student Auth (Name + PIN) ===================== */
export async function registerCoach({ name, email, clubName, firstLessonTitle, startHour, endHour, cycleStartDay = 1, password }) {
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanName) throw new Error("강사 이름을 입력해 주세요.");
  if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("올바른 이메일을 입력해 주세요.");
  if (password.length < 6) throw new Error("비밀번호는 6자 이상으로 입력해 주세요.");

  const { uid } = await authRegisterEmail(cleanEmail, password);
  const coachObj = {
    id: uid,
    authUid: uid,
    email: cleanEmail,
    name: cleanName,
    clubName: (clubName || "").trim(),
    ...(state.mode === "local" ? { passwordHash: await sha256(password) } : {}),
    createdAt: Date.now(),
  };

  const sh = Math.max(6, Math.min(22, Number(startHour) || 18));
  const eh = Math.max(sh + 1, Math.min(24, Number(endHour) || 22));
  const lessonId = genId("lsn");
  const lessonObj = {
    id: lessonId,
    coachId: uid,
    coachAuthUid: uid,
    coachName: cleanName,
    clubName: coachObj.clubName,
    title: firstLessonTitle || "기본 레슨반",
    startHour: sh,
    endHour: eh,
    cycleStartDay: Math.max(1, Math.min(31, Number(cycleStartDay) || 1)),
    weekdaysLabel: "월~금",
    description: "",
    isActive: true,
    delayNotice: "",
    delayNoticeAt: 0,
    timer: { ...DEFAULT_TIMER },
    createdAt: Date.now(),
  };

  await saveCoach(coachObj);
  await saveLesson(lessonObj);

  state.currentUser = { ...coachObj, role: "instructor", coachId: uid };
  state.currentCoachId = uid;
  state.currentLessonId = lessonId;
  state.coachHubPending = true;
  saveSessionLocal({ role: "instructor", id: uid, coachId: uid, passwordHash: coachObj.passwordHash || "", lessonId });
  subscribeStudents(uid);
  subscribeDay(lessonId, state.selectedDate);
  syncFcmTokenIfAvailable();
  triggerRender();
}

export async function loginCoach({ email, password }) {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes("@")) throw new Error("이메일을 입력해 주세요.");
  let found = null;

  if (state.mode === "cloud") {
    const res = await authSignInEmail(cleanEmail, password);
    found = state.coaches.find((c) => c.authUid === res.uid || c.id === res.uid);
    if (!found) {
      await authSignOutToAnonymous();
      throw new Error("강사 계정이 등록되어 있지 않거나 삭제된 계정입니다.");
    }
  } else {
    const pwHash = await sha256(password);
    found = state.coaches.find((c) => (c.email || "").toLowerCase() === cleanEmail && c.passwordHash === pwHash);
    if (!found) throw new Error("이메일 또는 비밀번호가 일치하지 않습니다.");
  }

  const myLessons = getCoachLessons(found.id);
  let lessonId = myLessons[0]?.id || "";
  if (state.urlLessonId && myLessons.some((l) => l.id === state.urlLessonId)) {
    lessonId = state.urlLessonId;
  }
  if (!lessonId) {
    lessonId = genId("lsn");
    await saveLesson({
      id: lessonId,
      coachId: found.id,
      coachAuthUid: found.authUid || found.id,
      coachName: found.name,
      clubName: found.clubName || "",
      title: "기본 레슨반",
      startHour: 18,
      endHour: 22,
      weekdaysLabel: "월~금",
      description: "",
      createdAt: Date.now(),
    });
  }

  state.currentUser = { ...found, role: "instructor", coachId: found.id };
  state.currentCoachId = found.id;
  state.currentLessonId = lessonId;
  state.coachHubPending = true;
  saveSessionLocal({ role: "instructor", id: found.id, coachId: found.id, passwordHash: found.passwordHash || "", lessonId });
  subscribeStudents(found.id);
  subscribeDay(lessonId, state.selectedDate);
  syncFcmTokenIfAvailable();
  triggerRender();
}

export async function registerStudent({ lessonId, name, phone, level, pin }) {
  const lesson = state.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new Error("참여할 레슨을 먼저 선택해 주세요.");
  const roster = await fetchStudentsOnce(lesson.coachId);
  const dup = roster.find((s) => s.name === name);
  if (dup) throw new Error("이 강사님께 이미 등록된 이름입니다. 로그인 탭을 이용해 주세요.");

  const pinHash = await sha256(pin);
  const studentObj = {
    id: genId("std"),
    authUid: getAuthUid(),
    coachId: lesson.coachId,
    name,
    pinHash,
    phone: phone || "",
    level: level || "",
    lessonIds: [lesson.id],
    monthlyQuota: 0,
    cycleStartDay: 0,
    regularSchedules: [],
    memo: "",
    status: "active",
    createdAt: Date.now(),
  };

  await saveStudent(lesson.coachId, studentObj);
  state.currentUser = { ...studentObj, role: "student" };
  state.currentCoachId = lesson.coachId;
  state.currentLessonId = lesson.id;
  saveSessionLocal({ role: "student", id: studentObj.id, coachId: lesson.coachId, pinHash, lessonId: lesson.id });
  subscribeStudents(lesson.coachId);
  subscribeDay(lesson.id, state.selectedDate);
  syncFcmTokenIfAvailable();
  triggerRender();
}

export async function loginStudent({ lessonId, name, pin }) {
  const lesson = state.lessons.find((l) => l.id === lessonId);
  if (!lesson) throw new Error("참여할 레슨을 먼저 선택해 주세요.");
  const pinHash = await sha256(pin);
  const roster = await fetchStudentsOnce(lesson.coachId);
  const found = roster.find((s) => s.name === name && s.pinHash === pinHash);
  if (!found) throw new Error("수강생 이름 또는 PIN 번호가 일치하지 않습니다.");

  const currentUid = getAuthUid();
  const nextIds = Array.isArray(found.lessonIds)
    ? Array.from(new Set([...found.lessonIds, lesson.id]))
    : [lesson.id];

  // Update only allowed student fields per hardened Firestore rules
  if (found.authUid !== currentUid || !(found.lessonIds || []).includes(lesson.id)) {
    await patchStudentFields(lesson.coachId, found.id, {
      lessonIds: nextIds,
      authUid: currentUid,
    });
    found.lessonIds = nextIds;
    found.authUid = currentUid;
  }

  state.currentUser = { ...found, role: "student" };
  state.currentCoachId = lesson.coachId;
  state.currentLessonId = lesson.id;
  saveSessionLocal({ role: "student", id: found.id, coachId: lesson.coachId, pinHash, lessonId: lesson.id });
  subscribeStudents(lesson.coachId);
  subscribeDay(lesson.id, state.selectedDate);
  syncFcmTokenIfAvailable();
  triggerRender();
}

/* ===================== Lesson (Class) Management ===================== */
export async function createNewLesson({ title, startHour, endHour, cycleStartDay = 1, weekdaysLabel, description }) {
  if (!isCoach()) return;
  const coach = getCurrentCoach();
  const sh = Math.max(6, Math.min(22, Number(startHour) || 18));
  const eh = Math.max(sh + 1, Math.min(24, Number(endHour) || 22));
  const id = genId("lsn");

  await saveLesson({
    id,
    coachId: state.currentCoachId,
    coachAuthUid: coach?.authUid || getAuthUid(),
    coachName: coach?.name || state.currentUser.name,
    clubName: coach?.clubName || state.currentUser.clubName || "",
    title: title.trim(),
    startHour: sh,
    endHour: eh,
    cycleStartDay: Math.max(1, Math.min(31, Number(cycleStartDay) || 1)),
    weekdaysLabel: (weekdaysLabel || "").trim(),
    description: (description || "").trim(),
    isActive: true,
    delayNotice: "",
    delayNoticeAt: 0,
    timer: { ...DEFAULT_TIMER },
    createdAt: Date.now(),
  });
  selectLesson(id);
  toast(`새 레슨 [${title.trim()}]이 추가되었습니다`, "success");
}

export async function updateCurrentLessonMeta(patch) {
  if (!isCoach() || !state.currentLessonId) return;
  await updateLessonFields(state.currentLessonId, patch);
}

export async function deleteCurrentLesson() {
  if (!isCoach() || !state.currentLessonId) return;
  const myLessons = getCoachLessons(state.currentCoachId);
  if (myLessons.length <= 1) {
    toast("최소 1개의 레슨은 유지되어야 합니다.", "error");
    return;
  }
  const target = getCurrentLesson();
  if (!confirm(`[${target?.title}] 레슨을 목록에서 삭제(비활성화)할까요?`)) return;
  await archiveLesson(state.currentLessonId);
  const next = myLessons.find((l) => l.id !== state.currentLessonId);
  if (next) selectLesson(next.id);
  toast("레슨이 삭제되었습니다", "info");
}

export async function updateCoachProfile({ name, clubName, newPassword }) {
  if (!isCoach()) return;
  const coach = getCurrentCoach();
  if (!coach) return;
  if (newPassword) {
    if (newPassword.length < 6) throw new Error("새 비밀번호는 6자 이상으로 입력해 주세요.");
    await authUpdateOwnPassword(newPassword);
  }
  const patch = {
    ...coach,
    name: name.trim() || coach.name,
    clubName: clubName.trim(),
    ...(state.mode === "local" && newPassword ? { passwordHash: await sha256(newPassword) } : {}),
    updatedAt: Date.now(),
  };
  await saveCoach(patch);
  for (const l of getCoachLessons(coach.id)) {
    await updateLessonFields(l.id, { coachName: patch.name, clubName: patch.clubName });
  }
  state.currentUser = { ...patch, role: "instructor", coachId: coach.id };
  saveSessionLocal({
    role: "instructor",
    id: coach.id,
    coachId: coach.id,
    passwordHash: patch.passwordHash || "",
    lessonId: state.currentLessonId,
  });
  toast("강사 정보가 저장되었습니다", "success");
  triggerRender();
}

/* ===================== Student Management (Coach CRUD) ===================== */
export async function upsertStudentByCoach({
  id,
  name,
  phone,
  level,
  lessonIds,
  monthlyQuota,
  cycleStartDay = 0,
  regularSchedules = [],
  memo,
  status,
  pin,
}) {
  if (!isCoach()) return null;
  const cleanName = name.trim();
  if (!cleanName) throw new Error("수강생 이름을 입력해 주세요.");

  const cleanRules = normalizeRegularSchedules(regularSchedules);
  const ruleLessonIds = cleanRules.map((r) => r.lessonId).filter(Boolean);
  const mergedLessonIds = Array.from(
    new Set([
      ...(Array.isArray(lessonIds) ? lessonIds : []),
      ...ruleLessonIds,
    ].filter(Boolean))
  );

  if (!id) {
    const dup = state.students.find((s) => s.name === cleanName);
    if (dup) throw new Error("이미 등록된 수강생 이름입니다.");
    if (!pin || pin.length < 4 || pin.length > 6) throw new Error("초기 PIN은 숫자 4~6자리로 입력해 주세요.");
    const newObj = {
      id: genId("std"),
      authUid: "",
      coachId: state.currentCoachId,
      name: cleanName,
      pinHash: await sha256(pin),
      phone: (phone || "").trim(),
      level: (level || "").trim(),
      lessonIds: mergedLessonIds.length ? mergedLessonIds : [state.currentLessonId].filter(Boolean),
      monthlyQuota: Math.max(0, Number(monthlyQuota) || 0),
      cycleStartDay: Math.max(0, Math.min(31, Number(cycleStartDay) || 0)),
      regularSchedules: cleanRules,
      memo: (memo || "").trim(),
      status: status === "paused" ? "paused" : "active",
      createdAt: Date.now(),
    };
    await saveStudent(state.currentCoachId, newObj);
    toast(
      cleanRules.length > 0
        ? `${cleanName}님이 정기레슨 수강생으로 등록되었습니다`
        : `${cleanName}님이 등록되었습니다`,
      "success"
    );
    return newObj;
  } else {
    const existing = state.students.find((s) => s.id === id);
    if (!existing) throw new Error("수강생 정보를 찾을 수 없습니다.");
    const dup = state.students.find((s) => s.id !== id && s.name === cleanName);
    if (dup) throw new Error("다른 수강생이 이미 같은 이름을 사용 중입니다.");

    const updated = {
      ...existing,
      name: cleanName,
      phone: (phone || "").trim(),
      level: (level || "").trim(),
      lessonIds: mergedLessonIds,
      monthlyQuota: Math.max(0, Number(monthlyQuota) || 0),
      cycleStartDay: Math.max(0, Math.min(31, Number(cycleStartDay) || 0)),
      regularSchedules: cleanRules,
      memo: (memo || "").trim(),
      status: status === "paused" ? "paused" : "active",
    };
    if (pin && pin.length >= 4 && pin.length <= 6) {
      updated.pinHash = await sha256(pin);
    }
    await saveStudent(state.currentCoachId, updated);
    toast(`${cleanName}님 정보가 수정되었습니다`, "success");
    return updated;
  }
}

export async function toggleStudentInCurrentLesson(studentId) {
  if (!isCoach() || !state.currentLessonId) return;
  const existing = state.students.find((s) => s.id === studentId);
  if (!existing) return;
  const curIds = new Set(existing.lessonIds || []);
  let added = false;
  if (curIds.has(state.currentLessonId)) {
    curIds.delete(state.currentLessonId);
  } else {
    curIds.add(state.currentLessonId);
    added = true;
  }
  await saveStudent(state.currentCoachId, { ...existing, lessonIds: Array.from(curIds) });
  const lessonTitle = getCurrentLesson()?.title || "현재 레슨";
  toast(added ? `${existing.name}님을 [${lessonTitle}]에 배정했습니다` : `${existing.name}님을 [${lessonTitle}]에서 제외했습니다`, "info");
}

export async function resetStudentPin(studentId, newPin) {
  if (!isCoach()) return;
  const existing = state.students.find((s) => s.id === studentId);
  if (!existing) return;
  await saveStudent(state.currentCoachId, { ...existing, pinHash: await sha256(newPin) });
  toast(`${existing.name}님 PIN이 변경되었습니다`, "success");
}

export async function removeStudentByCoach(studentId) {
  if (!isCoach()) return;
  const existing = state.students.find((s) => s.id === studentId);
  if (!existing) return;
  if (!confirm(`[${existing.name}] 수강생을 목록에서 삭제할까요?\n(기존 월간 달력 레슨 기록은 그대로 보존됩니다.)`)) return;
  await deleteStudentDoc(state.currentCoachId, studentId);
  toast(`${existing.name}님이 삭제되었습니다`, "info");
}

/* ===================== Log Helper ===================== */
export async function recordLog(entry) {
  const lesson = getCurrentLesson();
  const lessonId = entry.lessonId || state.currentLessonId;
  const id = entry.id || genId("log");
  const rType = entry.recordType === "absent" || entry.recordType === "cancel" ? entry.recordType : "lesson";
  const times = rType === "cancel" && entry.cancelScope === "day" ? 0 : Number(entry.times) === 2 ? 2 : 1;

  const docObj = {
    id,
    lessonId,
    lessonTitle: lesson?.title || "",
    coachId: state.currentCoachId,
    recordType: rType,
    cancelScope: rType === "cancel" ? entry.cancelScope || "slot" : "",
    date: entry.date,
    month: String(entry.date).slice(0, 7),
    startTime: entry.startTime || "",
    actualStartStr: entry.actualStartStr || "",
    actualEndStr: entry.actualEndStr || "",
    times,
    scheduledMin: times * 15,
    actualMin: rType === "lesson" ? Math.max(1, Math.round(Number(entry.actualMin) || times * 15)) : 0,
    studentId: entry.studentId || "",
    studentName: String(
      entry.studentName || (rType === "cancel" && entry.cancelScope === "day" ? "전체 결강" : "현장 레슨")
    ).trim(),
    instructorId: entry.instructorId || state.currentCoachId || "",
    instructorName: entry.instructorName || lesson?.coachName || state.currentUser?.name || "강사",
    isLate: rType === "lesson" ? Boolean(entry.isLate) : false,
    reason: String(entry.reason || "").trim(),
    memo: String(entry.memo || "").trim(),
    createdAt: Date.now(),
  };

  await saveLogDoc(lessonId, docObj);
  return id;
}

export async function removeLog(logId) {
  if (!isCoach()) return;
  await deleteLogDoc(state.currentLessonId, logId);
  toast("기록이 삭제되었습니다", "info");
}

/* ===================== Timer Actions (Coach) ===================== */
async function saveTimer(timerObj) {
  await updateLessonFields(state.currentLessonId, { timer: timerObj });
}

export async function startLessonTimer({ studentId = "", studentName, times, booking = null, dateStr = null }) {
  if (!isCoach() || state.busy || !state.currentLessonId) return;
  if (isDayCancelled() && !confirm("이 날짜는 전체 결강(휴강) 상태입니다. 그래도 레슨을 시작할까요?")) return;
  hideVisualFlashAlert();
  unlockAudio();

  const curTimer = getCurrentTimer();
  if (curTimer.status === "lesson") {
    if (!confirm(`진행 중인 [${curTimer.studentName}] 레슨을 완료 기록하고 새 레슨을 시작할까요?`)) return;
    await finishLessonTimer();
  }

  state.busy = true;
  try {
    const now = Date.now();
    const durSec = (Number(times) === 2 ? 2 : 1) * 15 * 60;
    const actualStartStr = fmtHMS(new Date(now));
    const bDate = booking ? dateStr || state.selectedDate : localDateStr();

    if (booking) {
      await mutateDayBookings(state.currentLessonId, bDate, (map) => {
        if (map[booking.startTime]) {
          map[booking.startTime].status = "active";
          map[booking.startTime].actualStartStr = actualStartStr;
          map[booking.startTime].instructorName = state.currentUser.name;
        }
        return map;
      });
    }

    await saveTimer({
      status: "lesson",
      isPaused: false,
      startTs: now,
      endTs: now + durSec * 1000,
      durationSec: durSec,
      pausedRemainingSec: 0,
      delayAddedSec: 0,
      studentId: studentId || booking?.studentId || "",
      studentName: String(studentName || "현장 레슨").trim(),
      instructorId: state.currentUser.id,
      instructorName: state.currentUser.name,
      bookingStartTime: booking ? booking.startTime : "",
      bookingDate: bDate,
      times: Number(times) === 2 ? 2 : 1,
      actualStartStr,
      isLate: Boolean(booking?.isLate),
      memo: booking?.memo || "",
      label: "",
    });
    syncScreenWakeLock(true);
    toast(`${studentName}님 (${times}타임) 레슨 시작!`, "success");
  } catch (err) {
    toast(`시작 오류: ${err.message}`, "error");
  } finally {
    state.busy = false;
  }
}

export async function togglePauseTimer() {
  const t = getCurrentTimer();
  if (!isCoach() || t.status === "idle") return;
  unlockAudio();
  if (!t.isPaused) {
    const rem = Math.max(0, Math.ceil((Number(t.endTs) - Date.now()) / 1000));
    await saveTimer({ ...t, isPaused: true, pausedRemainingSec: rem });
    syncScreenWakeLock(false);
  } else {
    const rem = Math.max(0, Number(t.pausedRemainingSec || 0));
    await saveTimer({ ...t, isPaused: false, endTs: Date.now() + rem * 1000, pausedRemainingSec: 0 });
    syncScreenWakeLock(true);
  }
}

export async function extendActiveTimer(min = 5) {
  const t = getCurrentTimer();
  if (!isCoach() || t.status === "idle") return;
  hideVisualFlashAlert();
  const addSec = min * 60;
  const next = t.isPaused
    ? {
        ...t,
        pausedRemainingSec: Number(t.pausedRemainingSec || 0) + addSec,
        durationSec: Number(t.durationSec || 0) + addSec,
        delayAddedSec: Number(t.delayAddedSec || 0) + addSec,
      }
    : {
        ...t,
        endTs: Number(t.endTs || Date.now()) + addSec * 1000,
        durationSec: Number(t.durationSec || 0) + addSec,
        delayAddedSec: Number(t.delayAddedSec || 0) + addSec,
      };
  await saveTimer(next);
  toast(`+${min}분 연장 (수강생 화면에 지연 실시간 반영)`, "success");
}

export async function startManualBreakTimer(min, label) {
  if (!isCoach() || !state.currentLessonId) return;
  unlockAudio();
  const now = Date.now();
  const durSec = min * 60;
  await saveTimer({
    ...DEFAULT_TIMER,
    status: "break",
    startTs: now,
    endTs: now + durSec * 1000,
    durationSec: durSec,
    instructorId: state.currentUser.id,
    instructorName: state.currentUser.name,
    label: label || `잠시 휴식 (${min}분)`,
  });
  syncScreenWakeLock(true);
  toast(`${min}분 수동 휴식 시작 (수강생 화면 공유됨)`, "info");
}

export async function finishLessonTimer() {
  const t = getCurrentTimer();
  if (!isCoach() || t.status !== "lesson" || state.busy) return;
  hideVisualFlashAlert();
  state.busy = true;
  try {
    const now = Date.now();
    const endStr = fmtHMS(new Date(now));
    const logDate = t.bookingDate || localDateStr();
    const elapsedMin = Math.max(1, Math.round((now - Number(t.startTs || now)) / 60000));
    const schedMin = (Number(t.times) === 2 ? 2 : 1) * 15;

    if (t.bookingStartTime) {
      await mutateDayBookings(state.currentLessonId, logDate, (map) => {
        if (map[t.bookingStartTime]) {
          map[t.bookingStartTime].status = "done";
          map[t.bookingStartTime].actualEndStr = endStr;
        }
        return map;
      });
    }

    await recordLog({
      recordType: "lesson",
      date: logDate,
      startTime:
        t.bookingStartTime ||
        fmtClock(new Date(t.startTs || now).getHours() * 60 + new Date(t.startTs || now).getMinutes()),
      actualStartStr: t.actualStartStr || "",
      actualEndStr: endStr,
      times: t.times || 1,
      actualMin: Math.min(elapsedMin, schedMin + 30),
      studentId: t.studentId || "",
      studentName: t.studentName || "현장 레슨",
      instructorId: t.instructorId || state.currentUser.id,
      instructorName: t.instructorName || state.currentUser.name,
      isLate: t.isLate,
      memo: t.memo || "",
    });

    await saveTimer({ ...DEFAULT_TIMER });
    syncScreenWakeLock(false);
    toast(`${t.studentName}님 레슨 완료 · 달력에 기록됨`, "success");
  } catch (err) {
    toast(`완료 처리 오류: ${err.message}`, "error");
  } finally {
    state.busy = false;
  }
}

export async function cancelActiveTimerAndRestore() {
  const t = getCurrentTimer();
  if (!isCoach() || t.status !== "lesson") return;
  hideVisualFlashAlert();
  if (!confirm("진행 중인 타이머를 취소하고 예약을 대기 상태로 복구할까요? (완료 기록은 남지 않습니다)")) return;
  if (t.bookingStartTime) {
    await mutateDayBookings(state.currentLessonId, t.bookingDate || localDateStr(), (map) => {
      if (map[t.bookingStartTime]) {
        map[t.bookingStartTime].status = "booked";
        map[t.bookingStartTime].actualStartStr = "";
      }
      return map;
    });
  }
  await saveTimer({ ...DEFAULT_TIMER });
  syncScreenWakeLock(false);
  toast("예약 대기 상태로 복구되었습니다", "info");
}

export async function resetTimerToIdle() {
  if (!isCoach() || !state.currentLessonId) return;
  stopAlarm();
  await saveTimer({ ...DEFAULT_TIMER });
  syncScreenWakeLock(false);
}

/* ===================== Booking / Absence / Cancel Actions ===================== */
export async function createBooking({ slotTime, times, studentId, studentName, memo, isLate, isRegular = false }) {
  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    const err = checkOverlap(map, slotTime, times);
    if (err) throw new Error(err);
    map[slotTime] = {
      id: genId("bk"),
      ownerUid: getAuthUid(),
      startTime: slotTime,
      times,
      studentId: studentId || "",
      studentName,
      memo: memo || "",
      status: "booked",
      isLate: Boolean(isLate),
      isRegular: Boolean(isRegular),
      actualStartStr: "",
      actualEndStr: "",
      createdAt: Date.now(),
    };
    return map;
  });
  toast(`${slotTime} ${studentName}님 예약 완료!`, "success");
}

export async function cancelOwnBooking(slotTime) {
  const b = state.bookings[slotTime];
  if (!b || !isMyBooking(b)) return;
  if (!confirm(`${b.startTime} 예약을 단순 취소(삭제)할까요?\n(결석 기록을 달력에 남기려면 '결석 신청'을 이용해 주세요.)`)) return;
  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    delete map[slotTime];
    return map;
  });
  toast("예약이 취소되었습니다", "info");
}

export async function markBookingAbsent(slotTime, reason, clearSlot = false) {
  const cleanReason = reason || "개인 사정";
  let targetSnap = null;
  let logId = "";

  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    const cur = map[slotTime];
    if (!cur || cur.status !== "booked") return map;
    logId = cur.absentLogId || genId("abs");
    targetSnap = { ...cur };
    if (clearSlot) {
      delete map[slotTime];
    } else {
      cur.status = "absent";
      cur.absentReason = cleanReason;
      cur.absentLogId = logId;
      cur.absentBy = state.currentUser.name;
    }
    return map;
  });

  if (!targetSnap) {
    toast("이미 상태가 변경된 예약이라 결석 처리하지 않았습니다.", "error");
    return;
  }

  await recordLog({
    id: logId,
    recordType: "absent",
    date: state.selectedDate,
    startTime: targetSnap.startTime,
    times: targetSnap.times,
    studentId: targetSnap.studentId || "",
    studentName: targetSnap.studentName,
    reason: cleanReason,
    memo: targetSnap.memo || "",
  });

  toast(
    clearSlot
      ? `${targetSnap.studentName}님 결석 기록 후 시간이 비워졌습니다.`
      : `${targetSnap.studentName}님 결석 처리 완료 (달력 기록됨)`,
    "info"
  );
}

export async function markSlotCancelled(slotTime, reason) {
  if (!isCoach()) return;
  const cleanReason = reason || "강사 사정 결강";
  let targetSnap = null;
  let logId = "";

  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    const cur = map[slotTime];
    if (!cur || cur.status !== "booked") return map;
    logId = cur.cancelLogId || genId("cxl");
    targetSnap = { ...cur };
    cur.status = "cancelled";
    cur.cancelReason = cleanReason;
    cur.cancelLogId = logId;
    cur.instructorName = state.currentUser.name;
    return map;
  });

  if (!targetSnap) {
    toast("이미 상태가 변경된 예약이라 결강 처리하지 않았습니다.", "error");
    return;
  }

  await recordLog({
    id: logId,
    recordType: "cancel",
    cancelScope: "slot",
    date: state.selectedDate,
    startTime: targetSnap.startTime,
    times: targetSnap.times,
    studentId: targetSnap.studentId || "",
    studentName: targetSnap.isSlotBlock ? "시간 결강" : targetSnap.studentName,
    reason: cleanReason,
    memo: targetSnap.memo || "",
  });
  toast(`${slotTime} 강사 결강 처리 완료`, "violet");
}

export async function blockEmptySlotAsCancel(slotTime, times, reason) {
  if (!isCoach()) return;
  const cleanReason = reason || "강사 사정 결강";
  const logId = genId("cxl");
  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    const err = checkOverlap(map, slotTime, times);
    if (err) throw new Error(err);
    map[slotTime] = {
      id: genId("blk"),
      startTime: slotTime,
      times,
      studentId: "",
      studentName: "강사 결강",
      isSlotBlock: true,
      status: "cancelled",
      cancelReason: cleanReason,
      cancelLogId: logId,
      instructorName: state.currentUser.name,
      memo: cleanReason,
      createdAt: Date.now(),
    };
    return map;
  });

  await recordLog({
    id: logId,
    recordType: "cancel",
    cancelScope: "slot",
    date: state.selectedDate,
    startTime: slotTime,
    times,
    studentId: "",
    studentName: "강사 결강(예약 차단)",
    reason: cleanReason,
  });
  toast(`${slotTime} (${times * 15}분) 강사 결강으로 막았습니다`, "violet");
}

export async function setFullDayCancel(dateStr, reason, markExistingBookings = true) {
  if (!isCoach()) return;
  const lesson = getCurrentLesson();
  const cleanReason = reason || "강사 개인 사정 휴강";
  const dayLogId = `cancel_day_${dateStr}`;
  const affectedLogs = [];

  await mutateDayDoc(state.currentLessonId, dateStr, (docObj) => {
    docObj.dayStatus = {
      type: "cancelled",
      reason: cleanReason,
      instructorId: state.currentUser.id,
      instructorName: state.currentUser.name,
      logId: dayLogId,
      createdAt: Date.now(),
    };
    if (markExistingBookings) {
      for (const b of Object.values(docObj.bookings || {})) {
        if (b && b.status === "booked") {
          const cid = b.cancelLogId || genId("cxl");
          b.status = "cancelled";
          b.cancelledByDay = true;
          b.cancelReason = cleanReason;
          b.cancelLogId = cid;
          affectedLogs.push({ ...b, cancelLogId: cid });
        }
      }
    }
    return docObj;
  });

  await recordLog({
    id: dayLogId,
    recordType: "cancel",
    cancelScope: "day",
    date: dateStr,
    startTime: `${pad(lesson?.startHour ?? 18)}:00~${pad(lesson?.endHour ?? 22)}:00`,
    times: 0,
    studentId: "",
    studentName: "전체 결강(휴강)",
    reason: cleanReason,
  });

  for (const ab of affectedLogs) {
    await recordLog({
      id: ab.cancelLogId,
      recordType: "cancel",
      cancelScope: "slot",
      date: dateStr,
      startTime: ab.startTime,
      times: ab.times,
      studentId: ab.studentId || "",
      studentName: ab.studentName,
      reason: `[전체 결강] ${cleanReason}`,
    });
  }
  toast(`${dateStr} 전체 결강 처리 완료`, "violet");
}

export async function clearFullDayCancel(dateStr) {
  if (!isCoach()) return;
  const toDeleteLogs = [`cancel_day_${dateStr}`];
  await mutateDayDoc(state.currentLessonId, dateStr, (docObj) => {
    if (docObj.dayStatus?.logId) toDeleteLogs.push(docObj.dayStatus.logId);
    docObj.dayStatus = null;
    for (const b of Object.values(docObj.bookings || {})) {
      if (b && b.status === "cancelled" && b.cancelledByDay) {
        if (b.cancelLogId) toDeleteLogs.push(b.cancelLogId);
        b.status = "booked";
        b.cancelledByDay = false;
        b.cancelReason = "";
        b.cancelLogId = "";
      }
    }
    return docObj;
  });
  for (const lid of new Set(toDeleteLogs)) {
    await deleteLogDoc(state.currentLessonId, lid);
  }
  toast(`${dateStr} 결강 해제 · 정상 운영으로 복구되었습니다`, "success");
}

export async function restoreBookingToBooked(slotTime) {
  const logsToRemove = new Set();
  let wasSlotBlock = false;
  let found = false;

  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    const cur = map[slotTime];
    if (!cur) return map;
    found = true;
    wasSlotBlock = Boolean(cur.isSlotBlock);
    if (cur.absentLogId) logsToRemove.add(cur.absentLogId);
    if (cur.cancelLogId) logsToRemove.add(cur.cancelLogId);
    if (cur.isSlotBlock) {
      delete map[slotTime];
    } else {
      cur.status = "booked";
      cur.actualStartStr = "";
      cur.absentReason = "";
      cur.absentLogId = "";
      cur.cancelReason = "";
      cur.cancelLogId = "";
      cur.cancelledByDay = false;
    }
    return map;
  });
  if (!found) return;
  for (const id of logsToRemove) await deleteLogDoc(state.currentLessonId, id);

  const t = getCurrentTimer();
  if (t.bookingStartTime === slotTime && t.bookingDate === state.selectedDate) {
    await resetTimerToIdle();
  }
  toast(wasSlotBlock ? "결강 차단 해제(빈 칸 복구)" : "예약 대기 상태로 복구되었습니다", "success");
}

export async function pushBookingBackAsLate(slotTime) {
  if (!isCoach()) return;
  const booked = Object.values(state.bookings || {})
    .filter((b) => b && b.status === "booked")
    .sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
  const idx = booked.findIndex((b) => b.startTime === slotTime);
  if (idx < 0) return;
  const cur = booked[idx];
  const next = booked[idx + 1];

  try {
    if (next) {
      await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) =>
        swapTwoBookings(map, cur.startTime, next.startTime, true)
      );
      toast(`${cur.studentName}님 지각 처리 · ${next.studentName}님과 순서 교체됨`, "success");
    } else {
      const targetTime = toHM(toMin(cur.startTime) + 15);
      await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
        const err = checkOverlap(map, targetTime, Number(cur.times) === 2 ? 2 : 1, cur.startTime);
        if (err) throw new Error("뒤에 교체할 예약도 없고 15분 뒤 칸도 비어있지 않습니다.");
        const item = { ...map[cur.startTime], startTime: targetTime, isLate: true };
        delete map[cur.startTime];
        map[targetTime] = item;
        return map;
      });
      toast(`${cur.studentName}님 지각 처리 · ${targetTime}으로 이동됨`, "success");
    }
  } catch (err) {
    toast(err.message, "error");
  }
}

export async function copyLastWeekSchedule() {
  if (!isCoach()) return;
  if (isDayCancelled()) {
    toast("결강일에는 지난주 시간표를 복사할 수 없습니다. 먼저 결강을 해제해 주세요.", "error");
    return;
  }
  const prevDate = addDays(state.selectedDate, -7);
  const prevDoc = await readDayDocOnce(state.currentLessonId, prevDate);
  const source = Object.values(prevDoc.bookings || {}).filter(
    (b) => b && !b.isSlotBlock && ["booked", "done", "active", "absent", "cancelled"].includes(b.status)
  );
  if (source.length === 0) {
    toast(`지난주 같은 요일(${prevDate})에 예약 기록이 없습니다.`, "error");
    return;
  }
  if (!confirm(`지난주(${prevDate}) 수강생 예약 ${source.length}건을 ${state.selectedDate} 빈 칸에 복사할까요?`)) return;

  let added = 0;
  await mutateDayBookings(state.currentLessonId, state.selectedDate, (map) => {
    for (const s of source) {
      if (!checkOverlap(map, s.startTime, Number(s.times) === 2 ? 2 : 1)) {
        map[s.startTime] = {
          id: genId("bk"),
          ownerUid: getAuthUid(),
          startTime: s.startTime,
          times: Number(s.times) === 2 ? 2 : 1,
          studentId: s.studentId || "",
          studentName: s.studentName,
          memo: s.memo || "",
          status: "booked",
          isLate: false,
          actualStartStr: "",
          actualEndStr: "",
          createdAt: Date.now(),
        };
        added++;
      }
    }
    return map;
  });
  toast(`지난주 예약 ${added}건을 불러왔습니다.`, "success");
}

/* ===================== Regular Schedule Auto-Fill (Single Day & Weekly Bulk) ===================== */
export function getRegularCandidatesForDate(dateStr, lessonId = state.currentLessonId) {
  const dow = parseDate(dateStr).getDay();
  const candidates = [];
  for (const s of state.students || []) {
    if (!s || s.status === "paused") continue;
    const rules = getStudentRegularSchedules(s, lessonId);
    for (const r of rules) {
      if (r.days.includes(dow)) {
        candidates.push({
          studentId: s.id,
          studentName: s.name,
          level: s.level || "",
          startTime: r.startTime,
          times: r.times,
          ruleId: r.id,
        });
      }
    }
  }
  return candidates.sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
}

export async function fillRegularSchedulesForDate(dateStr = state.selectedDate, { silent = false } = {}) {
  if (!isCoach() || !state.currentLessonId) return { added: 0, skipped: 0, cancelled: false, total: 0 };
  const lesson = getCurrentLesson();
  const candidates = getRegularCandidatesForDate(dateStr, state.currentLessonId);

  if (candidates.length === 0) {
    if (!silent) {
      toast(
        `${dateStr} (${getDayKo(dateStr)}요일)에 등록된 정기레슨이 없습니다. [👥 수강생 관리]에서 고정 요일·시간을 등록해 주세요.`,
        "info"
      );
    }
    return { added: 0, skipped: 0, cancelled: false, total: 0 };
  }

  let added = 0;
  let skipped = 0;
  let cancelled = false;

  await mutateDayDoc(state.currentLessonId, dateStr, (docObj) => {
    if (docObj.dayStatus?.type === "cancelled") {
      cancelled = true;
      skipped = candidates.length;
      return docObj;
    }
    const map = docObj.bookings || {};
    for (const c of candidates) {
      const err = checkOverlap(map, c.startTime, c.times, [], lesson);
      if (err) {
        skipped++;
        continue;
      }
      map[c.startTime] = {
        id: genId("regbk"),
        ownerUid: getAuthUid(),
        startTime: c.startTime,
        times: c.times,
        studentId: c.studentId,
        studentName: c.studentName,
        memo: "",
        status: "booked",
        isLate: false,
        isRegular: true,
        actualStartStr: "",
        actualEndStr: "",
        createdAt: Date.now(),
      };
      added++;
    }
    docObj.bookings = map;
    return docObj;
  });

  if (!silent) {
    if (cancelled) {
      toast(`${dateStr}은 강사 결강일이라 정기레슨을 채우지 않았습니다.`, "violet");
    } else if (added > 0) {
      toast(
        skipped > 0
          ? `📌 정기레슨 ${added}건을 채웠습니다 (기존 예약/범위 외 ${skipped}건 건너뜀)`
          : `📌 정기레슨 ${added}건을 시간표에 채웠습니다!`,
        "success"
      );
    } else {
      toast(`이미 모든 정기레슨(${skipped}건)이 채워져 있거나 운영 시간 범위 밖입니다.`, "info");
    }
  }

  return { added, skipped, cancelled, total: candidates.length };
}

export async function fillRegularSchedulesForWeek(weekOffset = 0, refDateStr = state.selectedDate) {
  if (!isCoach() || !state.currentLessonId) return;
  const dates = getWeekDatesFrom(refDateStr, weekOffset);
  let totalAdded = 0;
  let totalSkipped = 0;
  let cancelledDays = 0;
  let matchedDays = 0;

  for (const d of dates) {
    const res = await fillRegularSchedulesForDate(d, { silent: true });
    if (res.total > 0) matchedDays++;
    totalAdded += res.added;
    totalSkipped += res.skipped;
    if (res.cancelled) cancelledDays++;
  }

  const label = weekOffset === 0 ? "이번 주" : weekOffset === 1 ? "다음 주" : "선택 주간";
  if (matchedDays === 0) {
    toast("이 레슨에 등록된 정기레슨 수강생이 없습니다. [👥 수강생 관리]에서 먼저 등록해 주세요.", "info");
    return;
  }
  if (totalAdded > 0) {
    const extra = [];
    if (totalSkipped > 0) extra.push(`건너뜀 ${totalSkipped}건`);
    if (cancelledDays > 0) extra.push(`결강일 ${cancelledDays}일`);
    toast(
      `📅 ${label}(${dates[0].slice(5)}~${dates[6].slice(5)}) 정기레슨 ${totalAdded}건 일괄 생성!${extra.length ? ` (${extra.join(", ")})` : ""}`,
      "success"
    );
  } else {
    toast(`${label}에 새로 채울 빈 정기레슨 칸이 없습니다. (기존 예약/결강 ${totalSkipped}건)`, "info");
  }
}

/* ===================== Exports & KakaoTalk Notices ===================== */
export async function copyTodayNotice() {
  const lesson = getCurrentLesson();
  const timer = getCurrentTimer();
  const { map: infoMap } = computeDelayInfo(state.bookings, timer, state.selectedDate);
  const list = Object.values(state.bookings || {})
    .filter((b) => b && ["booked", "active", "done", "absent", "cancelled"].includes(b.status))
    .sort((a, b) => toMin(a.startTime) - toMin(b.startTime));

  const clubPrefix = lesson?.clubName ? `${lesson.clubName} · ` : "";
  const lines = [
    `[${clubPrefix}${lesson?.title || "탁구 레슨"}] ${state.selectedDate} (${getDayKo(state.selectedDate)}) 현황`,
    `담당 ${fmtCoachLabel(lesson?.coachName)} · 운영 ${pad(lesson?.startHour ?? 18)}:00~${pad(lesson?.endHour ?? 22)}:00`,
  ];
  if (isDayCancelled()) lines.push(`🚫 전체 결강(휴강): ${state.dayStatus.reason || "강사 사정"}`);
  if (lesson?.delayNotice) lines.push(`📢 공지: ${lesson.delayNotice}`);
  if (timer.status === "lesson") lines.push(`▶ 현재 진행: ${timer.studentName}님 (${timer.times}타임)`);
  lines.push("──────────");
  if (list.length === 0) {
    lines.push(isDayCancelled() ? "전체 휴강일입니다." : "등록된 예약이 없습니다.");
  } else {
    for (const b of list) {
      const info = infoMap[b.startTime];
      const dTxt = b.status === "booked" && info?.delayMin > 0 ? ` [예상 ${fmtClock(info.expStart)}, +${info.delayMin}분]` : "";
      const st =
        b.status === "done"
          ? " (완료)"
          : b.status === "active"
          ? " (진행중)"
          : b.status === "absent"
          ? ` (결석:${b.absentReason || "사유"})`
          : b.status === "cancelled"
          ? ` (강사결강:${b.cancelReason || "사유"})`
          : "";
      lines.push(`• ${b.startTime} ${b.studentName} (${b.times}타임)${st}${b.status === "booked" && b.isLate ? " [지각]" : ""}${dTxt}`);
    }
  }
  const shareUrl = `${window.location.origin}${window.location.pathname}?coach=${encodeURIComponent(state.currentCoachId)}&lesson=${encodeURIComponent(state.currentLessonId)}&role=student`;
  lines.push(`\n실시간 확인·예약:\n${shareUrl}`);
  toast((await copyText(lines.join("\n"))) ? "카톡 현황 문구 복사 완료!" : "복사 실패", "success");
}

export async function copyMonthlyNotice(scopedLogs, periodLabel = "") {
  const lesson = getCurrentLesson();
  const map = {};
  const dayCxls = new Set();
  for (const l of scopedLogs) {
    const rType = getLogType(l);
    if (rType === "cancel" && l.cancelScope === "day") {
      dayCxls.add(l.date);
      continue;
    }
    if (isBlockCancelLog(l)) continue;
    const k = l.studentName || "현장 레슨";
    if (!map[k]) map[k] = { count: 0, times: 0, abs: 0, cxl: 0 };
    if (rType === "lesson") {
      map[k].count++;
      map[k].times += Number(l.times) === 2 ? 2 : 1;
    } else if (rType === "absent") map[k].abs++;
    else if (rType === "cancel") map[k].cxl++;
  }
  const lines = [`[${lesson?.title || "탁구 레슨"}] ${periodLabel || state.selectedMonth} 레슨 집계`];
  if (dayCxls.size > 0) lines.push(`🚫 전체 결강일: ${Array.from(dayCxls).sort().join(", ")}`);
  Object.entries(map)
    .sort((a, b) => b[1].times - a[1].times)
    .forEach(([name, v]) => {
      const extra = [];
      if (v.abs > 0) extra.push(`결석 ${v.abs}`);
      if (v.cxl > 0) extra.push(`결강 ${v.cxl}`);
      lines.push(`• ${name}: 완료 ${v.count}회 (${v.times}타임)${extra.length ? ` · ${extra.join(", ")}` : ""}`);
    });
  toast((await copyText(lines.join("\n"))) ? "월간 요약 복사 완료!" : "복사 실패", "success");
}

export function downloadMonthlyCsv(scopedLogs, periodTag = "") {
  const lesson = getCurrentLesson();
  const logs = [...scopedLogs].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
  const head = ["날짜", "요일", "레슨명", "구분", "수강생", "담당강사", "예약시각", "실제시작", "실제종료", "타임", "기준분", "실제분", "지각", "사유/메모"];
  const typeLabel = { lesson: "완료", absent: "결석", cancel: "강사결강" };
  const rows = [head.map(csvCell).join(",")];
  for (const l of logs) {
    const rType = getLogType(l);
    const note = rType === "lesson" ? l.memo || "" : l.reason || l.memo || "";
    rows.push(
      [
        l.date,
        getDayKo(l.date),
        l.lessonTitle || lesson?.title || "",
        typeLabel[rType] || "완료",
        l.studentName,
        l.instructorName || "",
        l.startTime,
        l.actualStartStr,
        l.actualEndStr,
        l.times,
        l.scheduledMin || 0,
        l.actualMin || "",
        l.isLate ? "지각" : "",
        note,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  downloadFile("\uFEFF" + rows.join("\r\n"), `탁구레슨_${lesson?.title || "기록"}_${periodTag || state.selectedMonth}.csv`, "text/csv;charset=utf-8");
  toast("월간 CSV 다운로드 완료", "success");
}
