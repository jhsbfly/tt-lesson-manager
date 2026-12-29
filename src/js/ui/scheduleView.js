import {
  getCurrentLesson,
  getCurrentTimer,
  getStudentsForCurrentLesson,
  getVisibleLessonsForCurrentUser,
  isCoach,
  isDayCancelled,
  isMyBooking,
  isSuperAdmin,
  state,
} from "../state.js";
import {
  esc,
  fmtClock,
  fmtCoachLabel,
  fmtCountdown,
  fmtHMS,
  getCurrentCycleRange,
  getDayKo,
  getEffectiveCycleStartDay,
  localDateStr,
  pad,
  playChime,
  showVisualFlashAlert,
  syncScreenWakeLock,
  toast,
  toMin,
} from "../utils.js";
import { buildCoverage, computeDelayInfo, findFirstEmptySlot, getNextBooked } from "../scheduleLogic.js";
import { getPushStatus, sendOSNotification } from "../pushNotifications.js";
import {
  cancelActiveTimerAndRestore,
  clearFullDayCancel,
  extendActiveTimer,
  finishLessonTimer,
  pushBookingBackAsLate,
  resetTimerToIdle,
  startLessonTimer,
  startManualBreakTimer,
  switchTab,
  togglePauseTimer,
  updateCurrentLessonMeta,
} from "../actions.js";
import {
  openAbsentModal,
  openBookingModal,
  openCancelManageModal,
  openDelayNoticeModal,
  openDetailModal,
  openWalkinModal,
} from "./modals.js";

