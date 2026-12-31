import { getCurrentLesson, isCoach, isSuperAdmin, state } from "./state.js";
import {
  addDays,
  hideVisualFlashAlert,
  isAlarmRinging,
  localDateStr,
  onAlarmStateChange,
  playChime,
  stopAlarm,
  toast,
  unlockAudio,
} from "./utils.js";
import { initInAppEscape } from "./inAppEscape.js";
import { canTriggerInstallUI, initPWA, setPwaStateCallback, triggerPwaInstall } from "./pwa.js";
import { checkRealtimePushTriggers, disableWebPush, enableWebPush, getPushStatus } from "./pushNotifications.js";
import { initStorage, setRenderCallback, subscribeDay } from "./storage.js";
import {
  copyLastWeekSchedule,
  copyTodayNotice,
  fillRegularSchedulesForDate,
  logoutUser,
  selectLesson,
  setActionsRenderCallback,
  switchTab,
} from "./actions.js";
import { bindAuthEvents, renderAuthView } from "./ui/authView.js";
import { bindAdminEvents, renderAdminView } from "./ui/adminView.js";
import {
  bindScheduleEvents,
  renderBanners,
  renderHeaderAndLessonBar,
  renderLiveActions,
  renderScheduleGrid,
  renderSideHero,
  updateLiveClockAndTimer,
} from "./ui/scheduleView.js";
import { bindCalendarEvents, renderCalendarView } from "./ui/calendarView.js";
import { bindStudentsEvents, renderStudentsView } from "./ui/studentsView.js";
import {
  closeModal,
  openCancelManageModal,
  openLessonFormModal,
  openPwaInstallGuideModal,
  openRegularBulkModal,
  openSettingsModal,
} from "./ui/modals.js";

function renderPwaInstallButtons() {
  const showInstall = canTriggerInstallUI();
  document.getElementById("authInstallBtn")?.classList.toggle("hidden", !showInstall);
  document.getElementById("pwaInstallBtn")?.classList.toggle("hidden", !showInstall);
}

