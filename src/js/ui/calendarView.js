import { getCurrentLesson, isCoach, isSuperAdmin, state } from "../state.js";
import {
  addDays,
  buildDayOfMonthOptionsHtml,
  daysBetween,
  esc,
  getCurrentCycleRange,
  getCycleRangeForAnchor,
  getDayKo,
  getEffectiveCycleStartDay,
  getLogType,
  isBlockCancelLog,
  localDateStr,
  localMonthStr,
  pad,
  parseDate,
  shiftMonth,
} from "../utils.js";
import { subscribeMonthLogs } from "../storage.js";
import { copyMonthlyNotice, downloadMonthlyCsv, removeLog } from "../actions.js";
import { openManualLogModal } from "./modals.js";

function resolveCalendarPeriod() {
  const coach = isCoach();
  const lesson = getCurrentLesson();
  const lessonStartDay = Math.max(1, Math.min(31, Number(lesson?.cycleStartDay || 1)));

  let targetStudent = null;
  if (!coach) {
    targetStudent = state.currentUser;
  } else {
    const stFilter = document.getElementById("calStudentFilter")?.value || "all";
    if (stFilter !== "all") {
      targetStudent = state.students.find((s) => s.name === stFilter) || null;
    }
  }

  let effectiveStartDay = 1;
  let sourceLabel = "매월 1일";

  if (state.calPeriodMode === "cycle") {
    if (coach && Number(state.calCustomStartDay) >= 1 && Number(state.calCustomStartDay) <= 31) {
      effectiveStartDay = Number(state.calCustomStartDay);
      sourceLabel = `직접 지정 (${effectiveStartDay}일 기준)`;
    } else if (targetStudent && Number(targetStudent.cycleStartDay || 0) >= 1) {
      effectiveStartDay = Number(targetStudent.cycleStartDay);
      sourceLabel = `${targetStudent.name}님 개별 기준 (${effectiveStartDay}일)`;
    } else {
      effectiveStartDay = lessonStartDay;
      sourceLabel = `레슨 기준 (${lessonStartDay}일)`;
    }
  }

  const range = getCycleRangeForAnchor(state.selectedMonth, effectiveStartDay);
  return {
    ...range,
    mode: state.calPeriodMode,
    effectiveStartDay,
    lessonStartDay,
    sourceLabel,
    targetStudent,
  };
}

export function getScopedPeriodLogs(period = resolveCalendarPeriod()) {
  const all = state.monthLogs || [];
  const inRange = all.filter((l) => l && l.date >= period.startDate && l.date <= period.endDate);

  if (!isCoach()) {
    return inRange.filter((l) => {
      const rType = getLogType(l);
      if (rType === "cancel" && l.cancelScope === "day") return true;
      return (l.studentId && l.studentId === state.currentUser.id) || l.studentName === state.currentUser.name;
    });
  }

  const stFilter = document.getElementById("calStudentFilter")?.value || "all";
  const tyFilter = document.getElementById("calTypeFilter")?.value || "all";
  return inRange.filter((l) => {
    const rType = getLogType(l);
    if (tyFilter !== "all" && rType !== tyFilter) return false;
    if (stFilter !== "all") {
      if (rType === "cancel" && l.cancelScope === "day") return false;
      if (l.studentName !== stFilter) return false;
    }
    return true;
  });
}