export function renderHeaderAndLessonBar() {
  const admin = isSuperAdmin();
  const coach = isCoach();
  const lesson = getCurrentLesson();

  const hideTopBanner = !admin && Boolean(state.topBannerHidden);
  document.getElementById("topbar").className = `topbar ${admin ? "role-admin" : coach ? "role-inst" : "role-stud"}${hideTopBanner ? " is-banner-hidden" : ""}`;
  document.getElementById("brandIcon").className = `brand-icon ${admin ? "admin" : coach ? "inst" : "stud"}`;
  document.getElementById("brandIcon").textContent = admin ? "🛡️" : coach ? "🎓" : "🏓";
  document.getElementById("headerTitle").textContent = admin
    ? "탁구레슨 · 관리자"
    : lesson?.title || "탁구레슨";

  const rb = document.getElementById("headerRoleBadge");
  rb.className = `pill ${admin ? "pill-admin" : coach ? "pill-inst" : "pill-stud"}`;
  rb.textContent = admin ? "최고 관리자" : coach ? "강사 화면" : "수강생 화면";

  const clubText = admin
    ? `전체 강사 ${state.coaches.length}명`
    : [lesson?.clubName, lesson?.coachName ? fmtCoachLabel(lesson.coachName) : ""].filter(Boolean).join(" · ");
  document.getElementById("headerClubBadge").textContent = clubText || "레슨실";

  document.getElementById("userChip").textContent = admin
    ? `${state.currentUser.name} 관리자`
    : coach
    ? fmtCoachLabel(state.currentUser.name)
    : `${state.currentUser.name} 님`;
  document.getElementById("soundToggleBtn").textContent = state.soundOn ? "🔔 알림음" : "🔕 무음";
  const pushBtn = document.getElementById("pushToggleBtn");
  const pushSt = getPushStatus();
  pushBtn.textContent = pushSt === "enabled" ? "🔔 푸시" : "🔕 푸시";
  pushBtn.className = `cap-btn ${pushSt === "enabled" ? "cap-btn-push-on" : ""}`;

  const durSel = document.getElementById("alarmDurationSelect");
  durSel.value = String(state.alarmDurationSec ?? 10);

  // Toggle Admin vs Regular workspace & Mobile Bottom Nav
  document.getElementById("adminSection").classList.toggle("hidden", !admin);
  document.getElementById("regularWorkspace").classList.toggle("hidden", admin);
  document.getElementById("lessonBar").classList.toggle("hidden", admin);
  document.getElementById("mobileBottomNav").classList.toggle("hidden", admin);
  if (admin) return;

  // Lesson Switcher Bar
  const visibleLessons = getVisibleLessonsForCurrentUser();
  const sel = document.getElementById("activeLessonSelect");
  sel.innerHTML = visibleLessons
    .map((l) => {
      const timeLabel = `${pad(l.startHour)}~${pad(l.endHour)}시`;
      const wd = l.weekdaysLabel ? ` · ${l.weekdaysLabel}` : "";
      const cNote = Number(l.cycleStartDay || 1) > 1 ? ` · 매월${l.cycleStartDay}일` : "";
      return `<option value="${esc(l.id)}" ${l.id === state.currentLessonId ? "selected" : ""}>${esc(l.title)} (${timeLabel}${esc(wd)}${esc(cNote)})</option>`;
    })
    .join("");
  document.getElementById("lessonBarLabel").textContent = coach ? `내 레슨 (${visibleLessons.length})` : "참여 레슨";
  document.getElementById("coachLessonBarActions").classList.toggle("hidden", !coach);

  const toggleBannerBtn = document.getElementById("toggleTopBannerBtn");
  if (toggleBannerBtn) {
    const collapsed = Boolean(state.topBannerHidden);
    toggleBannerBtn.textContent = collapsed ? "▼ 펼치기" : "▲ 감추기";
    toggleBannerBtn.classList.toggle("is-collapsed", collapsed);
    toggleBannerBtn.setAttribute("aria-expanded", String(!collapsed));
  }

  // Live counts for prominent badges
  const curLessonStudCount = getStudentsForCurrentLesson().length;
  const bookedWaitingCount = Object.values(state.bookings || {}).filter((b) => b && b.status === "booked").length;
  document.getElementById("quickStudentsCount").textContent = `${curLessonStudCount}`;
  document.getElementById("tabScheduleBadge").textContent = `대기 ${bookedWaitingCount}`;
  document.getElementById("tabStudentsBadge").textContent = `${curLessonStudCount}명`;

  // Navigation Tabs
  const mainTabs = document.getElementById("mainTabs");
  mainTabs.classList.toggle("cols-3", coach);
  const tSch = document.getElementById("tabScheduleBtn");
  const tStd = document.getElementById("tabStudentsBtn");
  const tCal = document.getElementById("tabCalendarBtn");

  tStd.classList.toggle("hidden", !coach);
  tSch.className = `mtab ${state.activeTab === "schedule" ? (coach ? "active-inst" : "active-stud") : ""}`;
  tStd.className = `mtab mtab-students ${coach ? "" : "hidden"} ${state.activeTab === "students" ? "active-emerald" : ""}`;
  tCal.className = `mtab ${state.activeTab === "calendar" ? (coach ? "active-inst" : "active-stud") : ""}`;

  // Mobile Bottom Nav active state
  const mbSch = document.getElementById("mbTabSchedule");
  const mbStd = document.getElementById("mbTabStudents");
  const mbCal = document.getElementById("mbTabCalendar");
  document.getElementById("mbStudentsCount").textContent = `${curLessonStudCount}`;
  mbSch.className = `mb-item ${state.activeTab === "schedule" ? (coach ? "active inst" : "active") : ""}`;
  mbStd.className = `mb-item ${coach ? "" : "hidden"} ${state.activeTab === "students" ? "active emerald" : ""}`;
  mbCal.className = `mb-item ${state.activeTab === "calendar" ? (coach ? "active inst" : "active") : ""}`;

  document.getElementById("heroSection").classList.toggle("hidden", state.activeTab === "students");
  document.getElementById("scheduleSection").classList.toggle("hidden", state.activeTab !== "schedule");
  document.getElementById("studentsSection").classList.toggle("hidden", !coach || state.activeTab !== "students");
  document.getElementById("calendarSection").classList.toggle("hidden", state.activeTab !== "calendar");

  document.getElementById("fillRegularDayBtn").classList.toggle("hidden", !coach);
  document.getElementById("fillRegularWeekBtn").classList.toggle("hidden", !coach);
  document.getElementById("copyLastWeekBtn").classList.toggle("hidden", !coach);
  document.getElementById("dayCancelBtn").classList.toggle("hidden", !coach);
  document.getElementById("instQuickHours").classList.toggle("hidden", !coach);
  document.getElementById("instCalFilters").classList.toggle("hidden", !coach);
  document.getElementById("addManualLogBtn").classList.toggle("hidden", !coach);
}

