import {
  getCoachLessons,
  getCurrentCoach,
  getCurrentLesson,
  getCurrentTimer,
  getStudentsForCurrentLesson,
  isCoach,
  isDayCancelled,
  isMyBooking,
  isSuperAdmin,
  state,
} from "../state.js";
import {
  buildDayOfMonthOptionsHtml,
  buildHourOptionsHtml,
  buildSlotTimeOptionsHtml,
  copyText,
  dayKo,
  esc,
  fmtClock,
  fmtCoachLabel,
  fmtHMS,
  formatRegularRule,
  genId,
  getAvatarMeta,
  getDayKo,
  getStudentRegularSchedules,
  getWeekDatesFrom,
  isRegularStudent,
  normalizeRegularSchedules,
  pad,
  sortWeekdays,
  toast,
  toMin,
  WEEKDAY_ORDER,
} from "../utils.js";
import { checkOverlap, computeDelayInfo, swapTwoBookings } from "../scheduleLogic.js";
import { mutateDayBookings } from "../storage.js";
import { isIOSDevice, isRunningStandalone, triggerPwaInstall } from "../pwa.js";
import { disableWebPush, enableWebPush, getCurrentFcmToken, getPushStatus, sendOSNotification } from "../pushNotifications.js";
import {
  adminCreateCoach,
  adminUpdateCoach,
  blockEmptySlotAsCancel,
  cancelOwnBooking,
  clearFullDayCancel,
  createBooking,
  createNewLesson,
  deleteCurrentLesson,
  fillRegularSchedulesForDate,
  fillRegularSchedulesForWeek,
  getRegularCandidatesForDate,
  markBookingAbsent,
  markSlotCancelled,
  pushBookingBackAsLate,
  recordLog,
  resetStudentPin,
  restoreBookingToBooked,
  setFullDayCancel,
  startLessonTimer,
  updateCoachProfile,
  updateCurrentLessonMeta,
  updateSuperAdminProfile,
  upsertStudentByCoach,
} from "../actions.js";

export function openModal(title, bodyHtml, footHtml = "") {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = bodyHtml;
  const foot = document.getElementById("modalFoot");
  foot.innerHTML = footHtml;
  foot.classList.toggle("hidden", !footHtml);
  document.getElementById("modalBackdrop").classList.remove("hidden");
}

export function closeModal() {
  document.getElementById("modalBackdrop").classList.add("hidden");
  document.getElementById("modalBody").innerHTML = "";
  document.getElementById("modalFoot").innerHTML = "";
}

/* ===================== Searchable Registered Student Picker ===================== */
function renderStudentPickerHtml(prefix, { label = "등록 수강생 선택 *", allowManualGuest = true } = {}) {
  return `
    <div class="sp-wrap" id="${prefix}_wrap">
      <div class="sp-head">
        <label for="${prefix}_search">${esc(label)}</label>
        <div class="sp-scope-pills">
          <button class="sp-pill active" id="${prefix}_scopeCur" type="button">현재 레슨</button>
          <button class="sp-pill" id="${prefix}_scopeAll" type="button">전체 수강생</button>
        </div>
      </div>

      <div class="sp-search-row">
        <input class="input sp-search" id="${prefix}_search" type="search" placeholder="🔍 수강생 이름·부수·연락처 검색..." autocomplete="off" />
        <button class="btn btn-sm btn-emerald-soft" id="${prefix}_addNewBtn" type="button" title="사전 등록되지 않은 수강생 바로 등록">+ 신규등록</button>
      </div>

      <div class="sp-selected-bar hidden" id="${prefix}_selectedBar"></div>

      <div class="sp-list" id="${prefix}_list" role="listbox" aria-label="등록 수강생 목록"></div>

      ${allowManualGuest ? `
        <div class="sp-guest-toggle-wrap">
          <button class="sp-guest-link" id="${prefix}_guestToggle" type="button">+ 미등록 1회성(체험) 수강생 직접 입력</button>
          <div class="hidden" id="${prefix}_guestWrap" style="margin-top:6px;">
            <input class="input" id="${prefix}_guestInput" type="text" placeholder="임시 수강생 이름 입력 (예: 체험회원)" maxlength="20" />
          </div>
        </div>
      ` : ""}
    </div>
  `;
}