export function renderCalendarView() {
  if (!state.currentUser || isSuperAdmin()) return;
  const coach = isCoach();
  const lesson = getCurrentLesson();

  // Populate student filter dropdown first so resolveCalendarPeriod reads accurate value
  if (coach) {
    const sel = document.getElementById("calStudentFilter");
    const prev = sel.value || "all";
    const names = new Set();
    state.students.forEach((s) => names.add(s.name));
    (state.monthLogs || []).forEach((l) => {
      if (isBlockCancelLog(l)) return;
      if (l.studentName) names.add(l.studentName);
    });
    const sorted = Array.from(names).sort((a, b) => a.localeCompare(b, "ko"));
    sel.innerHTML =
      `<option value="all">전체 수강생 (${sorted.length}명)</option>` +
      sorted
        .map((n) => {
          const stObj = state.students.find((s) => s.name === n);
          const dayNote = Number(stObj?.cycleStartDay || 0) >= 1 ? ` · 매월 ${stObj.cycleStartDay}일` : "";
          return `<option value="${esc(n)}" ${n === prev ? "selected" : ""}>${esc(n)}${esc(dayNote)}</option>`;
        })
        .join("");
  }

  const period = resolveCalendarPeriod();
  const isCycle = period.mode === "cycle";

  // Header period label & navigation labels
  document.getElementById("monthLabel").textContent = isCycle
    ? period.label
    : `${period.anchorMonth.split("-")[0]}년 ${Number(period.anchorMonth.split("-")[1])}월`;
  document.getElementById("prevMonthBtn").textContent = isCycle ? "◀ 이전 회차" : "◀ 이전 달";
  document.getElementById("thisMonthBtn").textContent = isCycle ? "현재 회차" : "이번 달";
  document.getElementById("nextMonthBtn").textContent = isCycle ? "다음 회차 ▶" : "다음 달 ▶";

  // Period mode buttons & coach start-day selector
  document.getElementById("calModeMonthBtn").classList.toggle("active", !isCycle);
  const cycleBtn = document.getElementById("calModeCycleBtn");
  cycleBtn.classList.toggle("active", isCycle);
  cycleBtn.textContent = isCycle ? `기준일 주기 (${period.effectiveStartDay}일)` : "기준일 주기";

  const cycleDayWrap = document.getElementById("calCycleDayWrap");
  const showCoachDayPicker = coach && isCycle;
  cycleDayWrap.classList.toggle("hidden", !showCoachDayPicker);
  if (showCoachDayPicker) {
    const daySel = document.getElementById("calCycleDaySelect");
    const autoLabel = period.targetStudent && Number(period.targetStudent.cycleStartDay || 0) >= 1
      ? `자동 (${period.targetStudent.name} ${period.targetStudent.cycleStartDay}일)`
      : `자동 (레슨 기준 ${period.lessonStartDay}일)`;
    daySel.innerHTML = buildDayOfMonthOptionsHtml(state.calCustomStartDay, {
      includeInherit: true,
      inheritLabel: autoLabel,
    });
  }

  document.getElementById("calPeriodHint").textContent =
    `${period.startDate} ~ ${period.endDate} · ${isCycle ? period.sourceLabel : "달력 월별"}`;

  // Action tools
  const actTools = document.getElementById("calActionTools");
  actTools.innerHTML = coach
    ? `<button class="btn btn-sm btn-sky" id="copyMonthBtn" type="button">카톡 기간 요약</button>
       <button class="btn btn-sm" id="csvMonthBtn" type="button">CSV 다운로드</button>`
    : `<span class="badge badge-teal">${esc(state.currentUser.name)}님 전용 달력</span>`;

  const logs = getScopedPeriodLogs(period);
  const periodTag = isCycle ? `${period.startDate}_${period.endDate}` : period.anchorMonth;
  document.getElementById("copyMonthBtn")?.addEventListener("click", () => copyMonthlyNotice(logs, `${period.startDate} ~ ${period.endDate}`));
  document.getElementById("csvMonthBtn")?.addEventListener("click", () => downloadMonthlyCsv(logs, periodTag));

  // Cycle progress summary banner (for Student, or when Coach filters a specific student)
  const bannerEl = document.getElementById("calCycleSummaryBanner");
  const focusStudent = period.targetStudent;
  if (focusStudent) {
    const effDay = getEffectiveCycleStartDay(focusStudent, lesson);
    const doneCnt = logs.filter((l) => getLogType(l) === "lesson").length;
    const absCnt = logs.filter((l) => getLogType(l) === "absent").length;
    const quota = Number(focusStudent.monthlyQuota || 0);
    const remain = quota > 0 ? Math.max(0, quota - doneCnt) : 0;
    const pct = quota > 0 ? Math.min(100, Math.round((doneCnt / quota) * 100)) : 0;
    const todayStr = localDateStr();
    const isCurrentPeriod = todayStr >= period.startDate && todayStr <= period.endDate;
    const dLeft = isCurrentPeriod ? daysBetween(todayStr, period.endDate) : null;
    const dayOrigin = Number(focusStudent.cycleStartDay || 0) >= 1 ? "개별 기준일" : "레슨 기준일";

    bannerEl.innerHTML = `
      <div class="cycle-banner-top">
        <div>
          <strong>📌 ${esc(focusStudent.name)}님 ${isCycle ? "회차" : "월별"} 현황</strong>
          <span class="badge badge-teal" style="margin-left:6px;">매월 ${effDay}일 (${dayOrigin})</span>
          ${dLeft !== null ? `<span class="badge ${dLeft <= 3 ? "badge-renew" : "badge-sky"}" style="margin-left:4px;">${dLeft === 0 ? "오늘 마감" : `마감 D-${dLeft}`}</span>` : ""}
        </div>
        <span class="tabular" style="font-size:13px; font-weight:800;">
          완료 ${doneCnt}회${quota > 0 ? ` / 약정 ${quota}회 (잔여 ${remain}회)` : ""}${absCnt > 0 ? ` · 결석 ${absCnt}회` : ""}
        </span>
      </div>
      <div class="field-hint tabular">조회 기간: ${period.startDate} ~ ${period.endDate}</div>
      ${quota > 0 ? `<div class="quota-bar" style="margin-top:4px;"><div class="quota-fill" style="width:${pct}%;"></div></div>` : ""}
    `;
    bannerEl.classList.remove("hidden");
  } else {
    bannerEl.classList.add("hidden");
  }

  // Group logs by date
  const byDate = {};
  for (const l of logs) {
    if (!byDate[l.date]) byDate[l.date] = [];
    byDate[l.date].push(l);
  }

  const lessonLogs = logs.filter((l) => getLogType(l) === "lesson");
  const absentLogs = logs.filter((l) => getLogType(l) === "absent");
  const cancelLogs = logs.filter((l) => getLogType(l) === "cancel");
  const cancelDays = new Set(cancelLogs.filter((l) => l.cancelScope === "day").map((l) => l.date)).size;
  const cancelSlots = cancelLogs.filter((l) => l.cancelScope !== "day").length;

  const attendDays = new Set(lessonLogs.map((l) => l.date)).size;
  const totalTimes = lessonLogs.reduce((s, l) => s + (Number(l.times) === 2 ? 2 : 1), 0);
  const totalMin = lessonLogs.reduce((s, l) => s + Number(l.scheduledMin || (Number(l.times) === 2 ? 30 : 15)), 0);

  document.getElementById("statBox1").classList.toggle("inst", coach);
  document.getElementById("statBox2").classList.toggle("inst", coach);
  document.getElementById("calStatDays").textContent = `${attendDays}일`;
  document.getElementById("calStatSessions").textContent = `${lessonLogs.length}회`;
  document.getElementById("calStatMinLabel").textContent = `${totalTimes}타임 · ${totalMin}분`;
  document.getElementById("calStatAbsent").textContent = `${absentLogs.length}회`;
  document.getElementById("calStatCancel").textContent = cancelDays > 0 ? `종일 ${cancelDays}일` : `${cancelSlots}건`;
  document.getElementById("calStatCancelSub").textContent = cancelDays > 0 ? `부분 결강 ${cancelSlots}건` : "강사 결강";

  document.getElementById("calViewGridBtn").classList.toggle("active", state.calView === "grid");
  document.getElementById("calViewStatsBtn").classList.toggle("active", state.calView === "stats");
  const showGrid = !coach || state.calView === "grid";
  document.getElementById("calGridWrap").classList.toggle("hidden", !showGrid);
  document.getElementById("calDayDetailCard").classList.toggle("hidden", !showGrid);
  document.getElementById("calStatsTableWrap").classList.toggle("hidden", showGrid);

  if (!showGrid) {
    renderMonthlyStatsTable(logs, period);
    return;
  }

  // Keep selected date inside [startDate, endDate]
  const todayStr = localDateStr();
  if (state.calSelectedDate < period.startDate || state.calSelectedDate > period.endDate) {
    state.calSelectedDate =
      todayStr >= period.startDate && todayStr <= period.endDate ? todayStr : period.startDate;
  }

  // Build continuous Sunday-to-Saturday calendar grid spanning [period.startDate, period.endDate]
  const startDt = parseDate(period.startDate);
  const endDt = parseDate(period.endDate);
  const gridStartStr = addDays(period.startDate, -startDt.getDay());
  const gridEndStr = addDays(period.endDate, 6 - endDt.getDay());

  const cells = [];
  let cursor = gridStartStr;
  let guard = 0;
  while (cursor <= gridEndStr && guard < 49) {
    guard++;
    const inPeriod = cursor >= period.startDate && cursor <= period.endDate;
    const dow = parseDate(cursor).getDay();
    const dayNum = Number(cursor.slice(8, 10));
    const monNum = Number(cursor.slice(5, 7));

    if (!inPeriod && !isCycle) {
      cells.push(`<div class="cal-cell empty"></div>`);
      cursor = addDays(cursor, 1);
      continue;
    }

    const dLogs = inPeriod ? byDate[cursor] || [] : [];
    const hasDayCxl = dLogs.some((l) => getLogType(l) === "cancel" && l.cancelScope === "day");
    const lCnt = dLogs.filter((l) => getLogType(l) === "lesson").length;
    const aCnt = dLogs.filter((l) => getLogType(l) === "absent").length;
    const cCnt = dLogs.filter((l) => getLogType(l) === "cancel" && l.cancelScope !== "day").length;

    const cls = ["cal-cell"];
    if (coach) cls.push("inst");
    if (!inPeriod) cls.push("is-out-range");
    if (cursor === todayStr) cls.push("is-today");
    if (inPeriod && cursor === state.calSelectedDate) cls.push("is-selected");
    if (hasDayCxl) cls.push("has-day-cancel");

    const numCls = dow === 0 ? "sun" : dow === 6 ? "sat" : "";
    const showMonthPrefix = isCycle && (cursor === period.startDate || dayNum === 1);
    const numLabel = showMonthPrefix ? `${monNum}/${dayNum}` : `${dayNum}`;

    let tagsHtml = "";
    let miniDots = "";
    if (inPeriod && dLogs.length > 0) {
      const tagList = [];
      if (hasDayCxl) tagList.push(`<div class="cal-tag cancel">🚫 전체 결강</div>`);
      if (coach) {
        if (lCnt > 0) tagList.push(`<div class="cal-tag inst">완료 ${lCnt}건</div>`);
        if (aCnt > 0) tagList.push(`<div class="cal-tag absent">결석 ${aCnt}건</div>`);
        if (cCnt > 0 && !hasDayCxl) tagList.push(`<div class="cal-tag cancel">결강 ${cCnt}건</div>`);
      } else {
        if (lCnt > 0) tagList.push(`<div class="cal-tag">✓ 출석 ${lCnt}건</div>`);
        if (aCnt > 0) tagList.push(`<div class="cal-tag absent">결석 ${aCnt}건</div>`);
        if (cCnt > 0 && !hasDayCxl) tagList.push(`<div class="cal-tag cancel">결강 ${cCnt}건</div>`);
      }
      tagsHtml = tagList.slice(0, 3).join("");

      const dots = [];
      if (lCnt > 0) dots.push(`<i style="background:${coach ? "var(--indigo)" : "var(--teal)"};"></i>`);
      if (aCnt > 0) dots.push(`<i style="background:var(--rose);"></i>`);
      if (hasDayCxl || cCnt > 0) dots.push(`<i style="background:var(--violet);"></i>`);
      miniDots = `<div class="cal-dots-mini">${dots.join("")}</div>`;
    }

    const startPill = isCycle && cursor === period.startDate ? `<span class="cal-start-pill">시작</span>` : "";
    const badgeCount = hasDayCxl
      ? `<span class="cal-count cancel">결강</span>`
      : dLogs.length > 0
      ? `<span class="cal-count ${coach ? "inst" : ""}">${dLogs.length}</span>`
      : startPill;

    cells.push(`
      <button class="${cls.join(" ")}" type="button" ${inPeriod ? `data-caldate="${cursor}"` : "disabled"}>
        <div class="cal-day-top">
          <span class="cal-num ${numCls}">${numLabel}</span>
          ${badgeCount}
        </div>
        ${tagsHtml}
        ${miniDots}
      </button>
    `);
    cursor = addDays(cursor, 1);
  }

  document.getElementById("calDaysGrid").innerHTML = cells.join("");
  renderCalendarDayDetail(byDate[state.calSelectedDate] || []);
}

