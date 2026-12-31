import { localDateStr, localMonthStr } from "./utils.js";

export const DEFAULT_TIMER = {
  status: "idle", // idle | lesson | break
  isPaused: false,
  startTs: 0,
  endTs: 0,
  durationSec: 0,
  pausedRemainingSec: 0,
  delayAddedSec: 0,
  studentId: "",
  studentName: "",
  instructorId: "",
  instructorName: "",
  bookingStartTime: "",
  bookingDate: "",
  times: 1,
  actualStartStr: "",
  isLate: false,
  memo: "",
  label: "",
};

const params = new URLSearchParams(window.location.search);

export const state = {
  mode: "local", // cloud | local
  syncStatus: "connecting", // connecting | live | local | error
  syncError: "",
  appId: "tt-lesson-manager",

  // URL hints
  urlLessonId: params.get("lesson") || "",
  urlCoachId: params.get("coach") || "",

  // Auth UI state (4-step onboarding: gate -> action -> form -> coachReady)
  authStep: params.get("role") === "admin" ? "form" : "gate", // gate | action | form
  authRole:
    params.get("role") === "instructor"
      ? "instructor"
      : params.get("role") === "admin"
      ? "superadmin"
      : "student",
  authMode: "login", // login | signup
  coachHubPending: false, // true right after instructor login/register -> shows "강사 화면 바로가기"
  authSelectedCoachId: params.get("coach") || "",
  authSelectedLessonId: params.get("lesson") || "",

  // Logged-in session
  // Super Admin: { role: "superadmin", id: "superadmin", name, pinHash }
  // Coach:       { role: "instructor", id, coachId, name, clubName, pinHash }
  // Student:     { role: "student", id, coachId, name, pinHash, phone, level, lessonIds }
  currentUser: null,

  // Active workspace context
  currentCoachId: "",
  currentLessonId: params.get("lesson") || "",
  activeTab: "schedule", // schedule | students | calendar
  studentsScope: "current", // current (현재 레슨 수강생) | all (내 전체 수강생)
  calView: "grid", // grid | stats
  calPeriodMode: "month", // month (1일~말일) | cycle (기준일 주기)
  calCustomStartDay: 0, // 0 = auto (selected student or lesson default), 1..31 = coach override
  selectedDate: localDateStr(),
  selectedMonth: localMonthStr(),
  calSelectedDate: localDateStr(),
  soundOn: true,
  topBannerHidden: (() => {
    try {
      return localStorage.getItem("ttm_v4_top_banner_hidden") === "1";
    } catch (_) {
      return false;
    }
  })(),
  alarmDurationSec: (() => {
    try {
      const saved = localStorage.getItem("ttm_v4_alarm_sec");
      if (saved !== null && [0, 10, 20, 30].includes(Number(saved))) return Number(saved);
    } catch (_) {}
    return 10;
  })(),

  // Global directory & workspace data
  superAdmin: null, // { id: "superadmin", name, pinHash, createdAt }
  coaches: [],
  lessons: [], // active lessons across all coaches
  students: [], // students of currentCoachId
  adminStudentCounts: {}, // { [coachId]: count } loaded in superadmin view
  bookings: {}, // bookings of currentLessonId on selectedDate
  dayStatus: null, // full-day cancel object or null
  monthLogs: [], // logs of currentLessonId in selectedMonth

  // Internal runtime guards
  lastAlertEndTs: 0,
  lastMinKey: "",
  busy: false,
};

export const isSuperAdmin = () => state.currentUser?.role === "superadmin";
export const isCoach = () => state.currentUser?.role === "instructor";

export const getCurrentCoach = () =>
  state.coaches.find((c) => c.id === state.currentCoachId) || null;

export const getCurrentLesson = () =>
  state.lessons.find((l) => l.id === state.currentLessonId) || null;

export const getCurrentTimer = () => {
  const l = getCurrentLesson();
  return { ...DEFAULT_TIMER, ...(l?.timer || {}) };
};

export const getCoachLessons = (coachId = state.currentCoachId) =>
  state.lessons
    .filter((l) => l.coachId === coachId && l.isActive !== false)
    .sort((a, b) => (a.startHour ?? 18) - (b.startHour ?? 18) || String(a.title).localeCompare(String(b.title), "ko"));

export const getVisibleLessonsForCurrentUser = () => {
  const coachLessons = getCoachLessons(state.currentCoachId);
  if (isCoach()) return coachLessons;
  const myIds = new Set(state.currentUser?.lessonIds || []);
  return [...coachLessons].sort((a, b) => {
    const aIn = myIds.has(a.id) ? 0 : 1;
    const bIn = myIds.has(b.id) ? 0 : 1;
    return aIn - bIn || (a.startHour ?? 18) - (b.startHour ?? 18);
  });
};

export const getStudentsForCurrentLesson = () =>
  (state.students || []).filter((s) => (s.lessonIds || []).includes(state.currentLessonId));

export const isDayCancelled = () => state.dayStatus?.type === "cancelled";

export const isMyBooking = (b) => {
  if (!b || !state.currentUser || b.isSlotBlock) return false;
  if (b.studentId && b.studentId === state.currentUser.id) return true;
  return b.studentName === state.currentUser.name;
};
