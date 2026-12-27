import { getCoachLessons, state } from "../state.js";
import { buildHourOptionsHtml, esc, pad, toast, unlockAudio } from "../utils.js";
import {
  loginCoach,
  loginStudent,
  loginSuperAdmin,
  registerCoach,
  registerStudent,
  registerSuperAdmin,
} from "../actions.js";

let hourSelectsInit = false;

export function renderAuthView() {
  if (!hourSelectsInit) {
    document.getElementById("authFirstStartHour").innerHTML = buildHourOptionsHtml(18, 6, 22);
    document.getElementById("authFirstEndHour").innerHTML = buildHourOptionsHtml(22, 7, 24);
    hourSelectsInit = true;
  }

  const role = state.authRole; // student | instructor | superadmin
  const isAdminPick = role === "superadmin";
  const isInstPick = role === "instructor";
  const isStudPick = role === "student";
  const isSignup = isAdminPick ? !state.superAdmin : state.authMode === "signup";

  document.getElementById("pickStudentBtn").className = `role-card ${isStudPick ? "active" : ""}`;
  document.getElementById("pickInstructorBtn").className = `role-card ${isInstPick ? "active inst" : ""}`;
  document.getElementById("pickAdminBtn").className = `admin-entry-btn ${isAdminPick ? "active" : ""}`;
  document.getElementById("authModeTabs").classList.toggle("hidden", isAdminPick);
  document.getElementById("authTabLogin").classList.toggle("active", !isSignup);
  document.getElementById("authTabSignup").classList.toggle("active", isSignup);

  const hero = document.getElementById("authHero");
  hero.classList.toggle("role-inst", isInstPick);
  hero.classList.toggle("role-admin", isAdminPick);
  document.getElementById("authLogoMark").textContent = isAdminPick ? "🛡️" : isInstPick ? "🎓" : "🏓";

  if (isAdminPick) {
    document.getElementById("authHeroTitle").textContent = state.superAdmin
      ? "최고 관리자 로그인"
      : "최고 관리자 최초 설정";
    document.getElementById("authHeroSub").textContent =
      "전체 강사 계정 등록·수정·PIN 초기화·삭제 및 레슨 통합 관리";
  } else if (isInstPick) {
    document.getElementById("authHeroTitle").textContent = isSignup
      ? "새 강사 등록 (내 레슨실 개설)"
      : "강사 전용 로그인";
    document.getElementById("authHeroSub").textContent =
      "내 레슨 목록 · 실시간 타이머 · 레슨별 수강생 관리 · 월간 달력";
  } else {
    document.getElementById("authHeroTitle").textContent = isSignup
      ? "수강생 간편 회원가입"
      : "수강생 로그인";
    document.getElementById("authHeroSub").textContent =
      "실시간 레슨 확인 · 15분 예약 · 결석 신청 · 내 월간 달력";
  }

  // Toggle form sections
  document.getElementById("authStudentPickerWrap").classList.toggle("hidden", !isStudPick);
  document.getElementById("authCoachSelectWrap").classList.toggle("hidden", !(isInstPick && !isSignup && state.coaches.length > 0));
  document.getElementById("authCoachSignupFields").classList.toggle("hidden", !(isInstPick && isSignup));
  document.getElementById("authStudentSignupFields").classList.toggle("hidden", !(isStudPick && isSignup));
  document.getElementById("authPinConfirmWrap").classList.toggle("hidden", !isSignup);

  const adminHintBox = document.getElementById("authAdminHintBox");
  adminHintBox.classList.toggle("hidden", !isAdminPick);
  if (isAdminPick) {
    adminHintBox.innerHTML = state.superAdmin
      ? `<div>등록된 최고 관리자: <strong>${esc(state.superAdmin.name)}</strong></div><div class="field-hint">관리자 이름과 설정한 PIN 번호를 입력해 로그인하세요.</div>`
      : `<div><strong>최초 최고 관리자 등록</strong></div><div class="field-hint">아직 최고 관리자가 설정되지 않았습니다. 아래에 이름과 PIN(4~6자리)을 입력하면 최고 관리자 권한이 활성화됩니다.</div>`;
  }

  document.getElementById("authPinConfirmInput").required = isSignup;
  document.getElementById("authFirstLessonInput").required = isInstPick && isSignup;
  document.getElementById("authNameLabel").textContent = isAdminPick
    ? "최고 관리자 이름 *"
    : isInstPick
    ? "강사 이름 *"
    : "수강생 이름 *";

  // Populate Student 2-step Picker (Coach -> Lesson)
  if (isStudPick) {
    const cSel = document.getElementById("authStudentCoachSelect");
    const lSel = document.getElementById("authLessonSelect");
    if (state.coaches.length === 0) {
      cSel.innerHTML = `<option value="">등록된 강사가 없습니다</option>`;
      lSel.innerHTML = `<option value="">먼저 강사가 레슨실을 개설해야 합니다</option>`;
      document.getElementById("authLessonHint").textContent =
        "처음 사용하시나요? 위에서 [🎓 강사] → [간편 회원가입]으로 첫 레슨실을 개설해 주세요.";
    } else {
      if (!state.authSelectedCoachId || !state.coaches.some((c) => c.id === state.authSelectedCoachId)) {
        state.authSelectedCoachId = state.coaches[0].id;
      }
      cSel.innerHTML = state.coaches
        .map((c) => {
          const label = c.clubName ? `${c.name} 강사 (${c.clubName})` : `${c.name} 강사`;
          return `<option value="${esc(c.id)}" ${c.id === state.authSelectedCoachId ? "selected" : ""}>${esc(label)}</option>`;
        })
        .join("");

      const coachLessons = getCoachLessons(state.authSelectedCoachId);
      if (coachLessons.length === 0) {
        lSel.innerHTML = `<option value="">이 강사님의 운영 레슨이 없습니다</option>`;
        state.authSelectedLessonId = "";
        document.getElementById("authLessonHint").textContent = "";
      } else {
        if (!state.authSelectedLessonId || !coachLessons.some((l) => l.id === state.authSelectedLessonId)) {
          state.authSelectedLessonId = coachLessons[0].id;
        }
        lSel.innerHTML = coachLessons
          .map((l) => {
            const timeTxt = `${pad(l.startHour)}:00~${pad(l.endHour)}:00`;
            const wd = l.weekdaysLabel ? ` · ${l.weekdaysLabel}` : "";
            return `<option value="${esc(l.id)}" ${l.id === state.authSelectedLessonId ? "selected" : ""}>${esc(l.title)} (${timeTxt}${esc(wd)})</option>`;
          })
          .join("");
        const curL = coachLessons.find((l) => l.id === state.authSelectedLessonId);
        document.getElementById("authLessonHint").textContent = curL?.description ? `안내: ${curL.description}` : "";
      }
    }
  }

  // Populate Instructor login quick picker
  const coachSel = document.getElementById("authCoachSelect");
  const prevCoachVal = coachSel.value;
  coachSel.innerHTML =
    `<option value="">직접 이름 입력</option>` +
    state.coaches
      .map((c) => {
        const label = c.clubName ? `${c.name} 강사 (${c.clubName})` : `${c.name} 강사`;
        return `<option value="${esc(c.id)}" ${c.id === prevCoachVal ? "selected" : ""}>${esc(label)}</option>`;
      })
      .join("");

  const submitBtn = document.getElementById("authSubmitBtn");
  if (isAdminPick) {
    submitBtn.textContent = state.superAdmin ? "최고 관리자 로그인" : "최고 관리자 등록 및 시작";
    submitBtn.className = "btn btn-admin btn-block";
  } else if (isInstPick) {
    submitBtn.textContent = isSignup ? "강사 등록 및 레슨실 개설" : "강사 로그인";
    submitBtn.className = "btn btn-indigo btn-block";
  } else {
    submitBtn.textContent = isSignup ? "수강생 회원가입 및 입장" : "수강생 로그인";
    submitBtn.className = "btn btn-primary btn-block";
  }

  document.getElementById("authFooterHint").textContent =
    `전체 등록 현황: 강사 ${state.coaches.length}명 · 운영 레슨 ${state.lessons.length}개`;
}

