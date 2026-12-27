import { state } from "../state.js";
import { buildHourOptionsHtml, cleanCode, esc, pad, toast, unlockAudio } from "../utils.js";
import { loginCoach, loginStudent, registerCoach, registerStudent } from "../actions.js";

let hourSelectsInit = false;

export function renderAuthView() {
  if (!hourSelectsInit) {
    document.getElementById("authFirstStartHour").innerHTML = buildHourOptionsHtml(18, 6, 22);
    document.getElementById("authFirstEndHour").innerHTML = buildHourOptionsHtml(22, 7, 24);
    hourSelectsInit = true;
  }

  const isInstPick = state.authRole === "instructor";
  const isSignup = state.authMode === "signup";

  document.getElementById("pickStudentBtn").className = `role-card ${!isInstPick ? "active" : ""}`;
  document.getElementById("pickInstructorBtn").className = `role-card ${isInstPick ? "active inst" : ""}`;
  document.getElementById("authTabLogin").classList.toggle("active", !isSignup);
  document.getElementById("authTabSignup").classList.toggle("active", isSignup);

  document.getElementById("authHero").classList.toggle("role-inst", isInstPick);
  document.getElementById("authLogoMark").textContent = isInstPick ? "🎓" : "🏓";
  document.getElementById("authHeroTitle").textContent = isInstPick
    ? isSignup
      ? "새 강사 등록 (내 레슨실 개설)"
      : "강사 전용 로그인"
    : isSignup
    ? "수강생 간편 회원가입"
    : "수강생 전용 로그인";
  document.getElementById("authHeroSub").textContent = isInstPick
    ? "다중 레슨 운영 · 실시간 타이머 · 결강/결석 · 수강생 관리"
    : "실시간 레슨 확인 · 15분 예약 · 결석 신청 · 내 월간 달력";

  // Toggle fields by role & mode
  document.getElementById("authStudentLessonWrap").classList.toggle("hidden", isInstPick);
  document.getElementById("authCoachSelectWrap").classList.toggle("hidden", !isInstPick || isSignup || state.coaches.length === 0);
  document.getElementById("authCoachSignupFields").classList.toggle("hidden", !(isInstPick && isSignup));
  document.getElementById("authStudentSignupFields").classList.toggle("hidden", !(!isInstPick && isSignup));
  document.getElementById("authPinConfirmWrap").classList.toggle("hidden", !isSignup);

  document.getElementById("authPinConfirmInput").required = isSignup;
  document.getElementById("authFirstLessonInput").required = isInstPick && isSignup;
  document.getElementById("authNameLabel").textContent = isInstPick ? "강사 이름 *" : "수강생 이름 *";

  // Populate student lesson dropdown
  const lessonSel = document.getElementById("authLessonSelect");
  if (state.lessons.length === 0) {
    lessonSel.innerHTML = `<option value="">등록된 레슨이 없습니다 (강사 회원가입으로 먼저 개설해 주세요)</option>`;
    document.getElementById("authLessonHint").textContent =
      "처음 사용하시나요? 위에서 [🎓 강사] → [간편 회원가입]으로 첫 레슨실을 만들어 보세요.";
  } else {
    lessonSel.innerHTML = state.lessons
      .map((l) => {
        const club = l.clubName ? `[${l.clubName}] ` : "";
        const selected = l.id === state.authSelectedLessonId ? "selected" : "";
        return `<option value="${esc(l.id)}" ${selected}>${esc(club)}${esc(l.coachName)} 강사 · ${esc(l.title)} (${pad(l.startHour)}~${pad(l.endHour)}시)</option>`;
      })
      .join("");
    const curL = state.lessons.find((l) => l.id === lessonSel.value);
    if (curL) {
      state.authSelectedLessonId = curL.id;
      document.getElementById("authLessonHint").textContent =
        `코드: ${curL.code || "-"} ${curL.weekdaysLabel ? `· ${curL.weekdaysLabel}` : ""} ${curL.description ? `· ${curL.description}` : ""}`;
    }
  }

  // Populate instructor quick selector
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
  submitBtn.textContent = isSignup
    ? isInstPick
      ? "강사 등록 및 레슨실 시작"
      : "수강생 회원가입 및 입장"
    : isInstPick
    ? "강사 로그인"
    : "수강생 로그인";
  submitBtn.className = `btn ${isInstPick ? "btn-indigo" : "btn-primary"} btn-block`;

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
  document.getElementById("authTabLogin").onclick = () => {
    state.authMode = "login";
    renderAuthView();
  };
  document.getElementById("authTabSignup").onclick = () => {
    state.authMode = "signup";
    renderAuthView();
  };

  document.getElementById("authLessonSelect").onchange = (e) => {
    state.authSelectedLessonId = e.target.value;
    renderAuthView();
  };

  document.getElementById("authLessonCodeBtn").onclick = () => {
    const code = cleanCode(document.getElementById("authLessonCodeInput").value);
    if (!code) {
      toast("레슨 코드를 입력해 주세요.", "error");
      return;
    }
    const found = state.lessons.find((l) => cleanCode(l.code) === code || l.id === code);
    if (!found) {
      toast(`코드 [${code}]에 해당하는 레슨을 찾을 수 없습니다.`, "error");
      return;
    }
    state.authSelectedLessonId = found.id;
    renderAuthView();
    toast(`[${found.title}] 레슨이 선택되었습니다`, "success");
  };

  document.getElementById("authCoachSelect").onchange = (e) => {
    const coach = state.coaches.find((c) => c.id === e.target.value);
    if (coach) {
      document.getElementById("authNameInput").value = coach.name;
    }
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

    if (state.authMode === "signup") {
      const pin2 = document.getElementById("authPinConfirmInput").value.replace(/\D/g, "");
      if (pin !== pin2) {
        toast("PIN 번호 확인이 일치하지 않습니다.", "error");
        return;
      }
    }

    try {
      if (state.authRole === "instructor") {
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
          toast("참여할 강사·레슨을 선택해 주세요.", "error");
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
      toast(err.message || "인증 처리 중 오류가 발생했습니다.", "error");
    }
  };
}
