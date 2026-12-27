import { getCoachLessons, getCurrentLesson, isCoach, state } from "../state.js";
import { esc, getLogType } from "../utils.js";
import { removeStudentByCoach } from "../actions.js";
import { openStudentFormModal, openStudentPinModal } from "./modals.js";

export function renderStudentsView() {
  if (!isCoach()) return;

  const myLessons = getCoachLessons(state.currentCoachId);
  const curLesson = getCurrentLesson();
  const lessonNameMap = Object.fromEntries(myLessons.map((l) => [l.id, l.title]));

  // Populate lesson filter dropdown
  const lFilterEl = document.getElementById("studentLessonFilter");
  const prevLFilter = lFilterEl.value || "all";
  lFilterEl.innerHTML =
    `<option value="all">전체 레슨 (${myLessons.length}개)</option>` +
    myLessons.map((l) => `<option value="${esc(l.id)}" ${l.id === prevLFilter ? "selected" : ""}>${esc(l.title)}</option>`).join("");

  // Stats
  const all = state.students || [];
  const activeCnt = all.filter((s) => s.status !== "paused").length;
  const pausedCnt = all.filter((s) => s.status === "paused").length;
  const assignedCurCnt = all.filter((s) => (s.lessonIds || []).includes(state.currentLessonId)).length;

  document.getElementById("studentsSubLabel").textContent =
    `${state.currentUser.name} 강사님 소속 수강생 · 현재 선택 레슨(${curLesson?.title || "-"}) 이번 달 기록과 연동됩니다.`;
  document.getElementById("stStatTotal").textContent = `${all.length}명`;
  document.getElementById("stStatActive").textContent = `${activeCnt}명`;
  document.getElementById("stStatPaused").textContent = `${pausedCnt}명`;
  document.getElementById("stStatAssigned").textContent = `${assignedCurCnt}명`;

  // Compute current-month attend/absent count for the currently selected lesson
  const monthStats = {};
  for (const l of state.monthLogs || []) {
    const key = l.studentId || l.studentName;
    if (!key) continue;
    if (!monthStats[key]) monthStats[key] = { done: 0, absent: 0 };
    const rt = getLogType(l);
    if (rt === "lesson") monthStats[key].done += 1;
    else if (rt === "absent") monthStats[key].absent += 1;
  }

  // Filter list
  const q = (document.getElementById("studentSearchInput")?.value || "").trim().toLowerCase();
  const stFilter = document.getElementById("studentStatusFilter")?.value || "all";
  const lFilter = lFilterEl.value || "all";

  const filtered = all.filter((s) => {
    if (stFilter === "active" && s.status === "paused") return false;
    if (stFilter === "paused" && s.status !== "paused") return false;
    if (lFilter !== "all" && !(s.lessonIds || []).includes(lFilter)) return false;
    if (!q) return true;
    return [s.name, s.phone, s.level, s.memo].some((v) => String(v || "").toLowerCase().includes(q));
  });

  const grid = document.getElementById("studentsGrid");
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align:center; padding:32px 16px; color:var(--text-light);">
        조건에 해당하는 수강생이 없습니다.<br />상단 <strong>+ 새 수강생 등록</strong> 버튼으로 직접 추가하거나, 수강생에게 공유 링크를 전달해 가입하게 해 주세요.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((s) => {
      const paused = s.status === "paused";
      const stats = monthStats[s.id] || monthStats[s.name] || { done: 0, absent: 0 };
      const quota = Number(s.monthlyQuota || 0);
      const pct = quota > 0 ? Math.min(100, Math.round((stats.done / quota) * 100)) : 0;
      const assignedTags = (s.lessonIds || [])
        .map((id) => lessonNameMap[id])
        .filter(Boolean)
        .map((title) => `<span class="badge badge-indigo">${esc(title)}</span>`)
        .join("");

      return `
        <article class="student-card ${paused ? "is-paused" : ""}">
          <div>
            <div class="student-top">
              <div>
                <span class="student-name">${esc(s.name)}</span>
                ${s.level ? `<span class="badge badge-teal" style="margin-left:5px;">${esc(s.level)}</span>` : ""}
              </div>
              <span class="badge ${paused ? "badge-slate" : "badge-emerald"}">${paused ? "휴회" : "활동 중"}</span>
            </div>

            <div class="student-meta" style="margin-top:8px;">
              ${s.phone ? `<span class="tabular">📞 ${esc(s.phone)}</span>` : ""}
              <div class="student-lessons">${assignedTags || `<span class="badge badge-slate">배정 레슨 없음</span>`}</div>
              <div class="tabular">
                이번 달(${esc(curLesson?.title || "")}): <strong>완료 ${stats.done}회</strong>${stats.absent > 0 ? ` · <span style="color:var(--rose);">결석 ${stats.absent}회</span>` : ""}
                ${quota > 0 ? ` / 약정 ${quota}회 (${pct}%)` : ""}
              </div>
              ${quota > 0 ? `<div class="quota-bar"><div class="quota-fill" style="width:${pct}%;"></div></div>` : ""}
              ${s.memo ? `<span style="color:var(--text-light);">📝 ${esc(s.memo)}</span>` : ""}
            </div>
          </div>

          <div class="student-actions">
            <button class="btn btn-xs btn-indigo" data-st-edit="${esc(s.id)}" type="button">정보 수정</button>
            <button class="btn btn-xs" data-st-pin="${esc(s.id)}" type="button">PIN 변경</button>
            <button class="btn btn-xs btn-rose" data-st-del="${esc(s.id)}" type="button" style="margin-left:auto;">삭제</button>
          </div>
        </article>
      `;
    })
    .join("");
}

export function bindStudentsEvents() {
  document.getElementById("addStudentBtn").onclick = () => openStudentFormModal(null);
  document.getElementById("studentSearchInput").oninput = renderStudentsView;
  document.getElementById("studentStatusFilter").onchange = renderStudentsView;
  document.getElementById("studentLessonFilter").onchange = renderStudentsView;

  document.getElementById("studentsGrid").onclick = async (e) => {
    const editBtn = e.target.closest("[data-st-edit]");
    if (editBtn) {
      const target = state.students.find((s) => s.id === editBtn.dataset.stEdit);
      if (target) openStudentFormModal(target);
      return;
    }
    const pinBtn = e.target.closest("[data-st-pin]");
    if (pinBtn) {
      const target = state.students.find((s) => s.id === pinBtn.dataset.stPin);
      if (target) openStudentPinModal(target);
      return;
    }
    const delBtn = e.target.closest("[data-st-del]");
    if (delBtn) {
      await removeStudentByCoach(delBtn.dataset.stDel);
    }
  };
}