export function renderBanners() {
  const cxlEl = document.getElementById("dayCancelBanner");
  const delEl = document.getElementById("delayBroadcastBanner");
  if (isSuperAdmin()) {
    cxlEl.classList.add("hidden");
    delEl.classList.add("hidden");
    return;
  }

  if (!isDayCancelled()) {
    cxlEl.classList.add("hidden");
  } else {
    const ds = state.dayStatus;
    cxlEl.innerHTML = `
      <span>🚫 ${esc(state.selectedDate)} (${getDayKo(state.selectedDate)}) 강사 결강(전체 휴강) — 사유: ${esc(ds.reason || "강사 사정")}${ds.instructorName ? ` (${esc(ds.instructorName)} 강사)` : ""}</span>
      ${isCoach() ? `<button class="btn btn-xs btn-violet" id="bannerUndoCancelBtn" type="button">결강 해제</button>` : ""}
    `;
    cxlEl.classList.remove("hidden");
    document.getElementById("bannerUndoCancelBtn")?.addEventListener("click", async () => {
      if (confirm(`${state.selectedDate} 전체 결강을 해제하고 정상 운영으로 복구할까요?`)) {
        await clearFullDayCancel(state.selectedDate);
      }
    });
  }

  const lesson = getCurrentLesson();
  const timer = getCurrentTimer();
  const isTodayView = state.selectedDate === localDateStr();
  const maxDelayMin = isTodayView ? computeDelayInfo(state.bookings, timer, state.selectedDate).maxDelayMin : 0;
  const custom = (lesson?.delayNotice || "").trim();
  const parts = [];
  if (timer.status === "break") parts.push(`☕ 현재 ${timer.label || "휴식 중"}입니다.`);
  if (maxDelayMin > 0) parts.push(`⏱ 현재 대기 시간표가 최대 +${maxDelayMin}분 지연되고 있습니다.`);
  if (custom) parts.push(`📢 강사 공지: ${custom}`);

  if (parts.length === 0) {
    delEl.classList.add("hidden");
  } else {
    delEl.innerHTML = `
      <span>${esc(parts.join("  |  "))}</span>
      ${isCoach() && custom ? `<button class="btn btn-xs" id="clearDelayNoticeBtn" type="button">공지 지우기</button>` : ""}
    `;
    delEl.classList.remove("hidden");
    document.getElementById("clearDelayNoticeBtn")?.addEventListener("click", async () => {
      await updateCurrentLessonMeta({ delayNotice: "", delayNoticeAt: 0 });
      toast("지연 공지를 지웠습니다", "info");
    });
  }
}

export function renderLiveActions() {
  const box = document.getElementById("liveInstActions");
  document.getElementById("liveCard").classList.toggle("role-inst", isCoach());
  if (!isCoach()) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const t = getCurrentTimer();
  if (t.status === "idle") {
    box.innerHTML = `
      <button class="lbtn lbtn-teal" data-lact="walkin1" type="button">▶ 레슨 시작 (15분)</button>
      <button class="lbtn lbtn-teal" data-lact="walkin2" type="button">▶ 레슨 시작 (30분)</button>
      <button class="lbtn lbtn-sky" data-lact="brk5" type="button">☕ +5분 휴식</button>
      <button class="lbtn lbtn-sky" data-lact="brk10" type="button">☕ +10분 휴식</button>
      <button class="lbtn" data-lact="notice" type="button">📢 지연 공지</button>
    `;
  } else if (t.status === "lesson") {
    box.innerHTML = `
      <button class="lbtn" data-lact="pause" type="button">${t.isPaused ? "▶ 재개" : "⏸ 일시정지"}</button>
      <button class="lbtn lbtn-amber" data-lact="ext5" type="button">+5분 연장(지연)</button>
      <button class="lbtn" data-lact="notice" type="button">📢 지연 공지</button>
      <button class="lbtn lbtn-teal" data-lact="finish" type="button">✓ 완료 · 기록</button>
      <button class="lbtn lbtn-rose" data-lact="cancel" type="button">취소·복구</button>
    `;
  } else if (t.status === "break") {
    box.innerHTML = `
      <button class="lbtn" data-lact="pause" type="button">${t.isPaused ? "▶ 재개" : "⏸ 일시정지"}</button>
      <button class="lbtn lbtn-amber" data-lact="ext5" type="button">+5분 휴식 연장</button>
      <button class="lbtn lbtn-teal" data-lact="skipBreak" type="button">휴식 종료(대기)</button>
    `;
  }
}

