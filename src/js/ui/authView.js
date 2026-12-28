import { getCoachLessons, state } from "../state.js";
import { buildDayOfMonthOptionsHtml, buildHourOptionsHtml, esc, fmtCoachLabel, pad, toast, unlockAudio } from "../utils.js";
import {
  loginCoach,
  loginStudent,
  loginSuperAdmin,
  registerCoach,
  registerStudent,
  registerSuperAdmin,
  sendCoachPasswordReset,
} from "../actions.js";

let hourSelectsInit = false;

export function renderAuthView() {
  if (!hourSelectsInit) {
    document.getElementById("authFirstStartHour").innerHTML = buildHourOptionsHtml(18, 6, 22);
    document.getElementById("authFirstEndHour").innerHTML = buildHourOptionsHtml(22, 7, 24);
    document.getElementById("authFirstCycleDay").innerHTML = buildDayOfMonthOptionsHtml(1);
    hourSelectsInit = true;
  }

  const role = state.authRole; // student | instructor | superadmin
  const isAdminPick = role === "superadmin";
  const isInstPick = role === "instructor";
  const isStudPick = role === "student";
  const isSignup = isAdminPick ? !state.superAdmin : state.authMode === "signup";
  const useEmailAuth = isAdminPick || isInstPick;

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
      ? "최고 관리자 보안 로그인"
      : "최고 관리자 최초 설정";
    document.getElementById("authHeroSub").textContent =
      "Firebase 이메일 인증으로 전체 강사·레슨·보안 권한을 통합 관리합니다";
  } else if (isInstPick) {
    document.getElementById("authHeroTitle").textContent = isSignup
      ? "새 강사 등록 (이메일 인증)"
      : "강사 보안 로그인";
    document.getElementById("authHeroSub").textContent =
      "내 레슨 목록 · 실시간 타이머 · 레슨별 수강생 관리 · DB 보안 보호";
  } else {
    document.getElementById("authHeroTitle").textContent = isSignup
      ? "수강생 간편 회원가입"
      : "수강생 로그인";
    document.getElementById("authHeroSub").textContent =
      "이름과 PIN 4~6자리로 바로 예약 · 결석 신청 · 내 월간 달력 확인";
  }

  // Toggle form sections
  document.getElementById("authStudentPickerWrap").classList.toggle("hidden", !isStudPick);
  document.getElementById("authCoachSelectWrap").classList.toggle(
    "hidden",
    !(isInstPick && !isSignup && state.coaches.some((c) => c.email))
  );
  document.getElementById("authCoachSignupFields").classList.toggle("hidden", !(isInstPick && isSignup));
  document.getElementById("authStudentSignupFields").classList.toggle("hidden", !(isStudPick && isSignup));

  // Name field: always shown for student, and during signup for coach/admin
  const showName = isStudPick || isSignup;
  document.getElementById("authNameWrap").classList.toggle("hidden", !showName);
  document.getElementById("authNameInput").required = showName;
  document.getElementById("authNameLabel").textContent = isAdminPick
    ? "최고 관리자 이름 *"
    : isInstPick
    ? "강사 이름 *"
    : "수강생 이름 *";

  // Email & Password (Coach / Super Admin) vs PIN (Student)
  document.getElementById("authEmailWrap").classList.toggle("hidden", !useEmailAuth);
  document.getElementById("authEmailInput").required = useEmailAuth;
  document.getElementById("authPasswordWrap").classList.toggle("hidden", !useEmailAuth);
  document.getElementById("authPasswordInput").required = useEmailAuth;
  document.getElementById("authPasswordConfirmWrap").classList.toggle("hidden", !(useEmailAuth && isSignup));
  document.getElementById("authPasswordConfirmInput").required = useEmailAuth && isSignup;

  document.getElementById("authPinWrap").classList.toggle("hidden", useEmailAuth);
  document.getElementById("authPinInput").required = !useEmailAuth;
  document.getElementById("authPinConfirmWrap").classList.toggle("hidden", !(!useEmailAuth && isSignup));
  document.getElementById("authPinConfirmInput").required = !useEmailAuth && isSignup;

  document.getElementById("authFirstLessonInput").required = isInstPick && isSignup;
  document.getElementById("authResetPasswordBtn").classList.toggle("hidden", !(useEmailAuth && !isSignup && state.mode === "cloud"));

  const adminHintBox = document.getElementById("authAdminHintBox");
  adminHintBox.classList.toggle("hidden", !isAdminPick);
  if (isAdminPick) {
    adminHintBox.innerHTML = state.superAdmin
      ? `<div>등록된 최고 관리자: <strong>${esc(state.superAdmin.name)}</strong> (${esc(state.superAdmin.email || "-")})</div><div class="field-hint">등록한 이메일과 비밀번호로 로그인하세요.</div>`
      : `<div><strong>최초 최고 관리자 등록 (보안 고도화)</strong></div><div class="field-hint">Firebase 이메일·비밀번호 계정으로 등록하면 Firestore 보안 규칙에서 최고 관리자 UID로 자동 보호됩니다.</div>`;
  }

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
          const label = c.clubName ? `${fmtCoachLabel(c.name)} (${c.clubName})` : fmtCoachLabel(c.name);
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

  // Populate Instructor login quick picker (autofills email)
  const coachSel = document.getElementById("authCoachSelect");
  const prevCoachVal = coachSel.value;
  coachSel.innerHTML =
    `<option value="">직접 이메일 입력</option>` +
    state.coaches
      .filter((c) => c.email)
      .map((c) => {
        const label = c.clubName ? `${fmtCoachLabel(c.name)} (${c.clubName})` : fmtCoachLabel(c.name);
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
    if (state.superAdmin?.email) {
      document.getElementById("authEmailInput").value = state.superAdmin.email;
    }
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
    if (coach?.email) document.getElementById("authEmailInput").value = coach.email;
  };

  document.getElementById("authResetPasswordBtn").onclick = async () => {
    const email = document.getElementById("authEmailInput").value.trim();
    try {
      await sendCoachPasswordReset(email);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  document.getElementById("authForm").onsubmit = async (e) => {
    e.preventDefault();
    unlockAudio();
    const role = state.authRole;
    const isAdminPick = role === "superadmin";
    const isInstPick = role === "instructor";
    const isSignup = isAdminPick ? !state.superAdmin : state.authMode === "signup";

    try {
      if (isAdminPick || isInstPick) {
        const email = document.getElementById("authEmailInput").value.trim();
        const password = document.getElementById("authPasswordInput").value;
        const name = document.getElementById("authNameInput").value.trim();

        if (!email || !email.includes("@")) {
          toast("올바른 이메일 주소를 입력해 주세요.", "error");
          return;
        }
        if (password.length < 6) {
          toast("비밀번호는 6자 이상으로 입력해 주세요.", "error");
          return;
        }
        if (isSignup) {
          if (!name) {
            toast("이름을 입력해 주세요.", "error");
            return;
          }
          const pw2 = document.getElementById("authPasswordConfirmInput").value;
          if (password !== pw2) {
            toast("비밀번호 확인이 일치하지 않습니다.", "error");
            return;
          }
        }

        if (isAdminPick) {
          if (!state.superAdmin) {
            await registerSuperAdmin({ name, email, password });
            toast("최고 관리자가 등록되었습니다!", "success");
          } else {
            await loginSuperAdmin({ email, password });
            toast(`${state.currentUser?.name || ""} 최고 관리자님 환영합니다!`, "success");
          }
        } else if (isSignup) {
          await registerCoach({
            name,
            email,
            clubName: document.getElementById("authClubInput").value.trim(),
            firstLessonTitle: document.getElementById("authFirstLessonInput").value.trim() || "저녁 레슨반",
            startHour: document.getElementById("authFirstStartHour").value,
            endHour: document.getElementById("authFirstEndHour").value,
            cycleStartDay: document.getElementById("authFirstCycleDay").value,
            password,
          });
          toast(`${name} 강사님, 레슨실이 개설되었습니다!`, "success");
        } else {
          await loginCoach({ email, password });
          toast(`${state.currentUser?.name || ""} 강사님 환영합니다!`, "success");
        }
      } else {
        // Student Name + PIN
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
        if (isSignup) {
          const pin2 = document.getElementById("authPinConfirmInput").value.replace(/\D/g, "");
          if (pin !== pin2) {
            toast("PIN 번호 확인이 일치하지 않습니다.", "error");
            return;
          }
        }
        const lessonId = document.getElementById("authLessonSelect").value || state.authSelectedLessonId;
        if (!lessonId) {
          toast("참여할 강사와 레슨을 선택해 주세요.", "error");
          return;
        }
        if (isSignup) {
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
