import { getCoachLessons, isSuperAdmin, state } from "../state.js";
import { esc, pad } from "../utils.js";
import { adminArchiveLesson, adminDeleteCoach } from "../actions.js";
import { openAdminCoachModal } from "./modals.js";

export function renderAdminView() {
  if (!isSuperAdmin()) return;

  const coaches = state.coaches || [];
  const lessons = state.lessons || [];
  const totalStudents = Object.values(state.adminStudentCounts || {}).reduce((s, n) => s + Number(n || 0), 0);
  const clubs = new Set(coaches.map((c) => (c.clubName || "").trim()).filter(Boolean));

  document.getElementById("admStatCoaches").textContent = `${coaches.length}명`;
  document.getElementById("admStatLessons").textContent = `${lessons.length}개`;
  document.getElementById("admStatStudents").textContent = `${totalStudents}명`;
  document.getElementById("admStatClubs").textContent = `${clubs.size}곳`;

  const q = (document.getElementById("adminCoachSearch")?.value || "").trim().toLowerCase();
  const filtered = coaches.filter((c) => {
    if (!q) return true;
    const cLessons = getCoachLessons(c.id).map((l) => l.title).join(" ");
    return [c.name, c.clubName, cLessons].some((v) => String(v || "").toLowerCase().includes(q));
  });

  const grid = document.getElementById("adminCoachesGrid");
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1; text-align:center; padding:32px 16px; color:var(--text-light);">
        등록된 강사가 없거나 검색 결과가 없습니다.<br />상단 <strong>+ 새 강사 등록</strong> 버튼으로 강사를 추가할 수 있습니다.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((c) => {
      const cLessons = getCoachLessons(c.id);
      const stCount = state.adminStudentCounts?.[c.id] ?? 0;
      const lessonsHtml =
        cLessons.length === 0
          ? `<span class="badge badge-slate">운영 레슨 없음</span>`
          : cLessons
              .map(
                (l) => `
                <div class="inline-row" style="justify-content:space-between; background:var(--surface-soft); border:1px solid var(--border); padding:6px 9px; border-radius:9px; font-size:12.5px;">
                  <span><strong>${esc(l.title)}</strong> <span class="field-hint tabular">(${pad(l.startHour)}~${pad(l.endHour)}시${l.weekdaysLabel ? ` · ${esc(l.weekdaysLabel)}` : ""})</span></span>
                  <button class="btn btn-xs btn-rose" data-adm-del-lesson="${esc(l.id)}" type="button">레슨 삭제</button>
                </div>
              `
              )
              .join("");

      return `
        <article class="coach-admin-card">
          <div>
            <div class="student-top">
              <div>
                <span class="student-name">🎓 ${esc(c.name)} 강사</span>
                ${c.clubName ? `<span class="badge badge-slate" style="margin-left:6px;">${esc(c.clubName)}</span>` : ""}
              </div>
              <span class="badge badge-emerald">수강생 ${stCount}명</span>
            </div>

            <div class="stack-10" style="margin-top:10px;">
              <div class="field-hint">운영 레슨 (${cLessons.length}개)</div>
              ${lessonsHtml}
            </div>
          </div>

          <div class="student-actions">
            <button class="btn btn-xs btn-indigo" data-adm-edit="${esc(c.id)}" type="button">강사 수정 · PIN 변경</button>
            <button class="btn btn-xs btn-rose" data-adm-del="${esc(c.id)}" type="button" style="margin-left:auto;">강사 삭제</button>
          </div>
        </article>
      `;
    })
    .join("");
}

export function bindAdminEvents() {
  document.getElementById("adminAddCoachBtn").onclick = () => openAdminCoachModal(null);
  document.getElementById("adminCoachSearch").oninput = renderAdminView;

  document.getElementById("adminCoachesGrid").onclick = async (e) => {
    const editBtn = e.target.closest("[data-adm-edit]");
    if (editBtn) {
      const target = state.coaches.find((c) => c.id === editBtn.dataset.admEdit);
      if (target) openAdminCoachModal(target);
      return;
    }
    const delBtn = e.target.closest("[data-adm-del]");
    if (delBtn) {
      await adminDeleteCoach(delBtn.dataset.admDel);
      return;
    }
    const delLessonBtn = e.target.closest("[data-adm-del-lesson]");
    if (delLessonBtn) {
      await adminArchiveLesson(delLessonBtn.dataset.admDelLesson);
    }
  };
}