export function updateLiveClockAndTimer() {
  if (!state.currentUser || isSuperAdmin()) return;
  document.getElementById("liveClock").textContent = `현재 ${fmtHMS(new Date())}`;

  const card = document.getElementById("liveCard");
  const badge = document.getElementById("liveBadge");
  const disp = document.getElementById("liveTimer");
  const target = document.getElementById("liveTarget");
  const meta = document.getElementById("liveMeta");
  const bar = document.getElementById("liveProgress");
  const t = getCurrentTimer();

  const shouldWake = (t.status === "lesson" || t.status === "break") && !t.isPaused;
  syncScreenWakeLock(shouldWake);

  card.classList.remove("state-break", "state-over");

  if (t.status === "idle") {
    const todayCxl = isDayCancelled() && state.selectedDate === localDateStr();
    badge.className = "live-badge";
    badge.textContent = todayCxl ? "오늘 결강" : "대기 중";
    disp.textContent = "00:00";
    bar.style.width = "0%";
    target.textContent = todayCxl ? "강사 결강(휴강) 안내" : "현재 진행 중인 레슨이 없습니다";
    meta.textContent = todayCxl
      ? `사유: ${state.dayStatus?.reason || "휴강"}`
      : isCoach()
      ? "오른쪽 '다음 수강생' 또는 아래 시간표에서 레슨을 시작하세요."
      : "레슨이 시작되면 남은 시간과 진행 현황이 실시간 표시됩니다.";
    return;
  }

  const remSec = t.isPaused
    ? Number(t.pausedRemainingSec || 0)
    : Math.ceil((Number(t.endTs || 0) - Date.now()) / 1000);
  const totalSec = Math.max(1, Number(t.durationSec || 1));
  const pct = Math.max(0, Math.min(100, ((totalSec - Math.max(0, remSec)) / totalSec) * 100));

  if (t.status === "break") {
    card.classList.add("state-break");
    if (remSec <= 0 && !t.isPaused) {
      if (state.lastAlertEndTs !== Number(t.endTs)) {
        state.lastAlertEndTs = Number(t.endTs);
        const durSec = Number(state.alarmDurationSec ?? 10);
        playChime("break", state.soundOn, durSec);
        sendOSNotification({
          title: "☕ 휴식 시간 종료",
          body: "다음 수강생 레슨을 시작해 주세요.",
          tag: "tt-break-end",
        });
        showVisualFlashAlert({
          kind: "break",
          title: "휴식 시간이 종료되었습니다!",
          subtitle: durSec > 0
            ? `알림음이 ${durSec}초간 계속 울립니다. 확인을 누르면 즉시 멈춥니다.`
            : "다음 수강생 레슨을 시작해 주세요.",
        });
        if (isCoach()) {
          resetTimerToIdle();
          return;
        }
      }
      disp.textContent = "00:00";
      bar.style.width = "100%";
      badge.className = "live-badge break";
      badge.textContent = "휴식 종료";
      target.textContent = "곧 다음 레슨이 시작됩니다";
      meta.textContent = "강사님 준비 중";
      return;
    }
    disp.textContent = fmtCountdown(remSec);
    bar.style.width = `${pct}%`;
    badge.className = t.isPaused ? "live-badge paused" : "live-badge break";
    badge.textContent = t.isPaused ? "휴식 일시정지" : "휴식 중";
    target.textContent = t.label || "잠시 휴식 중";
    const endDt = new Date(Number(t.endTs || Date.now()));
    meta.textContent = t.isPaused ? "일시정지 중" : `${pad(endDt.getHours())}:${pad(endDt.getMinutes())} 재개 예정`;
    return;
  }

  disp.textContent = fmtCountdown(remSec);
  bar.style.width = `${pct}%`;
  if (remSec <= 0 && !t.isPaused && state.lastAlertEndTs !== Number(t.endTs)) {
    state.lastAlertEndTs = Number(t.endTs);
    const durSec = Number(state.alarmDurationSec ?? 10);
    playChime("lesson", state.soundOn, durSec);
    sendOSNotification({
      title: "🔔 레슨 시간 종료!",
      body: `${t.studentName || "수강생"}님 (${t.times || 1}타임) 레슨이 종료되었습니다.`,
      tag: "tt-lesson-end",
    });
    showVisualFlashAlert({
      kind: "lesson",
      title: "레슨 시간이 종료되었습니다!",
      subtitle: `${t.studentName || "수강생"}님 (${t.times || 1}타임)${durSec > 0 ? ` · 알림음이 ${durSec}초간 계속 울립니다.` : ""} 확인을 누르면 즉시 멈춥니다.`,
    });
  }

  if (remSec <= 0 && !t.isPaused) {
    card.classList.add("state-over");
    badge.className = "live-badge over";
    badge.textContent = "레슨 시간 종료";
  } else if (t.isPaused) {
    badge.className = "live-badge paused";
    badge.textContent = "일시정지";
  } else {
    badge.className = "live-badge lesson";
    badge.innerHTML = `<span class="dot dot-pulse"></span>레슨 진행 중 · ${Number(t.times) === 2 ? 2 : 1}타임`;
  }

  target.textContent = `${t.studentName}님 레슨 중`;
  const endDt = new Date(Number(t.endTs || Date.now()));
  const delayTxt = Number(t.delayAddedSec || 0) > 0 ? ` · 연장 +${Math.round(t.delayAddedSec / 60)}분` : "";
  const coachTxt = t.instructorName ? `담당 ${t.instructorName} · ` : "";
  meta.textContent = `${coachTxt}시작 ${t.actualStartStr || "-"} · 종료예정 ${pad(endDt.getHours())}:${pad(endDt.getMinutes())}${delayTxt}`;
}