function renderCalendarDayDetail(dayLogs) {
  const d = state.calSelectedDate;
  const coach = isCoach();
  document.getElementById("calSelectedDateTitle").textContent = `${d} (${getDayKo(d)}요일) 기록 · ${dayLogs.length}건`;

  const order = { cancel: 0, lesson: 1, absent: 2 };
  const sorted = [...dayLogs].sort((a, b) => {
    const oa = order[getLogType(a)] ?? 1;
    const ob = order[getLogType(b)] ?? 1;
    if (oa !== ob) return oa - ob;
    return (a.actualStartStr || a.startTime || "").localeCompare(b.actualStartStr || b.startTime || "");
  });

  const listEl = document.getElementById("calDayLogsList");
  if (sorted.length === 0) {
    listEl.innerHTML = `<div style="text-align:center; color:var(--text-light); padding:18px 8px; font-size:13.5px;">이 날짜에 기록된 레슨·결석·결강 내역이 없습니다.</div>`;
    return;
  }

  listEl.innerHTML = sorted
    .map((l) => {
      const rType = getLogType(l);
      const rowCls = rType === "absent" ? "log-row is-absent" : rType === "cancel" ? "log-row is-cancel" : "log-row";
      let typeBadge = `<span class="badge badge-teal">✓ 완료 · ${l.times || 1}타임</span>`;
      let metaText = `예약 ${l.startTime || "-"} · 실제 ${(l.actualStartStr || "").slice(0, 5) || "-"} ~ ${(l.actualEndStr || "").slice(0, 5) || "-"} (기준 ${l.scheduledMin || (l.times || 1) * 15}분)`;
      if (rType === "absent") {
        typeBadge = `<span class="badge badge-rose">❌ 수강생 결석 · ${l.times || 1}타임</span>`;
        metaText = `예약 시간 ${l.startTime || "-"} · 사유: ${l.reason || "미입력"}`;
      } else if (rType === "cancel") {
        const isDay = l.cancelScope === "day";
        typeBadge = `<span class="badge badge-violet">🚫 강사 결강${isDay ? "(종일)" : ""}</span>`;
        metaText = `시간 ${l.startTime || "-"} · 사유: ${l.reason || "강사 사정"}`;
      }
      return `
        <div class="${rowCls}">
          <div style="display:flex; flex-direction:column; gap:3px;">
            <div class="inline-wrap">
              <strong style="font-size:15px;">${esc(l.studentName)}</strong>
              ${typeBadge}
              ${l.isLate && rType === "lesson" ? `<span class="badge badge-rose">지각</span>` : ""}
              ${l.instructorName ? `<span class="badge badge-slate">담당: ${esc(l.instructorName)}</span>` : ""}
            </div>
            <div class="field-hint tabular">${esc(metaText)}${l.memo ? ` · 메모: ${esc(l.memo)}` : ""}</div>
          </div>
          ${coach ? `<button class="btn btn-xs btn-rose" data-dellog="${esc(l.id)}" type="button">삭제</button>` : ""}
        </div>
      `;
    })
    .join("");
}