export function bindAuthEvents() {
  document.getElementById("pickStudentBtn").onclick = () => {
    state.authRole = "student";
    renderAuthView();
  };
  document.getElementById("pickInstructorBtn").onclick = () => {
    state.authRole = "instructor";
    renderAuthView();
  };
  document.getElementById("pickAdminBtn").onclick = () => {
    state.authRole = "superadmin";
    renderAuthView();
  };
  document.getElementById("authTabLogin").onclick = () => {
    state.authMode = "login";
    renderAuthView();
  };
  document.getElementById("authTabSignup").onclick = () => {
    state.authMode = "signup";
    renderAuthView();
  };

  document.getElementById("authStudentCoachSelect").onchange = (e) => {
    state.authSelectedCoachId = e.target.value;
    const cl = getCoachLessons(state.authSelectedCoachId);
    state.authSelectedLessonId = cl[0]?.id || "";
    renderAuthView();
  };

  document.getElementById("authLessonSelect").onchange = (e) => {
    state.authSelectedLessonId = e.target.value;
    renderAuthView();
  };

  document.getElementById("authCoachSelect").onchange = (e) => {
    const coach = state.coaches.find((c) => c.id === e.target.value);
    if (coach) document.getElementById("authNameInput").value = coach.name;
  };

  document.getElementById("authForm").onsubmit = async (e) => {
    e.preventDefault();
    unlockAudio();
    const name = document.getElementById("authNameInput").value.trim();
    const pin = document.getElementById("authPinInput").value.replace(/\D/g, "");
    if (!name) {
      toast("이름을 입력해 주세요.", "error");
      return;
    }
    if (pin.length < 4 || pin.length > 6) {
      toast("PIN 번호는 숫자 4~6자리로 입력해 주세요.", "error");
      return;
    }

    const isSignup = state.authRole === "superadmin" ? !state.superAdmin : state.authMode === "signup";
    if (isSignup) {
      const pin2 = document.getElementById("authPinConfirmInput").value.replace(/\D/g, "");
      if (pin !== pin2) {
        toast("PIN 번호 확인이 일치하지 않습니다.", "error");
        return;
      }
    }

    try {
      if (state.authRole === "superadmin") {
        if (!state.superAdmin) {
          await registerSuperAdmin({ name, pin });
          toast("최고 관리자가 등록되었습니다!", "success");
        } else {
          await loginSuperAdmin({ name, pin });
          toast(`${name} 최고 관리자님 환영합니다!`, "success");
        }
      } else if (state.authRole === "instructor") {
        if (state.authMode === "signup") {
          await registerCoach({
            name,
            clubName: document.getElementById("authClubInput").value.trim(),
            firstLessonTitle: document.getElementById("authFirstLessonInput").value.trim() || "저녁 레슨반",
            startHour: document.getElementById("authFirstStartHour").value,
            endHour: document.getElementById("authFirstEndHour").value,
            pin,
          });
          toast(`${name} 강사님, 레슨실이 개설되었습니다!`, "success");
        } else {
          await loginCoach({
            coachId: document.getElementById("authCoachSelect").value,
            name,
            pin,
          });
          toast(`${name} 강사님 환영합니다!`, "success");
        }
      } else {
        const lessonId = document.getElementById("authLessonSelect").value || state.authSelectedLessonId;
        if (!lessonId) {
          toast("참여할 강사와 레슨을 선택해 주세요.", "error");
          return;
        }
        if (state.authMode === "signup") {
          await registerStudent({
            lessonId,
            name,
            phone: document.getElementById("authStudPhoneInput").value.trim(),
            level: document.getElementById("authStudLevelInput").value.trim(),
            pin,
          });
          toast(`${name}님 가입 완료! 바로 예약할 수 있습니다.`, "success");
        } else {
          await loginStudent({ lessonId, name, pin });
          toast(`${name}님 환영합니다!`, "success");
        }
      }
      document.getElementById("authForm").reset();
    } catch (err) {
      toast(err.message || "로그인/가입 처리 중 오류가 발생했습니다.", "error");
    }
  };
}