export function renderSideHero() {
  if (!state.currentUser || isSuperAdmin()) return;
  const box = document.getElementById("sideHeroCard");
  const todayStr = localDateStr();
  const isViewingToday = state.selectedDate === todayStr;
  const lesson = getCurrentLesson();
  const { map: infoMap } = computeDelayInfo(state.bookings, getCurrentTimer(), state.selectedDate);

  if (isCoach()) {
    if (isDayCancelled()) {
      box.className = "side-card accent-cancel";
      box.innerHTML = `
        <div>
          <div class="side-label"><span>${state.selectedDate} 운영 상태</span><span class="badge badge-violet">전체 결강</span></div>
          <div class="side-big" style="color:var(--violet-text);">휴강 · 전체 결강 지정됨</div>
          <div class="side-meta"><span>사유: ${esc(state.dayStatus.reason || "강사 사정")}</span><span>이 날짜에는 신규 예약이 차단됩니다.</span></div>
        </div>
        <div class="side-foot">
          <button class="btn btn-sm btn-violet" id="sideUndoDayCancelBtn" type="button">결강 해제(정상 복구)</button>
        </div>
      `;
      document.getElementById("sideUndoDayCancelBtn").onclick = async () => {
        if (confirm(`${state.selectedDate} 결강을 해제할까요?`)) await clearFullDayCancel(state.selectedDate);
      };
      return;
    }

    box.className = "side-card accent-inst";
    const nextB = getNextBooked(state.bookings);
    if (!nextB) {
      box.innerHTML = `
        <div>
          <div class="side-label"><span>다음 대기 수강생 (${state.selectedDate})</span><span class="badge badge-slate">대기 없음</span></div>
          <div class="side-big" style="color:var(--text-light);">대기 중인 예약이 없습니다</div>
          <div class="side-meta"><span>시간표에서 대리 등록하거나 결강/결석 상태를 관리하세요.</span></div>
        </div>
        <div class="side-foot">
          <button class="btn btn-sm btn-indigo" id="sideQuickBookBtn" type="button">+ 대리 예약</button>
          <button class="btn btn-sm btn-violet-soft" id="sideCancelSetupBtn" type="button">🚫 결강 설정</button>
        </div>
      `;
      document.getElementById("sideQuickBookBtn").onclick = () => {
        const firstEmpty = findFirstEmptySlot(state.bookings, lesson);
        if (firstEmpty) openBookingModal(firstEmpty);
        else toast("남은 빈 칸이 없습니다.", "error");
      };
      document.getElementById("sideCancelSetupBtn").onclick = openCancelManageModal;
      return;
    }

    const info = infoMap[nextB.startTime];
    const delayBadge =
      info?.delayMin > 0
        ? `<span class="badge badge-amber">+${info.delayMin}분 지연 → ${fmtClock(info.expStart)}</span>`
        : `<span class="badge badge-emerald">정시 (${nextB.startTime})</span>`;
    box.innerHTML = `
      <div>
        <div class="side-label"><span>다음 수강생 (${isViewingToday ? "오늘" : state.selectedDate})</span>${delayBadge}</div>
        <div class="side-big">${esc(nextB.studentName)} <span class="badge badge-indigo" style="vertical-align:middle;">${nextB.times}타임 (${nextB.times * 15}분)</span></div>
        <div class="side-meta tabular">
          <span>예약 시간: <strong>${nextB.startTime} ~ ${fmtClock(toMin(nextB.startTime) + nextB.times * 15)}</strong></span>
          ${nextB.isLate ? `<span style="color:var(--rose); font-weight:800;">⚠️ 지각 표시됨</span>` : ""}
          ${nextB.memo ? `<span>메모: ${esc(nextB.memo)}</span>` : ""}
        </div>
      </div>
      <div class="side-foot">
        <button class="btn btn-indigo" id="sideStartNextBtn" type="button" style="flex:1;">▶ 바로 시작</button>
        <button class="btn btn-amber btn-sm" id="sidePushLateBtn" type="button">지각·뒤로</button>
        <button class="btn btn-rose btn-sm" id="sideAbsBtn" type="button">결석</button>
      </div>
    `;
    document.getElementById("sideStartNextBtn").onclick = () =>
      startLessonTimer({
        studentId: nextB.studentId,
        studentName: nextB.studentName,
        times: nextB.times,
        booking: nextB,
        dateStr: state.selectedDate,
      });
    document.getElementById("sidePushLateBtn").onclick = () => pushBookingBackAsLate(nextB.startTime);
    document.getElementById("sideAbsBtn").onclick = () => openAbsentModal(nextB.startTime);
    return;
  }

  // Student Side Card
  const myCycleDay = getEffectiveCycleStartDay(state.currentUser, lesson);
  const myCycle = getCurrentCycleRange(myCycleDay);
  const myCycleInfoLine = `<span class="tabular" style="font-size:12px; color:var(--teal-text); font-weight:700;">🗓️ 내 회차: ${myCycle.shortRange} (매월 ${myCycleDay}일 기준 · 마감 D-${myCycle.daysLeft})</span>`;
  const myAll = Object.values(state.bookings || {})
    .filter((b) => isMyBooking(b))
    .sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
  const activeOrBooked = myAll.filter((b) => ["booked", "active"].includes(b.status));
  const myCancelled = myAll.find((b) => b.status === "cancelled");
  const myAbsent = myAll.find((b) => b.status === "absent");

  if (isDayCancelled()) {
    box.className = "side-card accent-cancel";
    box.innerHTML = `
      <div>
        <div class="side-label"><span>${isViewingToday ? "오늘" : state.selectedDate} 레슨 안내</span><span class="badge badge-violet">강사 결강</span></div>
        <div class="side-big" style="color:var(--violet-text);">🚫 휴강(결강)일입니다</div>
        <div class="side-meta"><span>사유: ${esc(state.dayStatus.reason || "강사 사정")}</span>${myCancelled ? `<span>내 예약(${myCancelled.startTime})도 결강 처리되었습니다.</span>` : ""}</div>
      </div>
      <div class="side-foot">
        <button class="btn btn-primary btn-sm" id="sideGoCalBtn" type="button">🗓️ 내 월간 달력 확인</button>
      </div>
    `;
    document.getElementById("sideGoCalBtn").onclick = () => switchTab("calendar");
    return;
  }

  box.className = "side-card accent-stud";
  if (activeOrBooked.length === 0) {
    const doneCnt = myAll.filter((b) => b.status === "done").length;
    let msg = "예약된 레슨이 없습니다";
    let sub = "아래 시간표에서 원하는 15분 칸을 눌러 바로 신청하세요.";
    if (doneCnt > 0) { msg = `오늘 레슨 ${doneCnt}건 완료! 👏`; sub = "내 월간 달력에서 출석 기록을 확인할 수 있습니다."; }
    else if (myCancelled) { msg = `강사 결강으로 취소됨 (${myCancelled.startTime})`; sub = `사유: ${myCancelled.cancelReason || "강사 사정"}`; }
    else if (myAbsent) { msg = `결석 처리됨 (${myAbsent.startTime})`; sub = `사유: ${myAbsent.absentReason || "결석"}`; }
    box.innerHTML = `
      <div>
        <div class="side-label"><span>내 예약 현황 (${isViewingToday ? "오늘" : state.selectedDate})</span><span class="badge badge-teal">${esc(state.currentUser.name)}님</span></div>
        <div class="side-big" style="font-size:18px;">${esc(msg)}</div>
        <div class="side-meta"><span>${esc(sub)}</span>${myCycleInfoLine}</div>
      </div>
      <div class="side-foot">
        <button class="btn btn-primary btn-sm" id="sideGoCalBtn" type="button">🗓️ 내 월간 달력 보기</button>
      </div>
    `;
    document.getElementById("sideGoCalBtn").onclick = () => switchTab("calendar");
    return;
  }

  const mine = activeOrBooked[0];
  const info = infoMap[mine.startTime];
  let waitText = "";
  if (mine.status === "active") {
    waitText = `<span class="badge badge-indigo">지금 내 레슨 진행 중!</span>`;
  } else if (isViewingToday && info) {
    const now = new Date();
    const diffMin = Math.round(info.expStart - (now.getHours() * 60 + now.getMinutes()));
    if (info.delayMin > 0) waitText = `<span class="badge badge-amber">+${info.delayMin}분 지연 · ${fmtClock(info.expStart)} 예상</span>`;
    else if (diffMin > 0) waitText = `<span class="badge badge-emerald">약 ${diffMin}분 뒤 시작 예정</span>`;
    else waitText = `<span class="badge badge-emerald">곧 시작 예정</span>`;
  }
  box.innerHTML = `
    <div>
      <div class="side-label"><span>내 예약 (${isViewingToday ? "오늘" : state.selectedDate})</span>${waitText}</div>
      <div class="side-big tabular">${mine.startTime} ~ ${fmtClock(toMin(mine.startTime) + mine.times * 15)} <span class="badge badge-teal">${mine.times}타임</span></div>
      <div class="side-meta">
        ${info?.delayMin > 0 ? `<span style="color:var(--amber-text); font-weight:800;">예상 시간: ${fmtClock(info.expStart)} ~ ${fmtClock(info.expEnd)}</span>` : `<span>정시 진행 예정입니다.</span>`}
        ${mine.isLate ? `<span style="color:var(--rose); font-weight:800;">지각으로 순서가 조정되었습니다.</span>` : ""}
        ${mine.memo ? `<span>메모: ${esc(mine.memo)}</span>` : ""}
        ${myCycleInfoLine}
      </div>
    </div>
    <div class="side-foot">
      ${mine.status === "booked" ? `<button class="btn btn-sm btn-rose" id="sideAbsentMineBtn" type="button">결석 신청</button>` : ""}
      <button class="btn btn-sm" id="sideDetailMineBtn" type="button">상세 · 취소</button>
    </div>
  `;
  document.getElementById("sideDetailMineBtn").onclick = () => openDetailModal(mine.startTime);
  document.getElementById("sideAbsentMineBtn")?.addEventListener("click", () => openAbsentModal(mine.startTime));
}

