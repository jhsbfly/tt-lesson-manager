import { getMessaging, getToken, isSupported as isMessagingSupported, onMessage } from "firebase/messaging";
import { firebaseVapidKey } from "../../firebaseconfig.js";
import { getCurrentLesson, isCoach, isMyBooking, isSuperAdmin, state } from "./state.js";
import { getSwRegistration } from "./pwa.js";
import { fmtClock, localDateStr, sha256, toast, toMin } from "./utils.js";
import { computeDelayInfo } from "./scheduleLogic.js";
import { getFirebaseApp, getAuthUid, savePushTokenDoc } from "./storage.js";

const K_PUSH_ENABLED = "ttm_v4_push_enabled";

let fcmInitialized = false;
let fcmToken = "";
let lastSeenDelayNoticeAt = 0;
let lastSeenDayCancelAt = 0;
const sentReminderKeys = new Set();

export function isNotificationSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

export function getPushStatus() {
  if (!isNotificationSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "granted" && localStorage.getItem(K_PUSH_ENABLED) !== "0") {
    return "enabled";
  }
  return "idle";
}

export function getCurrentFcmToken() {
  return fcmToken;
}

export async function sendOSNotification({ title, body, tag = "tt-lesson-alert", url = "/" }) {
  if (getPushStatus() !== "enabled") return false;
  const opts = {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    vibrate: [240, 120, 240],
    tag,
    renotify: true,
    data: { url },
  };
  try {
    const reg = getSwRegistration() || (await navigator.serviceWorker?.getRegistration?.());
    if (reg && typeof reg.showNotification === "function") {
      await reg.showNotification(title, opts);
      return true;
    }
    new Notification(title, opts);
    return true;
  } catch (_) {
    return false;
  }
}

export async function enableWebPush() {
  if (!isNotificationSupported()) {
    toast("이 브라우저는 웹 푸시 알림을 지원하지 않습니다. (아이폰은 홈 화면에 추가 후 실행하세요)", "error");
    return false;
  }

  let perm = Notification.permission;
  if (perm !== "granted") {
    perm = await Notification.requestPermission();
  }
  if (perm !== "granted") {
    toast("알림 권한이 거부되었습니다. 브라우저 사이트 설정에서 알림을 허용해 주세요.", "error");
    return false;
  }

  localStorage.setItem(K_PUSH_ENABLED, "1");
  await syncFcmTokenIfAvailable();
  await sendOSNotification({
    title: "🏓 탁구 레슨 알림 활성화",
    body: "레슨 종료, 지연 공지, 결강 및 10분 전 알림을 받을 수 있습니다.",
    tag: "tt-lesson-welcome",
  });
  toast("🔔 웹 푸시 알림이 켜졌습니다!", "success");
  return true;
}

export function disableWebPush() {
  localStorage.setItem(K_PUSH_ENABLED, "0");
  toast("웹 푸시 알림을 껐습니다.", "info");
}

export async function syncFcmTokenIfAvailable() {
  if (getPushStatus() !== "enabled") return "";
  if (state.mode !== "cloud" || !firebaseVapidKey || !getFirebaseApp()) return "";
  try {
    const supported = await isMessagingSupported();
    if (!supported) return "";
    const messaging = getMessaging(getFirebaseApp());
    const reg = getSwRegistration() || (await navigator.serviceWorker?.ready);
    const token = await getToken(messaging, {
      vapidKey: firebaseVapidKey,
      serviceWorkerRegistration: reg || undefined,
    });
    if (token) {
      fcmToken = token;
      const tokenId = (await sha256(token)).slice(0, 32);
      await savePushTokenDoc(tokenId, {
        token,
        authUid: getAuthUid() || "",
        userId: state.currentUser?.id || "",
        userName: state.currentUser?.name || "",
        role: state.currentUser?.role || "",
        coachId: state.currentCoachId || "",
        lessonId: state.currentLessonId || "",
        updatedAt: Date.now(),
      });
    }
    if (!fcmInitialized) {
      fcmInitialized = true;
      onMessage(messaging, (payload) => {
        const n = payload?.notification || payload?.data || {};
        if (n.title || n.body) {
          sendOSNotification({
            title: n.title || "탁구 레슨 라이브",
            body: n.body || "",
            tag: n.tag || "tt-fcm-fg",
          });
        }
      });
    }
    return fcmToken;
  } catch (_) {
    return "";
  }
}

/**
 * Monitors real-time lesson updates and triggers OS notifications for:
 * 1) Coach delay notice broadcast (for students)
 * 2) Coach full-day cancellation (for students)
 * 3) Student's upcoming lesson 10-minute reminder
 */
export function checkRealtimePushTriggers() {
  if (!state.currentUser || isSuperAdmin() || getPushStatus() !== "enabled") return;
  const lesson = getCurrentLesson();

  // 1) Delay notice update (notify students)
  const delayAt = Number(lesson?.delayNoticeAt || 0);
  if (delayAt > 0 && delayAt !== lastSeenDelayNoticeAt) {
    const isInitialLoad = lastSeenDelayNoticeAt === 0;
    lastSeenDelayNoticeAt = delayAt;
    if (!isInitialLoad && !isCoach() && lesson?.delayNotice) {
      sendOSNotification({
        title: `📢 [${lesson.title}] 지연 공지`,
        body: lesson.delayNotice,
        tag: `delay_${state.currentLessonId}`,
      });
    }
  }

  // 2) Full-day cancellation (notify students)
  const cancelAt = Number(state.dayStatus?.createdAt || 0);
  if (state.dayStatus?.type === "cancelled" && cancelAt > 0 && cancelAt !== lastSeenDayCancelAt) {
    const isInitialLoad = lastSeenDayCancelAt === 0;
    lastSeenDayCancelAt = cancelAt;
    if (!isInitialLoad && !isCoach()) {
      sendOSNotification({
        title: `🚫 [${lesson?.title || "탁구 레슨"}] ${state.selectedDate} 강사 결강 안내`,
        body: `사유: ${state.dayStatus.reason || "강사 개인 사정"}`,
        tag: `cancel_${state.currentLessonId}_${state.selectedDate}`,
      });
    }
  }

  // 3) Student's own lesson 10-minute reminder (today only)
  if (!isCoach() && state.selectedDate === localDateStr()) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const { map: infoMap } = computeDelayInfo(state.bookings, lesson?.timer || null, state.selectedDate);
    for (const b of Object.values(state.bookings || {})) {
      if (!b || b.status !== "booked" || !isMyBooking(b)) continue;
      const info = infoMap[b.startTime];
      const expStart = info ? info.expStart : toMin(b.startTime);
      const minsLeft = Math.round(expStart - nowMin);
      const remKey = `${state.currentLessonId}_${state.selectedDate}_${b.startTime}_10m`;
      if (minsLeft > 0 && minsLeft <= 10 && !sentReminderKeys.has(remKey)) {
        sentReminderKeys.add(remKey);
        sendOSNotification({
          title: `🏓 곧 레슨 시작 (${minsLeft}분 전)`,
          body: `${lesson?.title || ""} · 예상 시작 ${fmtClock(expStart)} (${b.times}타임)`,
          tag: remKey,
        });
      }
    }
  }
}