function renderMonthlyStatsTable(logs, period) {
  const wrap = document.getElementById("calStatsTableWrap");
  const lesson = getCurrentLesson();
  const map = {};
  const dayCancelDates = new Set();

  for (const l of logs) {
    const rType = getLogType(l);
    if (rType === "cancel" && l.cancelScope === "day") {
      dayCancelDates.add(l.date);
      continue;
    }
    if (isBlockCancelLog(l)) continue;
    const k = l.studentName || "현장 레슨";
    if (!map[k]) {
      const stObj = state.students.find((s) => s.name === k);
      map[k] = {
        name: k,
        startDay: getEffectiveCycleStartDay(stObj, lesson),
        isCustomDay: Number(stObj?.cycleStartDay || 0) >= 1,
        quota: Number(stObj?.monthlyQuota || 0),
        days: new Set(),
        count: 0,
        times: 0,
        mins: 0,
        lates: 0,
        absents: 0,
        cancels: 0,
      };
    }
    if (rType === "lesson") {
      map[k].days.add(l.date);
      map[k].count += 1;
      map[k].times += Number(l.times) === 2 ? 2 : 1;
      map[k].mins += Number(l.scheduledMin || (Number(l.times) === 2 ? 30 : 15));
      if (l.isLate) map[k].lates += 1;
    } else if (rType === "absent") {
      map[k].absents += 1;
    } else if (rType === "cancel") {
      map[k].cancels += 1;
    }
  }
  const list = Object.values(map).sort((a, b) => b.times - a.times || a.name.localeCompare(b.name, "ko"));
  const rangeNote = `<div class="field-hint tabular" style="margin-top:8px;">집계 기간: <strong>${period.startDate} ~ ${period.endDate}</strong> (${period.mode === "cycle" ? period.sourceLabel : "달력 월별"})</div>`;
  const dayCxlHtml =
    dayCancelDates.size > 0
      ? `<div class="detail-box cancel" style="margin-top:10px;"><strong>🚫 기간 내 전체 결강일 (${dayCancelDates.size}일):</strong> ${Array.from(dayCancelDates).sort().join(", ")}</div>`
      : "";

  if (list.length === 0) {
    wrap.innerHTML = `${rangeNote}${dayCxlHtml}<div style="text-align:center; padding:24px; color:var(--text-light); font-size:13.5px;">해당 기간의 집계 대상 기록이 없습니다.</div>`;
    return;
  }

  wrap.innerHTML = `${rangeNote}${dayCxlHtml}
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>수강생</th><th>기준일</th><th class="num">출석일</th><th class="num">완료/약정</th><th class="num">총 타임</th>
            <th class="num">기준 시간</th><th class="num">지각</th><th class="num">결석</th><th class="num">결강</th><th>출석 날짜</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((s) => {
              const quotaTxt = s.quota > 0 ? `${s.count}/${s.quota}회` : `${s.count}회`;
              const dayBadge = s.isCustomDay
                ? `<span class="badge badge-teal">개별 ${s.startDay}일</span>`
                : `<span class="badge badge-slate">${s.startDay}일</span>`;
              const dateList = Array.from(s.days)
                .sort()
                .map((d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`)
                .join(", ");
              return `
              <tr>
                <td><strong>${esc(s.name)}</strong></td>
                <td>${dayBadge}</td>
                <td class="num tabular">${s.days.size}일</td>
                <td class="num tabular">${quotaTxt}</td>
                <td class="num tabular">${s.times}타임</td>
                <td class="num tabular">${s.mins}분</td>
                <td class="num tabular">${s.lates > 0 ? `<span class="badge badge-amber">${s.lates}</span>` : "0"}</td>
                <td class="num tabular">${s.absents > 0 ? `<span class="badge badge-rose">${s.absents}</span>` : "0"}</td>
                <td class="num tabular">${s.cancels > 0 ? `<span class="badge badge-violet">${s.cancels}</span>` : "0"}</td>
                <td class="tabular" style="font-size:11.5px; color:var(--text-light);">${dateList}</td>
              </tr>
            `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function bindCalendarEvents() {
  document.getElementById("prevMonthBtn").onclick = () => {
    state.selectedMonth = shiftMonth(state.selectedMonth, -1);
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };
  document.getElementById("nextMonthBtn").onclick = () => {
    state.selectedMonth = shiftMonth(state.selectedMonth, 1);
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };
  document.getElementById("thisMonthBtn").onclick = () => {
    const period = resolveCalendarPeriod();
    if (state.calPeriodMode === "cycle") {
      const cur = getCurrentCycleRange(period.effectiveStartDay);
      state.selectedMonth = cur.anchorMonth;
    } else {
      state.selectedMonth = localMonthStr();
    }
    state.calSelectedDate = localDateStr();
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };

  document.getElementById("calModeMonthBtn").onclick = () => {
    state.calPeriodMode = "month";
    renderCalendarView();
  };
  document.getElementById("calModeCycleBtn").onclick = () => {
    state.calPeriodMode = "cycle";
    const period = resolveCalendarPeriod();
    const cur = getCurrentCycleRange(period.effectiveStartDay);
    state.selectedMonth = cur.anchorMonth;
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };
  document.getElementById("calCycleDaySelect").onchange = (e) => {
    state.calCustomStartDay = Number(e.target.value) || 0;
    const period = resolveCalendarPeriod();
    const cur = getCurrentCycleRange(period.effectiveStartDay);
    state.selectedMonth = cur.anchorMonth;
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };

  document.getElementById("calStudentFilter").onchange = () => {
    state.calCustomStartDay = 0;
    if (state.calPeriodMode === "cycle") {
      const period = resolveCalendarPeriod();
      const cur = getCurrentCycleRange(period.effectiveStartDay);
      state.selectedMonth = cur.anchorMonth;
      subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
    } else {
      renderCalendarView();
    }
  };
  document.getElementById("calTypeFilter").onchange = renderCalendarView;
  document.getElementById("calViewGridBtn").onclick = () => { state.calView = "grid"; renderCalendarView(); };
  document.getElementById("calViewStatsBtn").onclick = () => { state.calView = "stats"; renderCalendarView(); };
  document.getElementById("addManualLogBtn").onclick = openManualLogModal;

  document.getElementById("calDaysGrid").onclick = (e) => {
    const cell = e.target.closest("[data-caldate]");
    if (!cell) return;
    state.calSelectedDate = cell.dataset.caldate;
    renderCalendarView();
  };

  document.getElementById("calDayLogsList").onclick = async (e) => {
    const btn = e.target.closest("[data-dellog]");
    if (!btn || !isCoach()) return;
    if (!confirm("이 기록을 달력에서 삭제할까요?")) return;
    await removeLog(btn.dataset.dellog);
  };
}