function mountStudentPicker(prefix, { initialStudentId = "", onSelect = () => {}, onRequestNewStudent = null, onDoublePick = null } = {}) {
  const curLessonId = state.currentLessonId;
  const activeAll = (state.students || [])
    .filter((s) => s.status !== "paused")
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
  const activeCur = activeAll.filter((s) => (s.lessonIds || []).includes(curLessonId));

  let scope = activeCur.length > 0 ? "current" : "all";
  let selectedStudent = activeAll.find((s) => s.id === initialStudentId) || null;
  if (selectedStudent && scope === "current" && !(selectedStudent.lessonIds || []).includes(curLessonId)) {
    scope = "all";
  }

  const searchEl = document.getElementById(`${prefix}_search`);
  const listEl = document.getElementById(`${prefix}_list`);
  const selBarEl = document.getElementById(`${prefix}_selectedBar`);
  const scopeCurBtn = document.getElementById(`${prefix}_scopeCur`);
  const scopeAllBtn = document.getElementById(`${prefix}_scopeAll`);
  const addNewBtn = document.getElementById(`${prefix}_addNewBtn`);
  const guestToggleBtn = document.getElementById(`${prefix}_guestToggle`);
  const guestWrapEl = document.getElementById(`${prefix}_guestWrap`);
  const guestInputEl = document.getElementById(`${prefix}_guestInput`);

  const updateSelectedBar = () => {
    if (!selBarEl) return;
    if (selectedStudent) {
      const reg = isRegularStudent(selectedStudent, curLessonId);
      const regRules = getStudentRegularSchedules(selectedStudent, curLessonId);
      const regTxt = regRules.length ? ` · ${formatRegularRule(regRules[0])}` : "";
      selBarEl.innerHTML = `
        <span>✓ 선택됨: <strong>${esc(selectedStudent.name)}</strong>${selectedStudent.level ? ` (${esc(selectedStudent.level)})` : ""} <span class="badge ${reg ? "badge-regular" : "badge-slate"}">${reg ? "정기" : "일반"}</span><span class="field-hint">${esc(regTxt)}</span></span>
        <button class="btn btn-xs" id="${prefix}_clearSel" type="button">해제</button>
      `;
      selBarEl.classList.remove("hidden");
      document.getElementById(`${prefix}_clearSel`).onclick = () => {
        selectedStudent = null;
        renderList();
        updateSelectedBar();
        onSelect(null);
      };
    } else {
      selBarEl.classList.add("hidden");
      selBarEl.innerHTML = "";
    }
  };

  const renderList = () => {
    scopeCurBtn.textContent = `현재 레슨 (${activeCur.length})`;
    scopeAllBtn.textContent = `전체 (${activeAll.length})`;
    scopeCurBtn.classList.toggle("active", scope === "current");
    scopeAllBtn.classList.toggle("active", scope === "all");

    const q = (searchEl?.value || "").trim().toLowerCase();
    const base = scope === "current" ? activeCur : activeAll;
    const filtered = base.filter((s) => {
      if (!q) return true;
      const rulesTxt = getStudentRegularSchedules(s).map((r) => formatRegularRule(r)).join(" ");
      return [s.name, s.level, s.phone, s.memo, rulesTxt].some((v) => String(v || "").toLowerCase().includes(q));
    });

    if (filtered.length === 0) {
      const emptyHint =
        activeAll.length === 0
          ? "아직 사전 등록된 수강생이 없습니다.<br />우측 상단 <strong>+ 신규등록</strong> 버튼으로 수강생을 먼저 등록해 주세요."
          : q
          ? `"${esc(q)}" 검색 결과가 없습니다.`
          : "현재 레슨에 배정된 수강생이 없습니다. <strong>전체</strong> 탭을 확인하거나 신규등록해 주세요.";
      listEl.innerHTML = `<div class="sp-empty">${emptyHint}</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((s) => {
        const av = getAvatarMeta(s.name);
        const isSel = selectedStudent && selectedStudent.id === s.id;
        const regRules = getStudentRegularSchedules(s, curLessonId);
        const isReg = regRules.length > 0;
        const subParts = [];
        if (isReg) subParts.push(regRules.map((r) => formatRegularRule(r)).join(", "));
        if (s.phone) subParts.push(s.phone);
        if (s.memo) subParts.push(s.memo);

        return `
          <button class="sp-item ${isSel ? "is-selected" : ""}" type="button" data-sp-id="${esc(s.id)}">
            <span class="sp-avatar" style="background:${av.bg}; color:${av.fg};">${esc(av.initial)}</span>
            <div class="sp-info">
              <div class="sp-name-row">
                <strong>${esc(s.name)}</strong>
                ${s.level ? `<span class="badge badge-teal">${esc(s.level)}</span>` : ""}
                <span class="badge ${isReg ? "badge-regular" : "badge-slate"}">${isReg ? "정기" : "일반"}</span>
              </div>
              ${subParts.length ? `<div class="sp-sub">${esc(subParts.join(" · "))}</div>` : ""}
            </div>
            <span class="sp-check">${isSel ? "✓" : ""}</span>
          </button>
        `;
      })
      .join("");
  };

  scopeCurBtn.onclick = () => { scope = "current"; renderList(); };
  scopeAllBtn.onclick = () => { scope = "all"; renderList(); };
  searchEl.oninput = renderList;

  listEl.onclick = (e) => {
    const item = e.target.closest("[data-sp-id]");
    if (!item) return;
    const found = activeAll.find((s) => s.id === item.dataset.spId);
    if (!found) return;
    selectedStudent = found;
    if (guestInputEl) guestInputEl.value = "";
    renderList();
    updateSelectedBar();
    onSelect(found);
  };

  if (typeof onDoublePick === "function") {
    listEl.ondblclick = (e) => {
      const item = e.target.closest("[data-sp-id]");
      if (!item) return;
      const found = activeAll.find((s) => s.id === item.dataset.spId);
      if (found) onDoublePick(found);
    };
  }

  addNewBtn.onclick = () => {
    if (typeof onRequestNewStudent === "function") {
      onRequestNewStudent();
    } else {
      openStudentFormModal(null);
    }
  };

  if (guestToggleBtn && guestWrapEl) {
    guestToggleBtn.onclick = () => {
      const willShow = guestWrapEl.classList.contains("hidden");
      guestWrapEl.classList.toggle("hidden", !willShow);
      if (willShow) {
        selectedStudent = null;
        renderList();
        updateSelectedBar();
        setTimeout(() => guestInputEl?.focus(), 30);
      }
    };
  }

  renderList();
  updateSelectedBar();
  setTimeout(() => searchEl?.focus(), 40);

  return {
    getValue() {
      if (selectedStudent) {
        return {
          studentId: selectedStudent.id,
          studentName: selectedStudent.name,
          isRegular: isRegularStudent(selectedStudent, curLessonId),
          student: selectedStudent,
        };
      }
      const guestName = guestInputEl ? guestInputEl.value.trim() : "";
      if (guestName) {
        const exact = activeAll.find((s) => s.name === guestName);
        return {
          studentId: exact ? exact.id : "",
          studentName: guestName,
          isRegular: exact ? isRegularStudent(exact, curLessonId) : false,
          student: exact || null,
        };
      }
      return { studentId: "", studentName: "", isRegular: false, student: null };
    },
  };
}

/* ===================== Booking Modal ===================== */
export function openBookingModal(slotTime, preselectStudentId = "") {
  const coach = isCoach();
  const end1 = fmtClock(toMin(slotTime) + 15);
  const end2 = fmtClock(toMin(slotTime) + 30);
  const can2 = !checkOverlap(state.bookings, slotTime, 2);
  let selTimes = 1;
  let actionMode = "book";

  openModal(
    `${coach ? "대리 예약 / 결강 막기" : "레슨 예약 신청"} (${state.selectedDate} · ${slotTime})`,
    `
      ${coach ? `
        <div class="seg-2">
          <button class="seg-opt active" id="bkModeBook" type="button">수강생 대리 예약</button>
          <button class="seg-opt" id="bkModeBlock" type="button">🚫 이 시간 강사 결강</button>
        </div>
      ` : ""}
      <div class="field">
        <label>레슨 타임 선택</label>
        <div class="seg-2">
          <button class="seg-opt active" id="bkT1" type="button">1타임 · 15분 (${slotTime}~${end1})</button>
          <button class="seg-opt" id="bkT2" type="button" ${can2 ? "" : "disabled"}>2타임 · 30분 (${slotTime}~${end2})</button>
        </div>
        ${can2 ? "" : `<span class="field-hint" style="color:var(--rose);">다음 칸(${end1})이 이미 차 있거나 운영 종료 후라 15분만 가능합니다.</span>`}
      </div>

      <div id="bkStudentFields" class="stack-12">
        ${coach
          ? renderStudentPickerHtml("bkSp", { label: "수강생 선택 (검색 가능) *", allowManualGuest: true })
          : `
            <div class="detail-box">
              <div>신청자: <strong>${esc(state.currentUser.name)}님</strong></div>
              <div class="field-hint">완료·결석·결강 내역은 내 월간 달력에 자동 기록됩니다.</div>
            </div>
          `}
        <div class="field">
          <label for="bkMemoInput">요청 메모 (선택)</label>
          <input class="input" id="bkMemoInput" type="text" placeholder="예: 백핸드 쇼트 교정, 5분 늦을 수 있음" maxlength="60" />
        </div>
        ${coach ? `<label class="checkbox-row"><input id="bkLateChk" type="checkbox" /> 지각 표시 상태로 등록</label>` : ""}
      </div>

      <div id="bkBlockFields" class="hidden stack-12">
        <div class="field">
          <label for="bkBlockReason">결강 사유</label>
          <input class="input" id="bkBlockReason" type="text" placeholder="예: 개인 일정, 외부 회의" maxlength="50" />
        </div>
        <span class="field-hint">이 시간에 수강생이 예약할 수 없도록 막고 달력에 강사 결강으로 기록합니다.</span>
      </div>
    `,
    `
      <button class="btn" id="bkCancelBtn" type="button">취소</button>
      <button class="btn ${coach ? "btn-indigo" : "btn-primary"}" id="bkSaveBtn" type="button">예약 확정</button>
    `
  );

  const t1 = document.getElementById("bkT1");
  const t2 = document.getElementById("bkT2");
  const setTimesUI = (val) => {
    if (val === 2 && !can2) return;
    selTimes = val;
    t1.classList.toggle("active", val === 1);
    t2.classList.toggle("active", val === 2);
  };
  t1.onclick = () => setTimesUI(1);
  t2.onclick = () => setTimesUI(2);

  let picker = null;
  if (coach) {
    picker = mountStudentPicker("bkSp", {
      initialStudentId: preselectStudentId,
      onSelect: (st) => {
        if (!st) return;
        const rules = getStudentRegularSchedules(st, state.currentLessonId);
        if (rules.length > 0 && rules[0].times === 2 && can2) setTimesUI(2);
      },
      onRequestNewStudent: () => {
        openStudentFormModal(null, {
          onSaved: (created) => openBookingModal(slotTime, created?.id || ""),
        });
      },
    });
  }

  const mBook = document.getElementById("bkModeBook");
  const mBlock = document.getElementById("bkModeBlock");
  const saveBtn = document.getElementById("bkSaveBtn");
  if (mBook && mBlock) {
    mBook.onclick = () => {
      actionMode = "book";
      mBook.classList.add("active"); mBlock.classList.remove("active-cancel");
      document.getElementById("bkStudentFields").classList.remove("hidden");
      document.getElementById("bkBlockFields").classList.add("hidden");
      saveBtn.className = "btn btn-indigo"; saveBtn.textContent = "예약 확정";
    };
    mBlock.onclick = () => {
      actionMode = "cancel_block";
      mBlock.classList.add("active-cancel"); mBook.classList.remove("active");
      document.getElementById("bkStudentFields").classList.add("hidden");
      document.getElementById("bkBlockFields").classList.remove("hidden");
      saveBtn.className = "btn btn-violet"; saveBtn.textContent = "결강 차단 적용";
    };
  }

  document.getElementById("bkCancelBtn").onclick = closeModal;
  saveBtn.onclick = async () => {
    try {
      if (actionMode === "cancel_block") {
        const reason = document.getElementById("bkBlockReason").value.trim() || "강사 사정 결강";
        await blockEmptySlotAsCancel(slotTime, selTimes, reason);
        closeModal();
        return;
      }

      let sName = state.currentUser.name;
      let sId = state.currentUser.id;
      let isRegular = isRegularStudent(state.currentUser, state.currentLessonId);
      if (coach && picker) {
        const picked = picker.getValue();
        if (!picked.studentName) {
          toast("목록에서 수강생을 선택해 주세요.", "error");
          return;
        }
        sName = picked.studentName;
        sId = picked.studentId;
        isRegular = picked.isRegular;
      }
      const memo = document.getElementById("bkMemoInput").value.trim();
      const isLate = coach ? Boolean(document.getElementById("bkLateChk")?.checked) : false;

      await createBooking({ slotTime, times: selTimes, studentId: sId, studentName: sName, memo, isLate, isRegular });
      closeModal();
    } catch (err) {
      toast(err.message, "error");
    }
  };
}

/* ===================== Absent & Cancel Modals ===================== */
export function openAbsentModal(slotTime) {
  const b = state.bookings[slotTime];
  if (!b) return;
  const coach = isCoach();
  const presets = coach
    ? ["개인 사정", "업무/야근", "컨디션/부상", "무단 결석"]
    : ["개인 사정", "업무/야근", "컨디션/몸살", "가족 일정"];

  openModal(
    `수강생 결석 처리 (${b.startTime} · ${b.studentName})`,
    `
      <div class="detail-box absent">
        <strong>결석 내용은 월간 달력에 기록됩니다.</strong>
        <span class="field-hint">다음 타임 수강생에게는 지연이 발생하지 않습니다.</span>
      </div>
      <div class="field">
        <label for="absReasonInput">결석 사유</label>
        <input class="input" id="absReasonInput" type="text" placeholder="사유 입력 (선택)" maxlength="50" />
        <div class="inline-wrap" style="margin-top:4px;">
          ${presets.map((p) => `<button class="chip" data-abspreset="${esc(p)}" type="button">${esc(p)}</button>`).join("")}
        </div>
      </div>
      <label class="checkbox-row">
        <input id="absClearSlotChk" type="checkbox" ${coach ? "" : "checked"} />
        결석 기록 후 이 시간을 비워서 다른 수강생이 신청하게 하기
      </label>
      <span class="field-hint" style="margin-top:-6px;">체크를 해제하면 시간표에 '${esc(b.studentName)} [결석]' 표시가 남습니다.</span>
    `,
    `
      <button class="btn" id="absCancelBtn" type="button">닫기</button>
      <button class="btn btn-rose" id="absConfirmBtn" type="button">결석 확정</button>
    `
  );

  document.querySelectorAll("[data-abspreset]").forEach((btn) => {
    btn.onclick = () => { document.getElementById("absReasonInput").value = btn.dataset.abspreset; };
  });
  document.getElementById("absCancelBtn").onclick = closeModal;
  document.getElementById("absConfirmBtn").onclick = async () => {
    const reason = document.getElementById("absReasonInput").value.trim() || "개인 사정";
    const clearSlot = Boolean(document.getElementById("absClearSlotChk").checked);
    closeModal();
    await markBookingAbsent(slotTime, reason, clearSlot);
  };
}

export function openSlotCancelModal(slotTime) {
  const b = state.bookings[slotTime];
  if (!b || !isCoach()) return;
  const presets = ["개인 사정", "대회/출장", "체육관 휴관", "건강/컨디션"];
  openModal(
    `강사 결강 처리 (${b.startTime} · ${b.studentName})`,
    `
      <div class="detail-box cancel">
        <strong>이 예약은 강사 결강으로 처리되며 월간 달력에 기록됩니다.</strong>
        <span class="field-hint">수강생 화면과 달력에도 결강 사유가 공유됩니다.</span>
      </div>
      <div class="field">
        <label for="scReasonInput">결강 사유</label>
        <input class="input" id="scReasonInput" type="text" placeholder="예: 대회 출전, 개인 사정" maxlength="50" />
        <div class="inline-wrap" style="margin-top:4px;">
          ${presets.map((p) => `<button class="chip" data-scpreset="${esc(p)}" type="button">${esc(p)}</button>`).join("")}
        </div>
      </div>
    `,
    `
      <button class="btn" id="scCancelBtn" type="button">닫기</button>
      <button class="btn btn-violet" id="scConfirmBtn" type="button">결강 확정</button>
    `
  );
  document.querySelectorAll("[data-scpreset]").forEach((btn) => {
    btn.onclick = () => { document.getElementById("scReasonInput").value = btn.dataset.scpreset; };
  });
  document.getElementById("scCancelBtn").onclick = closeModal;
  document.getElementById("scConfirmBtn").onclick = async () => {
    const reason = document.getElementById("scReasonInput").value.trim() || "강사 개인 사정";
    closeModal();
    await markSlotCancelled(slotTime, reason);
  };
}

export function openCancelManageModal() {
  if (!isCoach()) return;
  if (isDayCancelled()) {
    if (confirm(`${state.selectedDate} 전체 결강(휴강)을 해제하고 정상 운영으로 복구할까요?`)) {
      clearFullDayCancel(state.selectedDate);
    }
    return;
  }

  const lesson = getCurrentLesson();
  const sh = Number(lesson?.startHour ?? 18);
  const eh = Number(lesson?.endHour ?? 22);
  const startOpts = [];
  for (let h = sh; h < eh; h++) {
    for (const mm of [0, 15, 30, 45]) {
      startOpts.push(`<option value="${pad(h)}:${pad(mm)}">${pad(h)}:${pad(mm)}</option>`);
    }
  }
  const bookedCnt = Object.values(state.bookings || {}).filter((b) => b && b.status === "booked").length;
  let scope = "day";

  openModal(
    `강사 결강(휴강) 설정 (${state.selectedDate})`,
    `
      <div class="seg-2">
        <button class="seg-opt active-cancel" id="cxlScopeDay" type="button">종일 결강 (전체 휴강)</button>
        <button class="seg-opt" id="cxlScopeSlot" type="button">특정 시간만 결강</button>
      </div>
      <div id="cxlDayOpts" class="stack-12">
        <div class="detail-box cancel">
          <span>이 날짜의 신규 예약이 차단되고, 수강생 화면과 달력에 <strong>강사 결강</strong>으로 공지됩니다.</span>
        </div>
        ${bookedCnt > 0 ? `<label class="checkbox-row"><input id="cxlAffectBookedChk" type="checkbox" checked /> 기존 대기 예약 ${bookedCnt}건도 모두 결강 처리하기</label>` : ""}
      </div>
      <div id="cxlSlotOpts" class="hidden stack-12">
        <div class="field-row">
          <div class="field"><label for="cxlStartSel">시작 시간</label><select class="select" id="cxlStartSel">${startOpts.join("")}</select></div>
          <div class="field"><label for="cxlDurSel">결강 길이</label><select class="select" id="cxlDurSel"><option value="1">1타임 (15분)</option><option value="2">2타임 (30분)</option></select></div>
        </div>
      </div>
      <div class="field">
        <label for="cxlReasonInput">결강 사유</label>
        <input class="input" id="cxlReasonInput" type="text" placeholder="예: 대회 출전, 개인 사정, 체육관 휴관" maxlength="50" />
        <div class="inline-wrap" style="margin-top:4px;">
          ${["개인 사정", "대회/출장", "체육관 휴관", "건강/컨디션"].map((p) => `<button class="chip" data-cxlpreset="${esc(p)}" type="button">${esc(p)}</button>`).join("")}
        </div>
      </div>
    `,
    `
      <button class="btn" id="cxlCancelBtn" type="button">닫기</button>
      <button class="btn btn-violet" id="cxlApplyBtn" type="button">결강 적용</button>
    `
  );

  const dBtn = document.getElementById("cxlScopeDay");
  const sBtn = document.getElementById("cxlScopeSlot");
  dBtn.onclick = () => {
    scope = "day"; dBtn.classList.add("active-cancel"); sBtn.classList.remove("active-cancel");
    document.getElementById("cxlDayOpts").classList.remove("hidden");
    document.getElementById("cxlSlotOpts").classList.add("hidden");
  };
  sBtn.onclick = () => {
    scope = "slot"; sBtn.classList.add("active-cancel"); dBtn.classList.remove("active-cancel");
    document.getElementById("cxlSlotOpts").classList.remove("hidden");
    document.getElementById("cxlDayOpts").classList.add("hidden");
  };
  document.querySelectorAll("[data-cxlpreset]").forEach((btn) => {
    btn.onclick = () => { document.getElementById("cxlReasonInput").value = btn.dataset.cxlpreset; };
  });
  document.getElementById("cxlCancelBtn").onclick = closeModal;
  document.getElementById("cxlApplyBtn").onclick = async () => {
    const reason = document.getElementById("cxlReasonInput").value.trim() || "강사 개인 사정";
    try {
      if (scope === "day") {
        const affect = Boolean(document.getElementById("cxlAffectBookedChk")?.checked ?? true);
        closeModal();
        await setFullDayCancel(state.selectedDate, reason, affect);
      } else {
        const st = document.getElementById("cxlStartSel").value;
        const times = Number(document.getElementById("cxlDurSel").value) === 2 ? 2 : 1;
        await blockEmptySlotAsCancel(st, times, reason);
        closeModal();
      }
    } catch (err) {
      toast(err.message, "error");
    }
  };
}

/* ===================== Booking Detail Modal ===================== */
export function openDetailModal(slotTime) {
  const b = state.bookings[slotTime];
  if (!b) return;
  const coach = isCoach();
  const mine = !coach && isMyBooking(b);
  const lesson = getCurrentLesson();
  const { map: infoMap } = computeDelayInfo(state.bookings, getCurrentTimer(), state.selectedDate);
  const info = infoMap[slotTime];
  const dur = (Number(b.times) === 2 ? 2 : 1) * 15;
  const endHM = fmtClock(toMin(b.startTime) + dur);

  const others = Object.values(state.bookings || {})
    .filter((x) => x && x.status === "booked" && x.startTime !== b.startTime)
    .sort((a, c) => toMin(a.startTime) - toMin(c.startTime));

  const emptyOpts = [];
  for (let h = Number(lesson?.startHour ?? 18); h < Number(lesson?.endHour ?? 22); h++) {
    for (const mm of [0, 15, 30, 45]) {
      const k = `${pad(h)}:${pad(mm)}`;
      if (k === b.startTime) continue;
      if (!checkOverlap(state.bookings, k, Number(b.times) === 2 ? 2 : 1, b.startTime)) {
        emptyOpts.push(`<option value="${k}">${k} ~ ${fmtClock(toMin(k) + dur)}</option>`);
      }
    }
  }

  const statusMeta = {
    booked: { label: "예약 대기", cls: "badge-teal", box: "" },
    active: { label: "진행 중", cls: "badge-indigo", box: "" },
    done: { label: "완료", cls: "badge-slate", box: "" },
    absent: { label: "수강생 결석", cls: "badge-rose", box: "absent" },
    cancelled: { label: "강사 결강", cls: "badge-violet", box: "cancel" },
  }[b.status] || { label: b.status, cls: "badge-slate", box: "" };

  const instControls = coach
    ? `
      <hr class="section-sep" />
      <div class="inline-wrap">
        ${b.status === "booked" ? `<button class="btn btn-indigo btn-sm" id="dtStartBtn" type="button">▶ 지금 시작</button>` : ""}
        ${b.status === "booked" ? `<button class="btn btn-amber btn-sm" id="dtLateBtn" type="button">${b.isLate ? "지각 해제" : "지각 표시"}</button>` : ""}
        ${b.status === "booked" ? `<button class="btn btn-sky btn-sm" id="dtPushBtn" type="button">지각·뒤로</button>` : ""}
        ${b.status === "booked" ? `<button class="btn btn-rose btn-sm" id="dtAbsentBtn" type="button">❌ 결석</button>` : ""}
        ${b.status === "booked" ? `<button class="btn btn-violet-soft btn-sm" id="dtCancelSlotBtn" type="button">🚫 강사 결강</button>` : ""}
        ${b.status === "booked" ? `<button class="btn btn-sm" id="dtDoneBtn" type="button">✓ 완료 기록</button>` : ""}
        ${["active", "absent", "cancelled"].includes(b.status) ? `<button class="btn btn-amber btn-sm" id="dtRecoverBtn" type="button">${b.isSlotBlock ? "결강 차단 해제" : "예약 대기로 복구"}</button>` : ""}
      </div>
      ${b.status === "booked" ? `
        <div class="field-row">
          <div class="field">
            <label>빈 시간으로 이동</label>
            <div class="inline-row">
              <select class="select" id="dtMoveSel" style="height:36px;">${emptyOpts.length ? emptyOpts.join("") : `<option value="">빈 칸 없음</option>`}</select>
              <button class="btn btn-sm" id="dtMoveBtn" type="button" ${emptyOpts.length ? "" : "disabled"}>이동</button>
            </div>
          </div>
          <div class="field">
            <label>다른 예약과 블록 교체</label>
            <div class="inline-row">
              <select class="select" id="dtSwapSel" style="height:36px;">${others.length ? others.map((x) => `<option value="${x.startTime}">${x.startTime} ${esc(x.studentName)} (${x.times}타임)</option>`).join("") : `<option value="">대상 없음</option>`}</select>
              <button class="btn btn-sm" id="dtSwapBtn" type="button" ${others.length ? "" : "disabled"}>교체</button>
            </div>
          </div>
        </div>
        <span class="field-hint">1타임(15분)과 2타임(30분) 교체 시 각자의 레슨 길이가 유지됩니다.</span>
      ` : ""}
    `
    : "";

  openModal(
    `예약 상세 (${b.startTime}~${endHM})`,
    `
      <div class="detail-box ${statusMeta.box}">
        <div class="toolbar">
          <strong style="font-size:17px;">${esc(b.studentName)}</strong>
          <div class="inline-row">${b.isRegular ? `<span class="badge badge-regular">정기레슨</span>` : `<span class="badge badge-slate">일반레슨</span>`}<span class="badge ${statusMeta.cls}">${statusMeta.label} · ${b.times}타임</span></div>
        </div>
        <div class="tabular">예약 시간: <strong>${b.startTime} ~ ${endHM}</strong></div>
        ${b.status === "booked" && info ? `<div class="tabular">예상 시작: <strong>${fmtClock(info.expStart)} ~ ${fmtClock(info.expEnd)}</strong> ${info.delayMin > 0 ? `<span class="badge badge-amber">+${info.delayMin}분 지연</span>` : `<span class="badge badge-emerald">정시 예정</span>`}</div>` : ""}
        ${b.status === "absent" ? `<div>결석 사유: <strong>${esc(b.absentReason || "사유 미입력")}</strong></div>` : ""}
        ${b.status === "cancelled" ? `<div>결강 사유: <strong>${esc(b.cancelReason || "강사 사정")}</strong></div>` : ""}
        ${b.actualStartStr ? `<div class="tabular">실제 진행: ${esc(b.actualStartStr)}${b.actualEndStr ? ` ~ ${esc(b.actualEndStr)}` : ""}</div>` : ""}
        ${b.isLate && b.status === "booked" ? `<div><span class="badge badge-rose">지각 표시됨</span></div>` : ""}
        ${b.memo ? `<div>메모: ${esc(b.memo)}</div>` : ""}
      </div>
      ${instControls}
    `,
    `
      ${mine && b.status === "booked" ? `<button class="btn btn-rose" id="dtSelfAbsent" type="button">결석 신청</button>` : ""}
      ${mine && b.status === "booked" ? `<button class="btn" id="dtSelfCancel" type="button">단순 취소</button>` : ""}
      ${coach && b.status !== "active" ? `<button class="btn btn-rose" id="dtDeleteBtn" type="button">${b.status === "absent" ? "칸 비우기(기록유지)" : "예약 삭제"}</button>` : ""}
      <button class="btn" id="dtCloseBtn" type="button">닫기</button>
    `
  );

  document.getElementById("dtCloseBtn").onclick = closeModal;
  document.getElementById("dtSelfAbsent")?.addEventListener("click", () => { closeModal(); openAbsentModal(slotTime); });
  document.getElementById("dtSelfCancel")?.addEventListener("click", async () => { closeModal(); await cancelOwnBooking(slotTime); });

  if (coach) {
    document.getElementById("dtStartBtn")?.addEventListener("click", async () => {
      closeModal();
      await startLessonTimer({ studentId: b.studentId, studentName: b.studentName, times: b.times, booking: b, dateStr: state.selectedDate });
    });
    document.getElementById("dtLateBtn")?.addEventListener("click", async () => {
      await mutateDayBookings(state.currentLessonId, state.selectedDate, (m) => {
        if (m[slotTime]) m[slotTime].isLate = !m[slotTime].isLate;
        return m;
      });
      toast(b.isLate ? "지각 표시 해제됨" : "지각 표시됨", "info");
      closeModal();
    });
    document.getElementById("dtPushBtn")?.addEventListener("click", async () => { closeModal(); await pushBookingBackAsLate(slotTime); });
    document.getElementById("dtAbsentBtn")?.addEventListener("click", () => { closeModal(); openAbsentModal(slotTime); });
    document.getElementById("dtCancelSlotBtn")?.addEventListener("click", () => { closeModal(); openSlotCancelModal(slotTime); });
    document.getElementById("dtDoneBtn")?.addEventListener("click", async () => {
      const endStr = fmtHMS(new Date());
      await mutateDayBookings(state.currentLessonId, state.selectedDate, (m) => {
        if (m[slotTime]) { m[slotTime].status = "done"; m[slotTime].actualEndStr = endStr; }
        return m;
      });
      await recordLog({
        recordType: "lesson", date: state.selectedDate, startTime: b.startTime,
        actualStartStr: b.actualStartStr || b.startTime + ":00", actualEndStr: endStr,
        times: b.times, actualMin: dur, studentId: b.studentId, studentName: b.studentName,
        isLate: b.isLate, memo: b.memo,
      });
      toast("완료 처리 및 달력 기록됨", "success");
      closeModal();
    });
    document.getElementById("dtRecoverBtn")?.addEventListener("click", async () => { closeModal(); await restoreBookingToBooked(slotTime); });
    document.getElementById("dtMoveBtn")?.addEventListener("click", async () => {
      const target = document.getElementById("dtMoveSel").value;
      if (!target) return;
      try {
        await mutateDayBookings(state.currentLessonId, state.selectedDate, (m) => {
          const cur = m[slotTime]; if (!cur) return m;
          const err = checkOverlap(m, target, Number(cur.times) === 2 ? 2 : 1, slotTime);
          if (err) throw new Error(err);
          delete m[slotTime];
          m[target] = { ...cur, startTime: target };
          return m;
        });
        toast(`${target}으로 이동됨`, "success");
        closeModal();
      } catch (err) { toast(err.message, "error"); }
    });
    document.getElementById("dtSwapBtn")?.addEventListener("click", async () => {
      const other = document.getElementById("dtSwapSel").value;
      if (!other) return;
      try {
        await mutateDayBookings(state.currentLessonId, state.selectedDate, (m) => swapTwoBookings(m, slotTime, other, false));
        toast("시간 블록 교체가 완료되었습니다", "success");
        closeModal();
      } catch (err) { toast(err.message, "error"); }
    });
    document.getElementById("dtDeleteBtn")?.addEventListener("click", async () => {
      const msg = b.status === "absent"
        ? `${b.studentName}님 칸을 비울까요? (달력의 결석 기록은 유지됩니다)`
        : `${b.studentName}님 예약을 삭제할까요?`;
      if (!confirm(msg)) return;
      await mutateDayBookings(state.currentLessonId, state.selectedDate, (m) => { delete m[slotTime]; return m; });
      toast("시간표에서 삭제되었습니다", "info");
      closeModal();
    });
  }
}

/* ===================== Walk-in, Delay Notice, Manual Log ===================== */
export function openWalkinModal(times = 1, preselectStudentId = "") {
  let selTimes = Number(times) === 2 ? 2 : 1;

  openModal(
    `레슨 시작 · 수강생 선택`,
    `
      <div class="field">
        <label>레슨 시간</label>
        <div class="seg-2">
          <button class="seg-opt ${selTimes === 1 ? "active" : ""}" id="wiT1" type="button">1타임 · 15분</button>
          <button class="seg-opt ${selTimes === 2 ? "active" : ""}" id="wiT2" type="button">2타임 · 30분</button>
        </div>
      </div>
      ${renderStudentPickerHtml("wiSp", { label: "사전 등록 수강생 선택 (검색 가능) *", allowManualGuest: true })}
      <span class="field-hint">수강생을 선택하고 [▶ 레슨 시작]을 누르세요. (목록에서 더블클릭해도 바로 시작됩니다)</span>
    `,
    `
      <button class="btn" id="wiCancel" type="button">취소</button>
      <button class="btn btn-indigo" id="wiGo" type="button">▶ 레슨 시작 (${selTimes * 15}분)</button>
    `
  );

  const wiT1 = document.getElementById("wiT1");
  const wiT2 = document.getElementById("wiT2");
  const wiGoBtn = document.getElementById("wiGo");
  const syncTimes = (v) => {
    selTimes = v;
    wiT1.classList.toggle("active", v === 1);
    wiT2.classList.toggle("active", v === 2);
    wiGoBtn.textContent = `▶ 레슨 시작 (${selTimes * 15}분)`;
  };
  wiT1.onclick = () => syncTimes(1);
  wiT2.onclick = () => syncTimes(2);

  const startPicked = async (picked) => {
    if (!picked || !picked.studentName) {
      toast("레슨을 시작할 수강생을 목록에서 선택해 주세요.", "error");
      return;
    }
    closeModal();
    await startLessonTimer({
      studentId: picked.studentId || "",
      studentName: picked.studentName,
      times: selTimes,
    });
  };

  const picker = mountStudentPicker("wiSp", {
    initialStudentId: preselectStudentId,
    onRequestNewStudent: () => {
      openStudentFormModal(null, {
        onSaved: (created) => openWalkinModal(selTimes, created?.id || ""),
      });
    },
    onDoublePick: (st) => {
      startPicked({ studentId: st.id, studentName: st.name });
    },
  });

  document.getElementById("wiCancel").onclick = closeModal;
  wiGoBtn.onclick = () => startPicked(picker.getValue());
}

export function openDelayNoticeModal() {
  const lesson = getCurrentLesson();
  openModal(
    "지연 안내 공지 방송",
    `
      <div class="field">
        <label for="dnInput">수강생 화면 상단에 표시할 안내 문구</label>
        <input class="input" id="dnInput" type="text" value="${esc(lesson?.delayNotice || "")}" maxlength="60" placeholder="예: 앞 타임 연장 중이라 약 5분 늦어집니다" />
      </div>
      <div class="inline-wrap">
        <button class="chip" data-preset="앞 타임 연장 중으로 약 5분 지연됩니다." type="button">앞 타임 5분 지연</button>
        <button class="chip" data-preset="잠시 휴식 후 10분 뒤 재개합니다." type="button">10분 휴식 안내</button>
        <button class="chip" data-preset="지각 수강생 순서 조정 중입니다." type="button">순서 조정 중</button>
      </div>
    `,
    `
      <button class="btn btn-rose" id="dnClearBtn" type="button">공지 내리기</button>
      <button class="btn btn-indigo" id="dnSaveBtn" type="button">실시간 공지 띄우기</button>
    `
  );
  document.querySelectorAll("[data-preset]").forEach((b) => {
    b.onclick = () => { document.getElementById("dnInput").value = b.dataset.preset; };
  });
  document.getElementById("dnClearBtn").onclick = async () => {
    await updateCurrentLessonMeta({ delayNotice: "", delayNoticeAt: 0 });
    toast("지연 공지를 내렸습니다", "info");
    closeModal();
  };
  document.getElementById("dnSaveBtn").onclick = async () => {
    const txt = document.getElementById("dnInput").value.trim();
    await updateCurrentLessonMeta({ delayNotice: txt, delayNoticeAt: Date.now() });
    toast("모든 수강생 화면에 실시간 공지됨", "success");
    closeModal();
  };
}

export function openManualLogModal(preselectStudentId = "") {
  const lesson = getCurrentLesson();
  let rType = "lesson";
  openModal(
    "수동 달력 기록 추가",
    `
      <div class="field">
        <label>기록 구분</label>
        <div class="seg-3">
          <button class="seg-opt active" id="mlTypeLesson" type="button">✓ 출석(완료)</button>
          <button class="seg-opt" id="mlTypeAbsent" type="button">❌ 수강생 결석</button>
          <button class="seg-opt" id="mlTypeCancel" type="button">🚫 강사 결강</button>
        </div>
      </div>
      <div class="field-row">
        <div class="field"><label>날짜</label><input class="input" id="mlDate" type="date" value="${state.calSelectedDate}" /></div>
        <div class="field"><label>시각</label><input class="input" id="mlTime" type="time" value="${pad(lesson?.startHour ?? 18)}:00" /></div>
      </div>
      <div class="field hidden" id="mlCancelScopeWrap">
        <label>결강 범위</label>
        <select class="select" id="mlCancelScope">
          <option value="day">종일 결강 (전체 휴강)</option>
          <option value="slot">특정 시간 부분 결강</option>
        </select>
      </div>
      <div id="mlStudentPickerWrap">
        ${renderStudentPickerHtml("mlSp", { label: "수강생 선택 (검색 가능) *", allowManualGuest: true })}
      </div>
      <div class="field-row">
        <div class="field" id="mlTimesWrap">
          <label>타임</label>
          <select class="select" id="mlTimes"><option value="1">1타임 (15분)</option><option value="2">2타임 (30분)</option></select>
        </div>
        <div class="field">
          <label id="mlReasonLabel">메모 (선택)</label>
          <input class="input" id="mlMemo" type="text" placeholder="사유 또는 메모 입력" maxlength="60" />
        </div>
      </div>
      <label class="checkbox-row" id="mlLateWrap"><input id="mlLate" type="checkbox" /> 지각 여부</label>
    `,
    `
      <button class="btn" id="mlCancel" type="button">취소</button>
      <button class="btn btn-indigo" id="mlSave" type="button">달력에 저장</button>
    `
  );

  const picker = mountStudentPicker("mlSp", {
    initialStudentId: preselectStudentId,
    onRequestNewStudent: () => {
      openStudentFormModal(null, {
        onSaved: (created) => openManualLogModal(created?.id || ""),
      });
    },
  });

  const syncUI = () => {
    const isDayCxl = rType === "cancel" && document.getElementById("mlCancelScope").value === "day";
    document.getElementById("mlTypeLesson").className = `seg-opt ${rType === "lesson" ? "active" : ""}`;
    document.getElementById("mlTypeAbsent").className = `seg-opt ${rType === "absent" ? "active-absent" : ""}`;
    document.getElementById("mlTypeCancel").className = `seg-opt ${rType === "cancel" ? "active-cancel" : ""}`;
    document.getElementById("mlLateWrap").classList.toggle("hidden", rType !== "lesson");
    document.getElementById("mlCancelScopeWrap").classList.toggle("hidden", rType !== "cancel");
    document.getElementById("mlStudentPickerWrap").classList.toggle("hidden", isDayCxl);
    document.getElementById("mlTimesWrap").classList.toggle("hidden", isDayCxl);
    document.getElementById("mlReasonLabel").textContent = rType === "lesson" ? "메모 (선택)" : "사유";
  };
  document.getElementById("mlTypeLesson").onclick = () => { rType = "lesson"; syncUI(); };
  document.getElementById("mlTypeAbsent").onclick = () => { rType = "absent"; syncUI(); };
  document.getElementById("mlTypeCancel").onclick = () => { rType = "cancel"; syncUI(); };
  document.getElementById("mlCancelScope").onchange = syncUI;
  document.getElementById("mlCancel").onclick = closeModal;

  document.getElementById("mlSave").onclick = async () => {
    const d = document.getElementById("mlDate").value || state.calSelectedDate;
    const tm = document.getElementById("mlTime").value || "18:00";
    const times = Number(document.getElementById("mlTimes").value) === 2 ? 2 : 1;
    const memoOrReason = document.getElementById("mlMemo").value.trim();
    const picked = picker.getValue();

    if (rType === "cancel") {
      const scope = document.getElementById("mlCancelScope").value;
      await recordLog({
        id: scope === "day" ? `cancel_day_${d}` : undefined,
        recordType: "cancel",
        cancelScope: scope,
        date: d,
        startTime: scope === "day" ? `${pad(lesson?.startHour ?? 18)}:00~${pad(lesson?.endHour ?? 22)}:00` : tm,
        times: scope === "day" ? 0 : times,
        studentId: scope === "day" ? "" : picked.studentId || "",
        studentName: scope === "day" ? "전체 결강(휴강)" : picked.studentName || "강사 결강",
        reason: memoOrReason || "강사 개인 사정",
      });
      toast("결강 기록이 달력에 저장되었습니다", "violet");
      closeModal();
      return;
    }

    if (!picked.studentName) { toast("목록에서 수강생을 선택해 주세요.", "error"); return; }
    await recordLog({
      recordType: rType,
      date: d,
      startTime: tm,
      actualStartStr: rType === "lesson" ? tm + ":00" : "",
      actualEndStr: rType === "lesson" ? fmtClock(toMin(tm) + times * 15).slice(0, 5) + ":00" : "",
      times,
      actualMin: rType === "lesson" ? times * 15 : 0,
      studentId: picked.studentId || "",
      studentName: picked.studentName,
      isLate: rType === "lesson" ? document.getElementById("mlLate").checked : false,
      reason: rType === "absent" ? memoOrReason || "개인 사정" : "",
      memo: rType === "lesson" ? memoOrReason : "",
    });
    toast(rType === "absent" ? "결석 기록 저장됨" : "완료 기록 저장됨", "success");
    closeModal();
  };
}

/* ===================== Weekly Regular Schedule Bulk Fill Modal ===================== */
export function openRegularBulkModal() {
  if (!isCoach()) return;
  const lesson = getCurrentLesson();
  const thisWeek = getWeekDatesFrom(state.selectedDate, 0);
  const nextWeek = getWeekDatesFrom(state.selectedDate, 1);

  const byDow = {};
  for (const d of WEEKDAY_ORDER) byDow[d] = [];
  let totalRules = 0;

  for (const s of state.students || []) {
    if (!s || s.status === "paused") continue;
    for (const r of getStudentRegularSchedules(s, state.currentLessonId)) {
      totalRules++;
      for (const d of r.days) {
        if (byDow[d]) byDow[d].push({ name: s.name, startTime: r.startTime, times: r.times });
      }
    }
  }
  for (const d of WEEKDAY_ORDER) {
    byDow[d].sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
  }

  const previewRows = WEEKDAY_ORDER.map((d) => {
    const list = byDow[d];
    if (list.length === 0) return "";
    const items = list.map((x) => `${x.startTime} ${esc(x.name)}(${x.times}T)`).join(", ");
    return `<div class="reg-preview-row"><span class="badge badge-indigo">${dayKo[d]}요일</span><span class="tabular">${items}</span></div>`;
  })
    .filter(Boolean)
    .join("");

  const selectedDayCount = getRegularCandidatesForDate(state.selectedDate).length;

  openModal(
    `📅 정기레슨 주간 일괄 생성 (${lesson?.title || "현재 레슨"})`,
    `
      <div class="detail-box">
        <strong>고정 요일·시간이 등록된 정기레슨 수강생만 빈 칸에 자동 채워집니다.</strong>
        <span class="field-hint">이미 예약·완료된 시간과 강사 결강일은 덮어쓰지 않고 자동으로 건너뜁니다.</span>
      </div>

      <div class="field">
        <label>이 레슨의 등록된 정기 스케줄 현황 (${totalRules}개 규칙)</label>
        <div class="reg-preview-box">
          ${previewRows || `<div class="field-hint" style="text-align:center; padding:10px 0;">등록된 정기레슨이 없습니다. [👥 수강생 관리]에서 고정 요일·시간을 먼저 등록해 주세요.</div>`}
        </div>
      </div>

      <div class="stack-10">
        <button class="btn btn-emerald-solid btn-block" id="rbFillDayBtn" type="button" ${totalRules === 0 ? "disabled" : ""}>
          📌 선택 날짜만 채우기 (${state.selectedDate} · ${getDayKo(state.selectedDate)}요일 / ${selectedDayCount}건)
        </button>
        <button class="btn btn-indigo btn-block" id="rbFillThisWeekBtn" type="button" ${totalRules === 0 ? "disabled" : ""}>
          📅 이번 주 전체 일괄 채우기 (${thisWeek[0].slice(5)} 월 ~ ${thisWeek[6].slice(5)} 일)
        </button>
        <button class="btn btn-sky btn-block" id="rbFillNextWeekBtn" type="button" ${totalRules === 0 ? "disabled" : ""}>
          ⏭️ 다음 주 전체 일괄 채우기 (${nextWeek[0].slice(5)} 월 ~ ${nextWeek[6].slice(5)} 일)
        </button>
      </div>
    `,
    `<button class="btn" id="rbCloseBtn" type="button">닫기</button>`
  );

  document.getElementById("rbCloseBtn").onclick = closeModal;
  document.getElementById("rbFillDayBtn").onclick = async () => {
    closeModal();
    await fillRegularSchedulesForDate(state.selectedDate);
  };
  document.getElementById("rbFillThisWeekBtn").onclick = async () => {
    closeModal();
    await fillRegularSchedulesForWeek(0, state.selectedDate);
  };
  document.getElementById("rbFillNextWeekBtn").onclick = async () => {
    closeModal();
    await fillRegularSchedulesForWeek(1, state.selectedDate);
  };
}

/* ===================== Lesson (Class) Create & Edit (NO Lesson Code!) ===================== */
export function openLessonFormModal(editLesson = null) {
  if (!isCoach()) return;
  const isEdit = Boolean(editLesson);
  const sh = editLesson?.startHour ?? 18;
  const eh = editLesson?.endHour ?? 22;
  const cDay = Number(editLesson?.cycleStartDay || 1);

  openModal(
    isEdit ? `레슨 정보 편집 (${editLesson.title})` : "새 레슨 추가",
    `
      <div class="field">
        <label for="lfTitle">레슨 이름 *</label>
        <input class="input" id="lfTitle" type="text" value="${esc(editLesson?.title || "")}" placeholder="예: 오전 기본기반, 저녁 개인레슨반, 주말반" maxlength="28" />
      </div>
      <div class="field-row">
        <div class="field"><label for="lfSH">운영 시작 시간</label><select class="select" id="lfSH">${buildHourOptionsHtml(sh, 6, 22)}</select></div>
        <div class="field"><label for="lfEH">운영 종료 시간</label><select class="select" id="lfEH">${buildHourOptionsHtml(eh, 7, 24)}</select></div>
      </div>
      <div class="field">
        <label for="lfCycleDay">월 레슨 기준 시작일 (반 기본 주기)</label>
        <select class="select" id="lfCycleDay">${buildDayOfMonthOptionsHtml(cDay)}</select>
        <div class="inline-wrap" style="margin-top:4px;">
          ${[1, 5, 10, 15, 20, 25].map((d) => `<button class="chip" data-lfday="${d}" type="button">${d}일</button>`).join("")}
        </div>
        <span class="field-hint">15일로 설정하면 매월 15일~다음달 14일을 1회차로 집계합니다. 수강생별 개별 기준일도 따로 지정 가능합니다.</span>
      </div>
      <div class="field">
        <label for="lfWeekdays">진행 요일 안내 (선택)</label>
        <input class="input" id="lfWeekdays" type="text" value="${esc(editLesson?.weekdaysLabel || "월~금")}" placeholder="예: 월·수·금 / 화·목 / 주말" maxlength="20" />
      </div>
      <div class="field">
        <label for="lfDesc">레슨 설명 (선택)</label>
        <input class="input" id="lfDesc" type="text" value="${esc(editLesson?.description || "")}" placeholder="예: 1번 테이블, 초급·중급 대상" maxlength="60" />
      </div>
    `,
    `
      ${isEdit ? `<button class="btn btn-rose" id="lfDeleteBtn" type="button">레슨 삭제</button>` : ""}
      <button class="btn" id="lfCancelBtn" type="button">취소</button>
      <button class="btn btn-indigo" id="lfSaveBtn" type="button">${isEdit ? "변경 저장" : "레슨 추가"}</button>
    `
  );

  document.querySelectorAll("[data-lfday]").forEach((btn) => {
    btn.onclick = () => { document.getElementById("lfCycleDay").value = btn.dataset.lfday; };
  });
  document.getElementById("lfCancelBtn").onclick = closeModal;
  document.getElementById("lfDeleteBtn")?.addEventListener("click", async () => {
    closeModal();
    await deleteCurrentLesson();
  });
  document.getElementById("lfSaveBtn").onclick = async () => {
    const title = document.getElementById("lfTitle").value.trim();
    if (!title) { toast("레슨 이름을 입력해 주세요.", "error"); return; }
    const startHour = Number(document.getElementById("lfSH").value);
    let endHour = Number(document.getElementById("lfEH").value);
    if (endHour <= startHour) endHour = Math.min(24, startHour + 1);
    const cycleStartDay = Math.max(1, Math.min(31, Number(document.getElementById("lfCycleDay").value) || 1));
    const weekdaysLabel = document.getElementById("lfWeekdays").value.trim();
    const description = document.getElementById("lfDesc").value.trim();

    if (isEdit) {
      await updateCurrentLessonMeta({ title, startHour, endHour, cycleStartDay, weekdaysLabel, description });
      toast("레슨 정보가 저장되었습니다", "success");
    } else {
      await createNewLesson({ title, startHour, endHour, cycleStartDay, weekdaysLabel, description });
    }
    closeModal();
  };
}

/* ===================== Student Add / Edit & PIN Reset Modals ===================== */
export function openStudentFormModal(editStudent = null, { onSaved = null } = {}) {
  if (!isCoach()) return;
  const isEdit = Boolean(editStudent);
  const myLessons = getCoachLessons(state.currentCoachId);
  const curLesson = getCurrentLesson() || myLessons[0];
  const lessonNameMap = Object.fromEntries(myLessons.map((l) => [l.id, l.title]));
  const assigned = new Set(editStudent?.lessonIds || [state.currentLessonId]);

  let rules = normalizeRegularSchedules(editStudent?.regularSchedules);
  let draftDays = new Set();

  openModal(
    isEdit ? `수강생 정보 수정 (${editStudent.name})` : "새 수강생 등록",
    `
      <div class="field-row">
        <div class="field">
          <label for="sfName">수강생 이름 *</label>
          <input class="input" id="sfName" type="text" value="${esc(editStudent?.name || "")}" placeholder="예: 홍길동" maxlength="20" />
        </div>
        <div class="field">
          <label for="sfLevel">부수 / 급수 (선택)</label>
          <input class="input" id="sfLevel" type="text" value="${esc(editStudent?.level || "")}" placeholder="예: 6부, 초심" maxlength="12" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="sfPhone">연락처 (선택)</label>
          <input class="input" id="sfPhone" type="tel" value="${esc(editStudent?.phone || "")}" placeholder="예: 010-1234-5678" maxlength="16" />
        </div>
        <div class="field">
          <label for="sfQuota">회차당 약정 횟수 (0=미사용)</label>
          <input class="input tabular" id="sfQuota" type="number" min="0" max="60" value="${Number(editStudent?.monthlyQuota || 0)}" />
        </div>
      </div>

      <!-- Regular Lesson Fixed Weekday & Time Builder -->
      <div class="reg-editor-box">
        <div class="toolbar">
          <label style="font-size:13px; font-weight:800; color:var(--indigo-text);">📌 정기 레슨 고정 요일·시간 (선택)</label>
          <span class="badge ${rules.length > 0 ? "badge-regular" : "badge-slate"}" id="sfRegTypeBadge">${rules.length > 0 ? "정기레슨" : "일반레슨"}</span>
        </div>
        <span class="field-hint">고정 요일·시간을 등록하면 <strong>정기레슨</strong>으로 자동 채우기가 가능하며, 비워 두면 <strong>일반레슨</strong>으로 진행됩니다.</span>

        <div class="reg-rules-list" id="sfRegRulesList"></div>

        <div class="reg-builder">
          <div class="wd-chips" id="sfWdChips">
            ${WEEKDAY_ORDER.map((d) => `<button class="wd-chip" data-sfwd="${d}" type="button">${dayKo[d]}</button>`).join("")}
          </div>
          <div class="reg-builder-row">
            <select class="select" id="sfRegLesson" style="height:36px; font-size:12.5px;">
              ${myLessons.map((l) => `<option value="${esc(l.id)}" ${l.id === curLesson?.id ? "selected" : ""}>${esc(l.title)}</option>`).join("")}
            </select>
            <select class="select tabular" id="sfRegTime" style="height:36px; font-size:13px; max-width:105px;">
              ${buildSlotTimeOptionsHtml(curLesson?.startHour ?? 18, curLesson?.endHour ?? 22)}
            </select>
            <select class="select" id="sfRegTimes" style="height:36px; font-size:12.5px; max-width:105px;">
              <option value="1">1타임(15분)</option>
              <option value="2">2타임(30분)</option>
            </select>
            <button class="btn btn-sm btn-indigo" id="sfAddRegRuleBtn" type="button">+ 추가</button>
          </div>
        </div>
      </div>

      <div class="field">
        <label for="sfCycleDay">수강생 개별 기준 시작일 (중간 등록 시)</label>
        <select class="select" id="sfCycleDay">${buildDayOfMonthOptionsHtml(editStudent?.cycleStartDay || 0, {
          includeInherit: true,
          inheritLabel: `레슨 기본 기준일 따름 (현재 매월 ${Number(getCurrentLesson()?.cycleStartDay || 1)}일)`,
        })}</select>
        <div class="inline-wrap" style="margin-top:4px;">
          <button class="chip" data-sfday="0" type="button">레슨 기본</button>
          ${[1, 5, 10, 15, 20, 25].map((d) => `<button class="chip" data-sfday="${d}" type="button">${d}일</button>`).join("")}
        </div>
        <span class="field-hint">예: 15일로 설정하면 이 수강생의 출석·약정 잔여 횟수가 매월 15일~다음달 14일 기준으로 자동 집계됩니다.</span>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="sfStatus">상태</label>
          <select class="select" id="sfStatus">
            <option value="active" ${editStudent?.status !== "paused" ? "selected" : ""}>활동 중</option>
            <option value="paused" ${editStudent?.status === "paused" ? "selected" : ""}>휴회</option>
          </select>
        </div>
        <div class="field">
          <label for="sfPin">${isEdit ? "새 PIN 변경 (비우면 유지)" : "초기 PIN (숫자 4~6자리) *"}</label>
          <input class="input tabular" id="sfPin" type="password" inputmode="numeric" maxlength="6" placeholder="${isEdit ? "변경 시에만 입력" : "예: 1234"}" />
        </div>
      </div>
      <div class="field">
        <label>배정 레슨 선택 (레슨별 수강생 구분)</label>
        <div class="lesson-check-list" id="sfLessonsList">
          ${myLessons
            .map(
              (l) => `
                <label class="checkbox-row">
                  <input type="checkbox" value="${esc(l.id)}" ${assigned.has(l.id) ? "checked" : ""} />
                  <span>${esc(l.title)} <span class="field-hint">(${pad(l.startHour)}:00~${pad(l.endHour)}:00)</span></span>
                </label>
              `
            )
            .join("")}
        </div>
      </div>
      <div class="field">
        <label for="sfMemo">강사 메모 (선택)</label>
        <input class="input" id="sfMemo" type="text" value="${esc(editStudent?.memo || "")}" placeholder="예: 포핸드 드라이브 교정 중, 왼손 쉐이크" maxlength="80" />
      </div>
    `,
    `
      <button class="btn" id="sfCancelBtn" type="button">취소</button>
      <button class="btn btn-emerald-solid" id="sfSaveBtn" type="button">${isEdit ? "정보 저장" : "수강생 등록"}</button>
    `
  );

  const renderRegRules = () => {
    const badge = document.getElementById("sfRegTypeBadge");
    const isReg = rules.length > 0 || draftDays.size > 0;
    badge.textContent = isReg ? "📌 정기레슨" : "일반레슨";
    badge.className = `badge ${isReg ? "badge-regular" : "badge-slate"}`;

    const listEl = document.getElementById("sfRegRulesList");
    if (rules.length === 0) {
      listEl.innerHTML = "";
      return;
    }
    listEl.innerHTML = rules
      .map(
        (r) => `
        <div class="reg-rule-item">
          <span class="tabular">📌 ${esc(formatRegularRule(r, myLessons.length > 1 ? lessonNameMap : null))}</span>
          <button class="btn btn-xs btn-rose" data-sf-delrule="${esc(r.id)}" type="button">삭제</button>
        </div>
      `
      )
      .join("");
  };

  const syncWdChips = () => {
    document.querySelectorAll("[data-sfwd]").forEach((btn) => {
      btn.classList.toggle("active", draftDays.has(Number(btn.dataset.sfwd)));
    });
    renderRegRules();
  };

  const commitDraftRule = ({ warnIfEmpty = false } = {}) => {
    if (draftDays.size === 0) {
      if (warnIfEmpty) toast("고정 요일을 하나 이상 선택해 주세요.", "error");
      return false;
    }
    const lessonId = document.getElementById("sfRegLesson").value;
    const startTime = document.getElementById("sfRegTime").value;
    const times = Number(document.getElementById("sfRegTimes").value) === 2 ? 2 : 1;
    rules.push({
      id: genId("reg"),
      lessonId,
      days: sortWeekdays(Array.from(draftDays)),
      startTime,
      times,
    });
    // Also auto-check that lesson in assigned checkboxes
    const chk = document.querySelector(`#sfLessonsList input[value="${lessonId}"]`);
    if (chk) chk.checked = true;
    draftDays = new Set();
    syncWdChips();
    return true;
  };

  document.getElementById("sfWdChips").onclick = (e) => {
    const btn = e.target.closest("[data-sfwd]");
    if (!btn) return;
    const d = Number(btn.dataset.sfwd);
    if (draftDays.has(d)) draftDays.delete(d);
    else draftDays.add(d);
    syncWdChips();
  };

  document.getElementById("sfRegLesson").onchange = (e) => {
    const selL = myLessons.find((l) => l.id === e.target.value);
    if (selL) {
      document.getElementById("sfRegTime").innerHTML = buildSlotTimeOptionsHtml(selL.startHour, selL.endHour);
    }
  };

  document.getElementById("sfAddRegRuleBtn").onclick = () => {
    commitDraftRule({ warnIfEmpty: true });
  };

  document.getElementById("sfRegRulesList").onclick = (e) => {
    const btn = e.target.closest("[data-sf-delrule]");
    if (!btn) return;
    rules = rules.filter((r) => r.id !== btn.dataset.sfDelrule);
    renderRegRules();
  };

  renderRegRules();

  document.querySelectorAll("[data-sfday]").forEach((btn) => {
    btn.onclick = () => { document.getElementById("sfCycleDay").value = btn.dataset.sfday; };
  });
  document.getElementById("sfCancelBtn").onclick = closeModal;
  document.getElementById("sfSaveBtn").onclick = async () => {
    // Capture any selected weekdays the coach picked without pressing '+ 추가'
    if (draftDays.size > 0) commitDraftRule();

    const lessonIds = Array.from(document.querySelectorAll("#sfLessonsList input[type=checkbox]:checked")).map((c) => c.value);
    const pin = document.getElementById("sfPin").value.replace(/\D/g, "");
    try {
      const saved = await upsertStudentByCoach({
        id: editStudent?.id || "",
        name: document.getElementById("sfName").value,
        level: document.getElementById("sfLevel").value,
        phone: document.getElementById("sfPhone").value,
        monthlyQuota: document.getElementById("sfQuota").value,
        cycleStartDay: document.getElementById("sfCycleDay").value,
        regularSchedules: rules,
        status: document.getElementById("sfStatus").value,
        memo: document.getElementById("sfMemo").value,
        lessonIds,
        pin,
      });
      closeModal();
      if (typeof onSaved === "function" && saved) onSaved(saved);
    } catch (err) {
      toast(err.message, "error");
    }
  };
}

export function openStudentPinModal(student) {
  if (!isCoach() || !student) return;
  openModal(
    `수강생 PIN 변경 (${student.name})`,
    `
      <div class="detail-box">
        <div>대상 수강생: <strong>${esc(student.name)}</strong></div>
        <div class="field-hint">새 PIN(숫자 4~6자리)을 설정하면 수강생이 새 번호로 로그인할 수 있습니다.</div>
      </div>
      <div class="field">
        <label for="spNewPin">새 PIN 번호 *</label>
        <input class="input tabular" id="spNewPin" type="password" inputmode="numeric" maxlength="6" placeholder="숫자 4~6자리" />
      </div>
    `,
    `
      <button class="btn" id="spCancelBtn" type="button">취소</button>
      <button class="btn btn-indigo" id="spSaveBtn" type="button">PIN 변경</button>
    `
  );
  setTimeout(() => document.getElementById("spNewPin")?.focus(), 40);
  document.getElementById("spCancelBtn").onclick = closeModal;
  document.getElementById("spSaveBtn").onclick = async () => {
    const pin = document.getElementById("spNewPin").value.replace(/\D/g, "");
    if (pin.length < 4 || pin.length > 6) {
      toast("PIN은 숫자 4~6자리로 입력해 주세요.", "error");
      return;
    }
    await resetStudentPin(student.id, pin);
    closeModal();
  };
}

/* ===================== PWA iOS Install Guide Modal ===================== */
export function openPwaInstallGuideModal() {
  const ios = isIOSDevice();
  const iconPreview = `
    <div style="display:flex; align-items:center; gap:12px; padding:10px 12px; border-radius:14px; background:var(--surface-tint); border:1.5px solid var(--border);">
      <img src="/icons/icon-192.png" alt="탁구레슨 앱 아이콘" width="54" height="54" style="border-radius:13px; box-shadow:0 4px 12px rgba(15,23,42,0.16); flex-shrink:0;" />
      <div>
        <div style="font-weight:800; font-size:15px;">탁구레슨</div>
        <div class="field-hint">홈 화면에 이 아이콘과 이름으로 바로가기가 설치됩니다.</div>
      </div>
    </div>
  `;
  openModal(
    "📲 홈 화면에 앱 설치 안내",
    iconPreview + (ios
      ? `
        <div class="detail-box">
          <strong>아이폰 (Safari) 설치 방법</strong>
          <div>1. 화면 하단(또는 주소창 옆)의 <strong>공유 버튼 (⬆️)</strong>을 누릅니다.</div>
          <div>2. 메뉴를 아래로 내려 <strong>[홈 화면에 추가]</strong>를 선택합니다.</div>
          <div>3. 우측 상단 <strong>[추가]</strong>를 누르면 바탕화면에 탁구레슨 앱 아이콘이 생성됩니다.</div>
          <div class="field-hint">※ 아이폰에서는 홈 화면에 추가한 앱으로 실행해야 웹 푸시 알림과 전체 화면 모드가 정상 지원됩니다.</div>
        </div>
      `
      : `
        <div class="detail-box">
          <strong>안드로이드 (Chrome / 삼성 인터넷) 설치 방법</strong>
          <div>1. 브라우저 우측 상단 <strong>메뉴 (⋮ 또는 ≡)</strong>를 누릅니다.</div>
          <div>2. <strong>[앱 설치]</strong> 또는 <strong>[홈 화면에 추가]</strong>를 선택합니다.</div>
          <div>3. 설치 후 바탕화면 아이콘으로 실행하면 앱처럼 빠르게 이용할 수 있습니다.</div>
          <div class="field-hint">※ 카카오톡/네이버 인앱 브라우저에서는 설치가 제한되므로 반드시 크롬 또는 사파리에서 열어 주세요.</div>
        </div>
      `),
    `<button class="btn btn-primary" id="pwaGuideCloseBtn" type="button">확인</button>`
  );
  document.getElementById("pwaGuideCloseBtn").onclick = closeModal;
}

/* ===================== Super Admin Coach Create / Edit Modal ===================== */
export function openAdminCoachModal(editCoach = null) {
  if (!isSuperAdmin()) return;
  const isEdit = Boolean(editCoach);

  openModal(
    isEdit ? `강사 정보 수정 (${editCoach.name})` : "새 강사 등록 (이메일 보안 계정)",
    `
      <div class="field-row">
        <div class="field">
          <label for="acName">강사 이름 *</label>
          <input class="input" id="acName" type="text" value="${esc(editCoach?.name || "")}" placeholder="예: 김코치" maxlength="20" />
        </div>
        <div class="field">
          <label for="acClub">소속 탁구장 / 클럽 (선택)</label>
          <input class="input" id="acClub" type="text" value="${esc(editCoach?.clubName || "")}" placeholder="예: OO탁구교실" maxlength="28" />
        </div>
      </div>
      ${!isEdit ? `
        <div class="field">
          <label for="acEmail">강사 로그인 이메일 *</label>
          <input class="input" id="acEmail" type="email" placeholder="예: coach@example.com" maxlength="64" />
        </div>
        <div class="field">
          <label for="acLessonTitle">초기 레슨 이름 *</label>
          <input class="input" id="acLessonTitle" type="text" value="저녁 레슨반" placeholder="예: 저녁 레슨반" maxlength="28" />
        </div>
        <div class="field-row">
          <div class="field"><label for="acSH">기본 시작 시간</label><select class="select" id="acSH">${buildHourOptionsHtml(18, 6, 22)}</select></div>
          <div class="field"><label for="acEH">기본 종료 시간</label><select class="select" id="acEH">${buildHourOptionsHtml(22, 7, 24)}</select></div>
        </div>
        <div class="field">
          <label for="acCycleDay">초기 레슨 월 기준 시작일</label>
          <select class="select" id="acCycleDay">${buildDayOfMonthOptionsHtml(1)}</select>
        </div>
        <div class="field">
          <label for="acPw">초기 비밀번호 (6자 이상) *</label>
          <input class="input" id="acPw" type="password" minlength="6" maxlength="64" placeholder="6자 이상 입력" />
        </div>
      ` : `
        <div class="detail-box">
          <div>로그인 이메일: <strong>${esc(editCoach.email || "미등록")}</strong></div>
          <div class="field-hint">비밀번호 변경이 필요하면 강사 카드의 [비밀번호 재설정 메일] 버튼을 눌러 강사 이메일로 안내할 수 있습니다.</div>
        </div>
        ${state.mode === "local" ? `
          <div class="field">
            <label for="acPw">비밀번호 변경 (로컬 테스트용, 비우면 유지)</label>
            <input class="input" id="acPw" type="password" minlength="6" maxlength="64" placeholder="6자 이상" />
          </div>
        ` : ""}
      `}
    `,
    `
      <button class="btn" id="acCancelBtn" type="button">취소</button>
      <button class="btn btn-admin" id="acSaveBtn" type="button">${isEdit ? "수정 저장" : "강사 등록"}</button>
    `
  );

  document.getElementById("acCancelBtn").onclick = closeModal;
  document.getElementById("acSaveBtn").onclick = async () => {
    const name = document.getElementById("acName").value.trim();
    const clubName = document.getElementById("acClub").value.trim();
    const password = document.getElementById("acPw")?.value || "";
    try {
      if (isEdit) {
        if (password && password.length < 6) {
          toast("비밀번호는 6자 이상으로 입력해 주세요.", "error");
          return;
        }
        await adminUpdateCoach({ coachId: editCoach.id, name, clubName, newPassword: password });
      } else {
        await adminCreateCoach({
          name,
          email: document.getElementById("acEmail").value.trim(),
          clubName,
          firstLessonTitle: document.getElementById("acLessonTitle").value.trim() || "저녁 레슨반",
          startHour: document.getElementById("acSH").value,
          endHour: document.getElementById("acEH").value,
          cycleStartDay: document.getElementById("acCycleDay").value,
          password,
        });
      }
      closeModal();
    } catch (err) {
      toast(err.message, "error");
    }
  };
}

/* ===================== Settings, PWA, Web Push & Share Links Modal ===================== */
export function openSettingsModal() {
  const admin = isSuperAdmin();
  const coach = isCoach();
  const base = `${window.location.origin}${window.location.pathname}`;
  const pushSt = getPushStatus();
  const pushLabel =
    pushSt === "enabled"
      ? "활성화됨 (알림 수신 중)"
      : pushSt === "denied"
      ? "브라우저에서 차단됨 (사이트 설정에서 허용 필요)"
      : pushSt === "unsupported"
      ? "미지원 브라우저 (홈 화면 추가 후 Safari/Chrome 이용)"
      : "꺼짐";

  if (admin) {
    openModal(
      "최고 관리자 설정",
      `
        <div class="detail-box admin-hint">
          <div>계정 이메일: <strong>${esc(state.superAdmin?.email || "-")}</strong></div>
          <div class="field-hint">Firebase 이메일 인증 기반 최고 관리자 권한으로 DB 보안 규칙이 적용 중입니다.</div>
        </div>
        <div class="field">
          <label for="saName">최고 관리자 이름</label>
          <input class="input" id="saName" type="text" value="${esc(state.superAdmin?.name || "")}" maxlength="20" />
        </div>
        <div class="field">
          <label for="saPw">최고 관리자 비밀번호 변경 (6자 이상, 비우면 유지)</label>
          <input class="input" id="saPw" type="password" minlength="6" maxlength="64" placeholder="새 비밀번호 6자 이상" />
        </div>
        <button class="btn btn-admin btn-block" id="saSaveBtn" type="button">관리자 정보 저장</button>
        <div class="field-hint">동기화 모드: <strong>${state.mode === "cloud" ? `Firebase 실시간 (${esc(state.appId)})` : "로컬 테스트 모드"}</strong></div>
      `,
      `<button class="btn" id="stCloseBtn" type="button">닫기</button>`
    );
    document.getElementById("stCloseBtn").onclick = closeModal;
    document.getElementById("saSaveBtn").onclick = async () => {
      const newPassword = document.getElementById("saPw").value;
      if (newPassword && newPassword.length < 6) {
        toast("비밀번호는 6자 이상으로 입력해 주세요.", "error");
        return;
      }
      try {
        await updateSuperAdminProfile({ name: document.getElementById("saName").value, newPassword });
        closeModal();
      } catch (err) {
        toast(err.message, "error");
      }
    };
    return;
  }

  const lesson = getCurrentLesson();
  const coachObj = getCurrentCoach();
  const studentUrl = `${base}?coach=${encodeURIComponent(state.currentCoachId)}&lesson=${encodeURIComponent(state.currentLessonId)}&role=student`;
  const coachUrl = `${base}?coach=${encodeURIComponent(state.currentCoachId)}&lesson=${encodeURIComponent(state.currentLessonId)}&role=instructor`;
  const fcmReady = Boolean(getCurrentFcmToken());

  openModal(
    "공유 링크 · PWA · 웹 푸시 · 프로필 설정",
    `
      <div class="field">
        <label>🙋 수강생 전용 공유 링크 (${esc(lesson?.title || "현재 레슨")})</label>
        <div class="inline-row">
          <input class="input" id="stStudUrl" type="text" readonly value="${esc(studentUrl)}" style="font-size:12px;" />
          <button class="btn btn-primary" id="stCopyStudUrl" type="button">복사</button>
        </div>
        <span class="field-hint">카톡방에서 열어도 크롬/사파리로 자동 탈출하여 이 강사와 레슨이 바로 선택됩니다.</span>
      </div>

      ${coach ? `
        <div class="field">
          <label>🎓 강사 전용 링크 (즐겨찾기용)</label>
          <div class="inline-row">
            <input class="input" id="stCoachUrl" type="text" readonly value="${esc(coachUrl)}" style="font-size:12px;" />
            <button class="btn btn-indigo" id="stCopyCoachUrl" type="button">복사</button>
          </div>
        </div>
        <hr class="section-sep" />
        <div class="field-row">
          <div class="field"><label for="stCoachName">강사 이름</label><input class="input" id="stCoachName" value="${esc(coachObj?.name || "")}" maxlength="20" /></div>
          <div class="field"><label for="stClubName">소속 탁구장/클럽</label><input class="input" id="stClubName" value="${esc(coachObj?.clubName || "")}" maxlength="28" /></div>
        </div>
        <div class="field">
          <label for="stCoachPw">강사 비밀번호 변경 (6자 이상, 비우면 유지)</label>
          <input class="input" id="stCoachPw" type="password" minlength="6" maxlength="64" placeholder="새 비밀번호 6자 이상" />
          <span class="field-hint">로그인 이메일: <strong>${esc(coachObj?.email || "-")}</strong></span>
        </div>
        <button class="btn btn-indigo btn-block" id="stSaveCoachBtn" type="button">강사 정보 저장</button>
      ` : `
        <div class="detail-box">
          <div>로그인 계정: <strong>${esc(state.currentUser.name)}님 (수강생)</strong></div>
          <div>담당 강사: <strong>${esc(fmtCoachLabel(lesson?.coachName))}</strong>${lesson?.clubName ? ` (${esc(lesson.clubName)})` : ""}</div>
          <div>현재 레슨: <strong>${esc(lesson?.title || "-")}</strong></div>
          <div class="field-hint">PIN 변경이 필요한 경우 담당 강사님께 요청해 주세요.</div>
        </div>
      `}

      <hr class="section-sep" />
      <div class="field">
        <label>📲 앱 설치 (PWA) &amp; 🔔 웹 푸시 알림</label>
        <div class="detail-box">
          <div>앱 실행 상태: <strong>${isRunningStandalone() ? "홈 화면 앱 모드 실행 중 ✓" : "웹 브라우저 실행 중"}</strong></div>
          <div>웹 푸시 상태: <strong>${esc(pushLabel)}</strong>${fcmReady ? ` <span class="badge badge-emerald">FCM 토큰 연동됨</span>` : ""}</div>
          <div class="inline-wrap" style="margin-top:4px;">
            ${!isRunningStandalone() ? `<button class="btn btn-xs btn-emerald-solid" id="stPwaInstallBtn" type="button">📲 홈 화면 앱 설치</button>` : ""}
            <button class="btn btn-xs ${pushSt === "enabled" ? "btn-rose" : "btn-sky"}" id="stPushToggleBtn" type="button">${pushSt === "enabled" ? "🔕 웹 푸시 끄기" : "🔔 웹 푸시 켜기"}</button>
            ${pushSt === "enabled" ? `<button class="btn btn-xs" id="stPushTestBtn" type="button">테스트 푸시 보내기</button>` : ""}
          </div>
          <span class="field-hint">웹 푸시를 켜면 레슨 종료, 강사 결강·지연 공지, 내 레슨 10분 전 알림을 받을 수 있습니다.</span>
        </div>
      </div>

      <div class="field">
        <label for="stAlarmDurSel">🔔 종료 알림음 울림 시간 (이 기기 저장)</label>
        <select class="select" id="stAlarmDurSel">
          <option value="0" ${Number(state.alarmDurationSec) === 0 ? "selected" : ""}>1회만 울림</option>
          <option value="10" ${Number(state.alarmDurationSec) === 10 ? "selected" : ""}>10초간 계속 울림</option>
          <option value="20" ${Number(state.alarmDurationSec) === 20 ? "selected" : ""}>20초간 계속 울림</option>
          <option value="30" ${Number(state.alarmDurationSec) === 30 ? "selected" : ""}>30초간 계속 울림</option>
        </select>
        <span class="field-hint">알림음이 울리는 중 <strong>확인 (알림음 끄기)</strong> 또는 <strong>⏹ 끄기</strong>를 누르면 즉시 멈춥니다.</span>
      </div>

      <div class="detail-box">
        <strong>🔊 무음/진동 모드 알림 팁</strong>
        <span class="field-hint">• 미디어 채널(HTML5 오디오)로 알림음을 재생하므로 스마트폰이 무음/진동이어도 <strong>미디어 음량</strong>만 켜 두면 소리가 울립니다.<br />• 타이머 진행 중 화면 꺼짐 방지(Wake Lock)와 종료 시 화면 깜빡임·진동이 자동 작동합니다.</span>
      </div>
      <div class="field-hint">동기화 모드: <strong>${state.mode === "cloud" ? `Firebase 실시간 (${esc(state.appId)})` : "로컬 테스트 모드"}</strong></div>
    `,
    `<button class="btn" id="stCloseBtn" type="button">닫기</button>`
  );

  document.getElementById("stCloseBtn").onclick = closeModal;
  document.getElementById("stCopyStudUrl").onclick = async () => {
    toast((await copyText(studentUrl)) ? "수강생 공유 링크 복사 완료!" : "복사 실패", "success");
  };
  document.getElementById("stCopyCoachUrl")?.addEventListener("click", async () => {
    toast((await copyText(coachUrl)) ? "강사 전용 링크 복사 완료!" : "복사 실패", "success");
  });
  document.getElementById("stPwaInstallBtn")?.addEventListener("click", () => {
    closeModal();
    triggerPwaInstall(openPwaInstallGuideModal);
  });
  document.getElementById("stPushToggleBtn")?.addEventListener("click", async () => {
    if (getPushStatus() === "enabled") {
      disableWebPush();
    } else {
      await enableWebPush();
    }
    openSettingsModal();
  });
  document.getElementById("stPushTestBtn")?.addEventListener("click", async () => {
    const ok = await sendOSNotification({
      title: "🏓 탁구 레슨 푸시 테스트",
      body: "알림이 정상적으로 도착했습니다!",
      tag: "tt-lesson-test",
    });
    if (ok) toast("테스트 푸시 알림을 보냈습니다!", "success");
  });
  document.getElementById("stAlarmDurSel")?.addEventListener("change", (e) => {
    const val = Number(e.target.value);
    state.alarmDurationSec = [0, 10, 20, 30].includes(val) ? val : 10;
    try { localStorage.setItem("ttm_v4_alarm_sec", String(state.alarmDurationSec)); } catch (_) {}
    const topSel = document.getElementById("alarmDurationSelect");
    if (topSel) topSel.value = String(state.alarmDurationSec);
    toast(state.alarmDurationSec > 0 ? `종료 알림음 ${state.alarmDurationSec}초 반복으로 설정됨` : "종료 알림음 1회 울림으로 설정됨", "success");
  });
  document.getElementById("stSaveCoachBtn")?.addEventListener("click", async () => {
    const newPassword = document.getElementById("stCoachPw").value;
    if (newPassword && newPassword.length < 6) {
      toast("비밀번호는 6자 이상으로 입력해 주세요.", "error");
      return;
    }
    try {
      await updateCoachProfile({
        name: document.getElementById("stCoachName").value,
        clubName: document.getElementById("stClubName").value,
        newPassword,
      });
      closeModal();
    } catch (err) {
      toast(err.message, "error");
    }
  });
}
