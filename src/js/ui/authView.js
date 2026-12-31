import { getCoachLessons, isCoach, state } from "../state.js";
import { buildDayOfMonthOptionsHtml, buildHourOptionsHtml, esc, fmtCoachLabel, pad, toast, unlockAudio } from "../utils.js";
import {
  enterCoachWorkspace,
  loginCoach,
  loginStudent,
  loginSuperAdmin,
  logoutUser,
  registerCoach,
  registerStudent,
  registerSuperAdmin,
  selectLesson,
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

  const gateView = document.getElementById("authGateView");
  const actionView = document.getElementById("authActionView");
  const formView = document.getElementById("authFormView");
  const coachReadyView = document.getElementById("authCoachReadyView");
  const hero = document.getElementById("authHero");
  const logoMark = document.getElementById("authLogoMark");
  const heroTitle = document.getElementById("authHeroTitle");
  const heroSub = document.getElementById("authHeroSub");

  // ========== STEP 4: Instructor Post-Login "강사 화면 바로가기" Hub ==========
  if (state.currentUser && isCoach() && state.coachHubPending) {
    gateView.classList.add("hidden");
    actionView.classList.add("hidden");
    formView.classList.add("hidden");
    coachReadyView.classList.remove("hidden");

    hero.classList.add("role-inst");
    hero.classList.remove("role-admin");
    logoMark.textContent = "🎓";
    const coachLabel = fmtCoachLabel(state.currentUser.name);
    heroTitle.textContent = `${coachLabel}님, 환영합니다!`;
    heroSub.textContent = "운영할 레슨을 확인하고 강사 화면으로 바로 이동하세요.";

    const myLessons = getCoachLessons(state.currentCoachId);
    const bookedToday = Object.values(state.bookings || {}).filter((b) => b && b.status === "booked").length;

    document.getElementById("hubCoachNameLabel").textContent = state.currentUser.clubName
      ? `${coachLabel} · ${state.currentUser.clubName}`
      : coachLabel;
    document.getElementById("hubLessonCount").textContent = `${myLessons.length}개`;
    document.getElementById("hubStudentCount").textContent = `${(state.students || []).length}명`;
    document.getElementById("hubTodayBookedCount").textContent = `${bookedToday}건`;

    const hubSel = document.getElementById("hubLessonSelect");
    hubSel.innerHTML = myLessons
      .map((l) => {
        const timeTxt = `${pad(l.startHour)}:00~${pad(l.endHour)}:00`;
        const wd = l.weekdaysLabel ? ` · ${l.weekdaysLabel}` : "";
        return `<option value="${esc(l.id)}" ${l.id === state.currentLessonId ? "selected" : ""}>${esc(l.title)} (${timeTxt}${esc(wd)})</option>`;
      })
      .join("");
    return;
  }

  coachReadyView.classList.add("hidden");

  // ========== STEP 1: Gate ("강사인가요? 수강생인가요?") ==========
  if (state.authStep === "gate") {
    gateView.classList.remove("hidden");
    actionView.classList.add("hidden");
    formView.classList.add("hidden");

    hero.classList.remove("role-inst", "role-admin");
    logoMark.textContent = "🏓";
    heroTitle.textContent = "강사인가요? 수강생인가요?";
    heroSub.textContent = "역할을 선택하면 맞춤 로그인·등록 화면으로 안내합니다.";

    // Show shared lesson badge if user arrived via a shared lesson link
    const sharedBanner = document.getElementById("gateSharedLessonBanner");
    const sharedLesson = state.urlLessonId
      ? state.lessons.find((l) => l.id === state.urlLessonId)
      : null;
    if (sharedLesson) {
      sharedBanner.innerHTML = `🔗 연결된 레슨: <strong>${esc(sharedLesson.title)}</strong> (${esc(fmtCoachLabel(sharedLesson.coachName))})`;
      sharedBanner.classList.remove("hidden");
    } else {
      sharedBanner.classList.add("hidden");
    }

    document.getElementById("authFooterHint").textContent =
      `전체 등록 현황: 강사 ${state.coaches.length}명 · 운영 레슨 ${state.lessons.length}개`;
    return;
  }

  const role = state.authRole; // student | instructor | superadmin
  const isAdminPick = role === "superadmin";
  const isInstPick = role === "instructor";
  const isStudPick = role === "student";

  // ========== STEP 2: Role Action Choice (로그인 vs 등록) ==========
  if (state.authStep === "action" && !isAdminPick) {
    gateView.classList.add("hidden");
    actionView.classList.remove("hidden");
    formView.classList.add("hidden");

    hero.classList.toggle("role-inst", isInstPick);
    hero.classList.remove("role-admin");
    logoMark.textContent = isInstPick ? "🎓" : "🙋";
    heroTitle.textContent = isInstPick ? "강사 메뉴 선택" : "수강생 메뉴 선택";
    heroSub.textContent = isInstPick
      ? "강사 로그인 또는 새 강사 등록을 선택하세요."
      : "수강생 로그인 또는 간편 수강생 등록을 선택하세요.";

    const roleBadge = document.getElementById("authActionRoleBadge");
    roleBadge.textContent = isInstPick ? "🎓 강사" : "🙋 수강생";
    roleBadge.className = `badge ${isInstPick ? "badge-indigo" : "badge-teal"}`;

    document.getElementById("chooseLoginBtn").className = `gate-action-card ${isInstPick ? "is-inst" : "is-stud"}`;
    document.getElementById("chooseSignupBtn").className = `gate-action-card ${isInstPick ? "is-inst" : "is-stud"}`;

    document.getElementById("chooseLoginTitle").textContent = isInstPick ? "강사 로그인" : "수강생 로그인";
    document.getElementById("chooseLoginSub").textContent = isInstPick
      ? "이미 등록된 이메일과 비밀번호로 로그인"
      : "등록된 이름과 PIN(4~6자리)으로 로그인";
    document.getElementById("chooseSignupIcon").textContent = isInstPick ? "✨" : "📝";
    document.getElementById("chooseSignupTitle").textContent = isInstPick ? "강사 등록" : "수강생 등록";
    document.getElementById("chooseSignupSub").textContent = isInstPick
      ? "새 강사 계정 생성 및 나만의 레슨실 개설"
      : "처음 방문하셨나요? 이름·PIN으로 간편 등록";
    return;
  }

  // ========== STEP 3: Login / Register Form ==========
  gateView.classList.add("hidden");
  actionView.classList.add("hidden");
  formView.classList.remove("hidden");

  const isSignup = isAdminPick ? !state.superAdmin : state.authMode === "signup";
  const useEmailAuth = isAdminPick || isInstPick;

  hero.classList.toggle("role-inst", isInstPick);
  hero.classList.toggle("role-admin", isAdminPick);
  logoMark.textContent = isAdminPick ? "🛡️" : isInstPick ? "🎓" : "🏓";

  if (isAdminPick) {
    heroTitle.textContent = state.superAdmin ? "최고 관리자 로그인" : "최고 관리자 최초 설정";
    heroSub.textContent = "Firebase 이메일 인증으로 전체 강사·레슨 권한을 통합 관리합니다.";
  } else if (isInstPick) {
    heroTitle.textContent = isSignup ? "강사 등록" : "강사 로그인";
    heroSub.textContent = isSignup
      ? "이메일·비밀번호와 첫 레슨 정보를 입력해 레슨실을 개설하세요."
      : "로그인 후 강사 화면 바로가기가 표시됩니다.";
  } else {
    heroTitle.textContent = isSignup ? "수강생 등록" : "수강생 로그인";
    heroSub.textContent = isSignup
      ? "담당 강사·레슨을 고르고 이름과 PIN 4~6자리로 간편 등록하세요."
      : "로그인하면 바로 수강생 예약·달력 화면으로 이동합니다.";
  }

  const backBtn = document.getElementById("authBackFromFormBtn");
  backBtn.textContent = isAdminPick ? "← 처음으로" : "← 이전";

  const quickSwitch = document.getElementById("authQuickSwitchModeBtn");
  quickSwitch.classList.toggle("hidden", isAdminPick);
  if (!isAdminPick) {
    quickSwitch.textContent = isSignup
      ? isInstPick ? "이미 등록하셨나요? 강사 로그인" : "이미 등록하셨나요? 수강생 로그인"
      : isInstPick ? "처음이신가요? 강사 등록" : "처음이신가요? 수강생 등록";
  }

  // Toggle form sections
  document.getElementById("authStudentPickerWrap").classList.toggle("hidden", !isStudPick);
  document.getElementById("authCoachSelectWrap").classList.toggle(
    "hidden",
    !(isInstPick && !isSignup && state.coaches.some((c) => c.email))
  );
  document.getElementById("authCoachSignupFields").classList.toggle("hidden", !(isInstPick && isSignup));
  document.getElementById("authStudentSignupFields").classList.toggle("hidden", !(isStudPick && isSignup));

  const showName = isStudPick || isSignup;
  document.getElementById("authNameWrap").classList.toggle("hidden", !showName);
  document.getElementById("authNameInput").required = showName;
  document.getElementById("authNameLabel").textContent = isAdminPick
    ? "최고 관리자 이름 *"
    : isInstPick
    ? "강사 이름 *"
    : "수강생 이름 *";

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
        "등록된 강사가 없습니다. 첫 화면에서 [강사입니다 → 강사 등록]으로 먼저 개설해 주세요.";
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

  // Populate Instructor login quick picker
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
    submitBtn.textContent = isSignup ? "강사 등록 완료" : "강사 로그인";
    submitBtn.className = "btn btn-indigo btn-block";
  } else {
    submitBtn.textContent = isSignup ? "수강생 등록 및 입장" : "수강생 로그인";
    submitBtn.className = "btn btn-primary btn-block";
  }
}