function renderSyncStatus() {
  const apply = (el) => {
    if (!el) return;
    if (state.syncStatus === "live") {
      el.className = "pill pill-live";
      el.innerHTML = `<span class="dot dot-pulse"></span>실시간 연결`;
    } else if (state.syncStatus === "error") {
      el.className = "pill pill-err";
      el.innerHTML = `<span class="dot"></span>연결 오류`;
    } else {
      el.className = "pill pill-local";
      el.innerHTML = `<span class="dot"></span>로컬 테스트`;
    }
  };
  apply(document.getElementById("authSyncBadge"));
  apply(document.getElementById("syncBadge"));

  const banner = document.getElementById("modeNoticeBanner");
  if (!banner) return;
  if (state.syncStatus === "error" && state.syncError) {
    banner.className = "notice-banner error";
    banner.textContent = state.syncError;
    banner.classList.remove("hidden");
  } else if (state.mode === "local") {
    banner.className = "notice-banner";
    banner.innerHTML = `<span><strong>로컬 테스트 모드</strong> — 현재 브라우저 내에서만 저장됩니다. <code>.env</code> 또는 Vercel 환경변수에 <code>EXPO_PUBLIC_FIREBASE_*</code> 값을 설정하면 실시간 클라우드 동기화로 자동 전환됩니다.</span>`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

function renderAll() {
  renderSyncStatus();
  renderPwaInstallButtons();
  const showAuthFlow = !state.currentUser || (isCoach() && state.coachHubPending);
  document.getElementById("authShell").classList.toggle("hidden", !showAuthFlow);
  document.getElementById("appShell").classList.toggle("hidden", showAuthFlow);

  if (showAuthFlow) {
    renderAuthView();
    return;
  }

  renderHeaderAndLessonBar();
  renderBanners();

  if (isSuperAdmin()) {
    renderAdminView();
    return;
  }

  renderLiveActions();
  updateLiveClockAndTimer();
  renderSideHero();
  checkRealtimePushTriggers();

  if (state.activeTab === "schedule") renderScheduleGrid();
  else if (state.activeTab === "students" && isCoach()) renderStudentsView();
  else if (state.activeTab === "calendar") renderCalendarView();
}

function bindGlobalEvents() {
  // PWA Install buttons
  document.getElementById("authInstallBtn").onclick = () => triggerPwaInstall(openPwaInstallGuideModal);
  document.getElementById("pwaInstallBtn").onclick = () => triggerPwaInstall(openPwaInstallGuideModal);

  // Web Push quick toggle
  document.getElementById("pushToggleBtn").onclick = async () => {
    if (getPushStatus() === "enabled") {
      disableWebPush();
    } else {
      await enableWebPush();
    }
    renderHeaderAndLessonBar();
  };

  // Alarm state sync for test/stop button
  const syncTestBtnState = (ringing) => {
    const btn = document.getElementById("soundTestBtn");
    if (!btn) return;
    if (ringing) {
      btn.textContent = "⏹ 끄기";
      btn.className = "cap-btn cap-btn-rose";
    } else {
      btn.textContent = "🔊 테스트";
      btn.className = "cap-btn cap-btn-amber";
    }
  };
  onAlarmStateChange(syncTestBtnState);

  document.getElementById("soundToggleBtn").onclick = () => {
    state.soundOn = !state.soundOn;
    if (state.soundOn) unlockAudio();
    else stopAlarm();
    renderHeaderAndLessonBar();
  };

  document.getElementById("alarmDurationSelect").onchange = (e) => {
    const val = Number(e.target.value);
    state.alarmDurationSec = [0, 10, 20, 30].includes(val) ? val : 10;
    try { localStorage.setItem("ttm_v4_alarm_sec", String(state.alarmDurationSec)); } catch (_) {}
    toast(
      state.alarmDurationSec > 0
        ? `종료 알림음이 ${state.alarmDurationSec}초간 계속 울리도록 설정되었습니다.`
        : "종료 알림음이 1회만 울리도록 설정되었습니다.",
      "success"
    );
  };

  document.getElementById("soundTestBtn").onclick = () => {
    if (isAlarmRinging()) {
      stopAlarm();
      toast("알림음을 정지했습니다.", "info");
      return;
    }
    unlockAudio();
    const dur = Number(state.alarmDurationSec ?? 10);
    playChime("lesson", true, dur);
    toast(
      dur > 0
        ? `🔊 ${dur}초간 알림음 테스트 중 (⏹ 끄기를 누르면 즉시 정지)`
        : "🔊 알림음 1회 테스트! 무음 모드에서는 미디어 음량(음표)을 올려 두세요.",
      "success"
    );
  };

  document.getElementById("flashDismissBtn").onclick = hideVisualFlashAlert;
  document.getElementById("flashOverlay").onclick = (e) => {
    if (e.target.id === "flashOverlay") hideVisualFlashAlert();
  };

  document.getElementById("openSettingsBtn").onclick = openSettingsModal;
  document.getElementById("logoutBtn").onclick = async () => {
    if (confirm("로그아웃할까요?")) await logoutUser();
  };

  document.getElementById("activeLessonSelect").onchange = (e) => {
    selectLesson(e.target.value);
  };
  document.getElementById("quickStudentsBtn").onclick = () => switchTab("students");
  document.getElementById("addLessonBtn").onclick = () => openLessonFormModal(null);
  document.getElementById("manageLessonBtn").onclick = () => {
    const cur = getCurrentLesson();
    if (cur) openLessonFormModal(cur);
  };
  document.getElementById("toggleTopBannerBtn").onclick = () => {
    state.topBannerHidden = !state.topBannerHidden;
    try {
      localStorage.setItem("ttm_v4_top_banner_hidden", state.topBannerHidden ? "1" : "0");
    } catch (_) {}
    renderHeaderAndLessonBar();
  };

  // Desktop & Mobile Bottom Tabs
  document.getElementById("tabScheduleBtn").onclick = () => switchTab("schedule");
  document.getElementById("tabStudentsBtn").onclick = () => switchTab("students");
  document.getElementById("tabCalendarBtn").onclick = () => switchTab("calendar");
  document.getElementById("mbTabSchedule").onclick = () => switchTab("schedule");
  document.getElementById("mbTabStudents").onclick = () => switchTab("students");
  document.getElementById("mbTabCalendar").onclick = () => switchTab("calendar");
  document.getElementById("mbTabSettings").onclick = openSettingsModal;

  // Date navigation
  document.getElementById("prevDayBtn").onclick = () => {
    state.selectedDate = addDays(state.selectedDate, -1);
    subscribeDay(state.currentLessonId, state.selectedDate);
  };
  document.getElementById("nextDayBtn").onclick = () => {
    state.selectedDate = addDays(state.selectedDate, 1);
    subscribeDay(state.currentLessonId, state.selectedDate);
  };
  document.getElementById("todayBtn").onclick = () => {
    state.selectedDate = localDateStr();
    subscribeDay(state.currentLessonId, state.selectedDate);
  };
  document.getElementById("datePicker").onchange = (e) => {
    if (e.target.value) {
      state.selectedDate = e.target.value;
      subscribeDay(state.currentLessonId, state.selectedDate);
    }
  };
  document.getElementById("fillRegularDayBtn").onclick = () => fillRegularSchedulesForDate(state.selectedDate);
  document.getElementById("fillRegularWeekBtn").onclick = openRegularBulkModal;
  document.getElementById("dayCancelBtn").onclick = openCancelManageModal;
  document.getElementById("copyLastWeekBtn").onclick = copyLastWeekSchedule;
  document.getElementById("copyTodayNoticeBtn").onclick = copyTodayNotice;

  // Modal close
  document.getElementById("modalCloseBtn").onclick = closeModal;
  document.getElementById("modalBackdrop").onclick = (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  };

  // Tab visibility refresh & Wake Lock re-acquisition
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.currentUser && !isSuperAdmin()) {
      updateLiveClockAndTimer();
      renderSideHero();
      if (state.activeTab === "schedule") renderScheduleGrid();
    }
  });
}

function startTickLoop() {
  setInterval(() => {
    if (!state.currentUser || isSuperAdmin() || (isCoach() && state.coachHubPending)) return;
    updateLiveClockAndTimer();
    const now = new Date();
    const mk = `${localDateStr(now)}_${now.getHours()}:${now.getMinutes()}`;
    if (mk !== state.lastMinKey) {
      state.lastMinKey = mk;
      renderSideHero();
      checkRealtimePushTriggers();
      if (state.activeTab === "schedule") renderScheduleGrid();
    }
  }, 1000);
}

// Bootstrap
initInAppEscape();
setPwaStateCallback(renderPwaInstallButtons);
initPWA();
setRenderCallback(renderAll);
setActionsRenderCallback(renderAll);
bindAuthEvents();
bindAdminEvents();
bindGlobalEvents();
bindScheduleEvents();
bindCalendarEvents();
bindStudentsEvents();
startTickLoop();
initStorage();