export function renderScheduleGrid() {
  if (!state.currentUser || isSuperAdmin()) return;
  const lesson = getCurrentLesson();
  document.getElementById("datePicker").value = state.selectedDate;
  const sh = Math.max(6, Math.min(22, Number(lesson?.startHour ?? 18)));
  const eh = Math.max(sh + 1, Math.min(24, Number(lesson?.endHour ?? 22)));
  const all = Object.values(state.bookings || {});
  const bookedCnt = all.filter((b) => b && b.status === "booked").length;
  const doneCnt = all.filter((b) => b && b.status === "done").length;
  const absCnt = all.filter((b) => b && b.status === "absent").length;
  const cxlCnt = all.filter((b) => b && b.status === "cancelled").length;
  const dayCxl = isDayCancelled();

  const summaryParts = [`${getDayKo(state.selectedDate)}요일`, `대기 ${bookedCnt}`, `완료 ${doneCnt}`];
  if (absCnt > 0) summaryParts.push(`결석 ${absCnt}`);
  if (dayCxl) summaryParts.push("전체 결강");
  else if (cxlCnt > 0) summaryParts.push(`결강 ${cxlCnt}`);

  const badge = document.getElementById("daySummaryBadge");
  badge.className = `badge ${dayCxl ? "badge-violet" : "badge-teal"}`;
  badge.textContent = summaryParts.join(" · ");

  document.getElementById("dayCancelBtn").textContent = dayCxl ? "🚫 결강 해제" : "🚫 결강 설정";
  document.getElementById("hoursRangeText").textContent = `현재 ${pad(sh)}:00 ~ ${pad(eh)}:00`;
  document.querySelectorAll("[data-qh]").forEach((el) => el.classList.toggle("active", Number(el.dataset.qh) === sh));

  const cov = buildCoverage(state.bookings);
  const { map: infoMap } = computeDelayInfo(state.bookings, getCurrentTimer(), state.selectedDate);
  const coach = isCoach();
  const rows = [];

  const nowDate = new Date();
  const isTodaySelected = state.selectedDate === localDateStr(nowDate);
  const currentHour = nowDate.getHours();

  for (let h = sh; h < eh; h++) {
    const isCurHour = isTodaySelected && h === currentHour;
    const cards = [];
    for (const mm of [0, 15, 30, 45]) {
      const k = `${pad(h)}:${pad(mm)}`;
      const entry = cov[k];
      if (!entry) {
        cards.push(`
          <div class="slot-box slot-empty ${dayCxl ? "is-day-cancelled" : ""}" data-sact="${dayCxl ? "cancelled_empty" : "book"}" data-slot="${k}">
            <div class="slot-time tabular"><span>${k}</span><span style="font-size:10.5px; color:#94a3b8;">15분</span></div>
            <div class="slot-cta">${dayCxl ? "🚫 결강일(예약불가)" : coach ? "+ 등록 / 결강막기" : "+ 예약 신청"}</div>
          </div>
        `);
      } else {
        const b = entry.booking;
        const info = infoMap[b.startTime];
        const mine = !coach && isMyBooking(b);
        const cls = ["slot-box", "slot-booked"];
        if (mine && b.status === "booked") cls.push("is-mine");
        if (entry.part === 2) cls.push("is-cont");
        if (b.status === "active") cls.push("is-active");
        else if (b.status === "done") cls.push("is-done");
        else if (b.status === "absent") cls.push("is-absent");
        else if (b.status === "cancelled") cls.push("is-cancelled");
        else if (b.isLate) cls.push("is-late");
        else if (info?.delayMin > 0) cls.push("is-delayed");

        const badges = [];
        if (mine) badges.push(`<span class="badge badge-teal">내 예약</span>`);
        if (b.isRegular) badges.push(`<span class="badge badge-regular">정기</span>`);
        if (entry.total === 2) badges.push(`<span class="badge badge-indigo">30분(${entry.part}/2)</span>`);
        else badges.push(`<span class="badge badge-slate">15분</span>`);
        if (b.status === "active") badges.push(`<span class="badge badge-indigo">진행 중</span>`);
        if (b.status === "done") badges.push(`<span class="badge badge-slate">완료</span>`);
        if (b.status === "absent") badges.push(`<span class="badge badge-rose">결석</span>`);
        if (b.status === "cancelled") badges.push(`<span class="badge badge-violet">강사 결강</span>`);
        if (b.status === "booked" && b.isLate) badges.push(`<span class="badge badge-rose">지각</span>`);
        if (b.status === "booked" && info) {
          if (info.delayMin > 0) badges.push(`<span class="badge badge-amber">+${info.delayMin}분 지연</span>`);
          else if (info.absorbed) badges.push(`<span class="badge badge-emerald">지연 해소</span>`);
        }

        let sub = "";
        if (b.status === "absent") sub = b.absentReason ? `결석: ${b.absentReason}` : "수강생 결석";
        else if (b.status === "cancelled") sub = b.cancelReason ? `사유: ${b.cancelReason}` : "강사 결강";
        else if (entry.part === 2) sub = `${b.startTime} 연속 30분`;
        else if (b.status === "active") sub = `실제 시작 ${b.actualStartStr || "-"}`;
        else if (b.status === "done") sub = `${(b.actualStartStr || b.startTime).slice(0, 5)}~${(b.actualEndStr || "").slice(0, 5)}`;
        else if (info?.delayMin > 0) sub = `예상 ${fmtClock(info.expStart)}~${fmtClock(info.expEnd)}`;
        else sub = `${b.startTime}~${fmtClock(toMin(b.startTime) + b.times * 15)}`;

        const quickBtns =
          coach && entry.part === 1 && b.status === "booked"
            ? `
              <div class="slot-quick-row">
                <button class="qbtn qbtn-go" data-qstart="${esc(b.startTime)}" type="button">▶ 시작</button>
                <button class="qbtn qbtn-late" data-qlate="${esc(b.startTime)}" type="button">지각</button>
                <button class="qbtn qbtn-abs" data-qabs="${esc(b.startTime)}" type="button">결석</button>
              </div>
            `
            : "";

        cards.push(`
          <div class="${cls.join(" ")}" data-sact="detail" data-slot="${esc(b.startTime)}">
            <div>
              <div class="slot-time tabular"><span>${k}</span></div>
              <div class="slot-name">${esc(b.studentName)}</div>
              <div class="slot-sub tabular">${esc(sub)}</div>
            </div>
            <div>
              <div class="slot-badges">${badges.join("")}</div>
              ${quickBtns}
            </div>
          </div>
        `);
      }
    }
    rows.push(`
      <div class="hour-row ${isCurHour ? "is-current-hour" : ""}">
        <div class="hour-label tabular"><strong>${pad(h)}시</strong><span>${isCurHour ? "현재" : "4타임"}</span></div>
        <div class="slots-grid">${cards.join("")}</div>
      </div>
    `);
  }
  document.getElementById("hoursList").innerHTML = rows.join("");
  renderBanners();
}