export function bindAuthEvents() {
  // Step 1: Gate buttons
  document.getElementById("gateCoachBtn").onclick = () => {
    state.authRole = "instructor";
    state.authStep = "action";
    renderAuthView();
  };
  document.getElementById("gateStudentBtn").onclick = () => {
    state.authRole = "student";
    state.authStep = "action";
    renderAuthView();
  };
  document.getElementById("pickAdminBtn").onclick = () => {
    state.authRole = "superadmin";
    state.authStep = "form";
    if (state.superAdmin?.email) {
      document.getElementById("authEmailInput").value = state.superAdmin.email;
    }
    renderAuthView();
  };

  // Step 2: Action choice buttons
  document.getElementById("authBackToGateBtn").onclick = () => {
    state.authStep = "gate";
    renderAuthView();
  };
  document.getElementById("chooseLoginBtn").onclick = () => {
    state.authMode = "login";
    state.authStep = "form";
    renderAuthView();
  };
  document.getElementById("chooseSignupBtn").onclick = () => {
    state.authMode = "signup";
    state.authStep = "form";
    renderAuthView();
  };

  // Step 3: Form navigation
  document.getElementById("authBackFromFormBtn").onclick = () => {
    state.authStep = state.authRole === "superadmin" ? "gate" : "action";
    renderAuthView();
  };
  document.getElementById("authQuickSwitchModeBtn").onclick = () => {
    state.authMode = state.authMode === "login" ? "signup" : "login";
    renderAuthView();
  };

  // Step 4: Instructor Post-Login Hub buttons
  document.getElementById("hubLessonSelect").onchange = (e) => {
    selectLesson(e.target.value);
  };
  document.getElementById("goCoachScreenBtn").onclick = () => {
    const selId = document.getElementById("hubLessonSelect").value || state.currentLessonId;
    enterCoachWorkspace("schedule", selId);
  };
  document.getElementById("hubGoStudentsBtn").onclick = () => {
    const selId = document.getElementById("hubLessonSelect").value || state.currentLessonId;
    enterCoachWorkspace("students", selId);
  };
  document.getElementById("hubGoCalendarBtn").onclick = () => {
    const selId = document.getElementById("hubLessonSelect").value || state.currentLessonId;
    enterCoachWorkspace("calendar", selId);
  };
  document.getElementById("hubLogoutBtn").onclick = async () => {
    await logoutUser();
  };

  // Form pickers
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

  // Form submit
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
          toast(`${fmtCoachLabel(name)}님 등록 완료! 아래 [강사 화면 바로가기]를 눌러 시작하세요.`, "success");
        } else {
          await loginCoach({ email, password });
          toast(`${fmtCoachLabel(state.currentUser?.name)}님 로그인 완료!`, "success");
        }
      } else {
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
          toast(`${name}님 등록 완료! 수강생 화면으로 이동합니다.`, "success");
        } else {
          await loginStudent({ lessonId, name, pin });
          toast(`${name}님 환영합니다!`, "success");
        }
      }
      document.getElementById("authForm").reset();
    } catch (err) {
      toast(err.message || "로그인/등록 처리 중 오류가 발생했습니다.", "error");
    }
  };
}
