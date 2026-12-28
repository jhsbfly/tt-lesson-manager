import { getCoachLessons, getCurrentLesson, getStudentsForCurrentLesson, isCoach, state } from "../state.js";
import { esc, getAvatarMeta, getLogType } from "../utils.js";
import { removeStudentByCoach, toggleStudentInCurrentLesson } from "../actions.js";
import { openStudentFormModal, openStudentPinModal } from "./modals.js";

export function renderStudentsView() {
  if (!isCoach()) return;

  const myLessons = getCoachLessons(state.currentCoachId);
  const curLesson = getCurrentLesson();
  const lessonNameMap = Object.fromEntries(myLessons.map((l) => [l.id, l.title]));

  const all = state.students || [];
  const currentLessonStudents = getStudentsForCurrentLesson();
  const activeCnt = all.filter((s) => s.status !== "paused").length;
  const pausedCnt = all.filter((s) => s.status === "paused").length;

  document.getElementById("studentsTitle").textContent = `👥 수강생 관리 · ${curLesson?.title || "레슨"}`;
  document.getElementById("studentsSubLabel").textContent =
    `강사별로 완전히 분리되어 관리됩니다. 레슨을 전환하면 해당 레슨 수강생만 따로 모아볼 수 있습니다.`;

  // Scope buttons
  const curBtn = document.getElementById("scopeCurrentLessonBtn");
  const allBtn = document.getElementById("scopeAllStudentsBtn");
  curBtn.textContent = `📌 [${curLesson?.title || "현재 레슨"}] 수강생 (${currentLessonStudents.length}명)`;
  allBtn.textContent = `📋 내 전체 수강생 (${all.length}명)`;
  curBtn.classList.toggle("active", state.studentsScope === "current");
  allBtn.classList.toggle("active", state.studentsScope === "all");

  document.getElementById("stStatCurrent").textContent = `${currentLessonStudents.length}명`;
  document.getElementById("stStatTotal").textContent = `${all.length}명`;
  document.getElementById("stStatActive").textContent = `${activeCnt}명`;
  document.getElementById("stStatPaused").textContent = `${pausedCnt}명`;

  // Current-month stats for currently selected lesson
  const monthStats = {};
  for (const l of state.monthLogs || []) {
    const key = l.studentId || l.studentName;
    if (!key) continue;
    if (!monthStats[key]) monthStats[key] = { done: 0, absent: 0 };
    const rt = getLogType(l);
    if (rt === "lesson") monthStats[key].done += 1;
    else if (rt === "absent") monthStats[key].absent += 1;
  }

  const baseList = state.studentsScope === "current" ? currentLessonStudents : all;
  const q = (document.getElementById("studentSearchInput")?.value || "").trim().toLowerCase();
  const stFilter = document.getElementById("studentStatusFilter")?.value || "all";

  const filtered = baseList.filter((s) => {
    if (stFilter === "active" && s.status === "paused") return false;
    if (stFilter === "paused" && s.status !== "paused") return false;
    if (!q) return true;
    return [s.name, s.phone, s.level, s.memo].some((v) => String(v || "").toLowerCase().includes(q));
  });

  const grid = document.getElementById("studentsGrid");
  if (filtered.length === 0) {
    const emptyMsg =
      state.studentsScope === "current"
        ? `<strong>[${esc(curLesson?.title || "현재 레슨")}]</strong>에 배정된 수강생이 없습니다.<br />상단 <strong>+ 새 수강생 등록</strong>을 누르거나, <strong>내 전체 수강생</strong> 탭에서 기존 회원을 이 레슨에 배정해 보세요.`
        : `조건에 해당하는 수강생이 없습니다.<br />상단 <strong>+ 새 수강생 등록</strong> 버튼으로 직접 추가하거나, 수강생에게 공유 링크를 전달해 주세요.`;
    grid.innerHTML = `<div class="card" style="grid-column: 1 / -1; text-align:center; padding:34px 16px; color:var(--text-muted);">${emptyMsg}</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((s) => {
      const paused = s.status === "paused";
      const inCurLesson = (s.lessonIds || []).includes(state.currentLessonId);
      const stats = monthStats[s.id] || monthStats[s.name] || { done: 0, absent: 0 };
      const quota = Number(s.monthlyQuota || 0);
      const pct = quota > 0 ? Math.min(100, Math.round((stats.done / quota) * 100)) : 0;
      const assignedTags = (s.lessonIds || [])
        .map((id) => lessonNameMap[id])
        .filter(Boolean)
        .map((title) => `<span class="badge ${title === curLesson?.title ? "badge-emerald" : "badge-indigo"}">${esc(title)}</span>`)
        .join("");

      const av = getAvatarMeta(s.name);
      return `
        <article class="student-card ${paused ? "is-paused" : ""}">
          <div>
            <div class="student-top">
              <div class="avatar-head">
                <span class="avatar-circle" style="background:${av.bg}; color:${av.fg};">${esc(av.initial)}</span>
                <div>
                  <span class="student-name">${esc(s.name)}</span>
                  ${s.level ? `<span class="badge badge-teal" style="margin-left:5px;">${esc(s.level)}</span>` : ""}
                </div>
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
            <button class="btn btn-xs ${inCurLesson ? "btn-amber" : "btn-emerald-solid"}" data-st-toggle="${esc(s.id)}" type="button">${inCurLesson ? "이 레슨 제외" : "+ 이 레슨 배정"}</button>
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
  document.getElementById("scopeCurrentLessonBtn").onclick = () => {
    state.studentsScope = "current";
    renderStudentsView();
  };
  document.getElementById("scopeAllStudentsBtn").onclick = () => {
    state.studentsScope = "all";
    renderStudentsView();
  };
  document.getElementById("studentSearchInput").oninput = renderStudentsView;
  document.getElementById("studentStatusFilter").onchange = renderStudentsView;

  document.getElementById("studentsGrid").onclick = async (e) => {
    const editBtn = e.target.closest("[data-st-edit]");
    if (editBtn) {
      const target = state.students.find((s) => s.id === editBtn.dataset.stEdit);
      if (target) openStudentFormModal(target);
      return;
    }
    const toggleBtn = e.target.closest("[data-st-toggle]");
    if (toggleBtn) {
      await toggleStudentInCurrentLesson(toggleBtn.dataset.stToggle);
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
