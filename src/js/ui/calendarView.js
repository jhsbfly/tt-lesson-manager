import { isCoach, isSuperAdmin, state } from "../state.js";
import { esc, getDayKo, getLogType, isBlockCancelLog, localDateStr, localMonthStr, pad, shiftMonth } from "../utils.js";
import { subscribeMonthLogs } from "../storage.js";
import { copyMonthlyNotice, downloadMonthlyCsv, removeLog } from "../actions.js";
import { openManualLogModal } from "./modals.js";

export function getScopedMonthLogs() {
  const all = state.monthLogs || [];
  if (!isCoach()) {
    return all.filter((l) => {
      const rType = getLogType(l);
      if (rType === "cancel" && l.cancelScope === "day") return true;
      return (l.studentId && l.studentId === state.currentUser.id) || l.studentName === state.currentUser.name;
    });
  }
  const stFilter = document.getElementById("calStudentFilter")?.value || "all";
  const tyFilter = document.getElementById("calTypeFilter")?.value || "all";
  return all.filter((l) => {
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
  const [y, m] = state.selectedMonth.split("-").map(Number);
  document.getElementById("monthLabel").textContent = `${y}년 ${m}월`;

  const actTools = document.getElementById("calActionTools");
  actTools.innerHTML = coach
    ? `<button class="btn btn-sm btn-sky" id="copyMonthBtn" type="button">카톡 월간 요약</button>
       <button class="btn btn-sm" id="csvMonthBtn" type="button">CSV 다운로드</button>`
    : `<span class="badge badge-teal">${esc(state.currentUser.name)}님 전용 달력 (출석·결석·결강)</span>`;

  document.getElementById("copyMonthBtn")?.addEventListener("click", () => copyMonthlyNotice(getScopedMonthLogs()));
  document.getElementById("csvMonthBtn")?.addEventListener("click", () => downloadMonthlyCsv(getScopedMonthLogs()));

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
      sorted.map((n) => `<option value="${esc(n)}" ${n === prev ? "selected" : ""}>${esc(n)}</option>`).join("");
  }

  const logs = getScopedMonthLogs();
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
    renderMonthlyStatsTable(logs);
    return;
  }

  if (!state.calSelectedDate.startsWith(state.selectedMonth)) {
    const today = localDateStr();
    state.calSelectedDate = today.startsWith(state.selectedMonth) ? today : `${state.selectedMonth}-01`;
  }

  const firstDay = new Date(y, m - 1, 1);
  const lastDate = new Date(y, m, 0).getDate();
  const startDow = firstDay.getDay();
  const todayStr = localDateStr();

  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(`<div class="cal-cell empty"></div>`);

  for (let d = 1; d <= lastDate; d++) {
    const dStr = `${state.selectedMonth}-${pad(d)}`;
    const dow = (startDow + d - 1) % 7;
    const dLogs = byDate[dStr] || [];
    const hasDayCxl = dLogs.some((l) => getLogType(l) === "cancel" && l.cancelScope === "day");
    const lCnt = dLogs.filter((l) => getLogType(l) === "lesson").length;
    const aCnt = dLogs.filter((l) => getLogType(l) === "absent").length;
    const cCnt = dLogs.filter((l) => getLogType(l) === "cancel" && l.cancelScope !== "day").length;

    const cls = ["cal-cell"];
    if (coach) cls.push("inst");
    if (dStr === todayStr) cls.push("is-today");
    if (dStr === state.calSelectedDate) cls.push("is-selected");
    if (hasDayCxl) cls.push("has-day-cancel");

    const numCls = dow === 0 ? "sun" : dow === 6 ? "sat" : "";
    let tagsHtml = "";
    let miniDots = "";
    if (dLogs.length > 0) {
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

    const badgeCount = hasDayCxl
      ? `<span class="cal-count cancel">결강</span>`
      : dLogs.length > 0
      ? `<span class="cal-count ${coach ? "inst" : ""}">${dLogs.length}</span>`
      : "";

    cells.push(`
      <button class="${cls.join(" ")}" type="button" data-caldate="${dStr}">
        <div class="cal-day-top">
          <span class="cal-num ${numCls}">${d}</span>
          ${badgeCount}
        </div>
        ${tagsHtml}
        ${miniDots}
      </button>
    `);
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

function renderMonthlyStatsTable(logs) {
  const wrap = document.getElementById("calStatsTableWrap");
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
    if (!map[k]) map[k] = { name: k, days: new Set(), count: 0, times: 0, mins: 0, lates: 0, absents: 0, cancels: 0 };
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
  const dayCxlHtml =
    dayCancelDates.size > 0
      ? `<div class="detail-box cancel" style="margin-top:10px;"><strong>🚫 이 달의 전체 결강일 (${dayCancelDates.size}일):</strong> ${Array.from(dayCancelDates).sort().join(", ")}</div>`
      : "";

  if (list.length === 0) {
    wrap.innerHTML = `${dayCxlHtml}<div style="text-align:center; padding:24px; color:var(--text-light); font-size:13.5px;">해당 월의 집계 대상 기록이 없습니다.</div>`;
    return;
  }

  wrap.innerHTML = `${dayCxlHtml}
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>수강생</th><th class="num">출석일</th><th class="num">완료</th><th class="num">총 타임</th>
            <th class="num">기준 시간</th><th class="num">지각</th><th class="num">결석</th><th class="num">결강</th><th>출석 날짜</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map(
              (s) => `
              <tr>
                <td><strong>${esc(s.name)}</strong></td>
                <td class="num tabular">${s.days.size}일</td>
                <td class="num tabular">${s.count}회</td>
                <td class="num tabular">${s.times}타임</td>
                <td class="num tabular">${s.mins}분</td>
                <td class="num tabular">${s.lates > 0 ? `<span class="badge badge-amber">${s.lates}</span>` : "0"}</td>
                <td class="num tabular">${s.absents > 0 ? `<span class="badge badge-rose">${s.absents}</span>` : "0"}</td>
                <td class="num tabular">${s.cancels > 0 ? `<span class="badge badge-violet">${s.cancels}</span>` : "0"}</td>
                <td class="tabular" style="font-size:11.5px; color:var(--text-light);">${Array.from(s.days).sort().map((d) => d.slice(8) + "일").join(", ")}</td>
              </tr>
            `
            )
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
    state.selectedMonth = localMonthStr();
    state.calSelectedDate = localDateStr();
    subscribeMonthLogs(state.currentLessonId, state.selectedMonth);
  };
  document.getElementById("calStudentFilter").onchange = renderCalendarView;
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