export function bindScheduleEvents() {
  document.getElementById("liveInstActions").onclick = async (e) => {
    const btn = e.target.closest("[data-lact]");
    if (!btn) return;
    const a = btn.dataset.lact;
    if (a === "walkin1") openWalkinModal(1);
    else if (a === "walkin2") openWalkinModal(2);
    else if (a === "brk5") await startManualBreakTimer(5, "잠시 휴식 (5분)");
    else if (a === "brk10") await startManualBreakTimer(10, "잠시 휴식 (10분)");
    else if (a === "notice") openDelayNoticeModal();
    else if (a === "pause") await togglePauseTimer();
    else if (a === "ext5") await extendActiveTimer(5);
    else if (a === "finish") await finishLessonTimer();
    else if (a === "cancel") await cancelActiveTimerAndRestore();
    else if (a === "skipBreak") {
      await resetTimerToIdle();
      toast("대기 상태로 전환됨", "info");
    }
  };

  document.getElementById("instQuickHours").onclick = async (e) => {
    const btn = e.target.closest("[data-qh]");
    if (!btn || !isCoach()) return;
    const sh = Number(btn.dataset.qh);
    const eh = Math.min(24, sh + 4);
    await updateCurrentLessonMeta({ startHour: sh, endHour: eh });
    toast(`운영 시간: ${pad(sh)}:00 ~ ${pad(eh)}:00`, "success");
  };

  document.getElementById("hoursList").onclick = (e) => {
    const qStart = e.target.closest("[data-qstart]");
    if (qStart) {
      e.stopPropagation();
      const b = state.bookings[qStart.dataset.qstart];
      if (b) {
        startLessonTimer({
          studentId: b.studentId,
          studentName: b.studentName,
          times: b.times,
          booking: b,
          dateStr: state.selectedDate,
        });
      }
      return;
    }
    const qLate = e.target.closest("[data-qlate]");
    if (qLate) {
      e.stopPropagation();
      pushBookingBackAsLate(qLate.dataset.qlate);
      return;
    }
    const qAbs = e.target.closest("[data-qabs]");
    if (qAbs) {
      e.stopPropagation();
      openAbsentModal(qAbs.dataset.qabs);
      return;
    }

    const card = e.target.closest("[data-sact]");
    if (!card) return;
    const sact = card.dataset.sact;
    if (sact === "cancelled_empty") {
      toast("강사 결강(휴강)일이라 예약할 수 없습니다.", "violet");
      return;
    }
    if (sact === "book") openBookingModal(card.dataset.slot);
    else if (sact === "detail") openDetailModal(card.dataset.slot);
  };
}
