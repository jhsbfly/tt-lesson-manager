import { copyText, toast } from "./utils.js";

const ESCAPE_SESSION_KEY = "ttm_v4_inapp_escaped";

export function detectInAppBrowser() {
  const ua = navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);

  if (/KAKAOTALK/i.test(ua)) return { inApp: true, name: "카카오톡", code: "kakao", isIOS, isAndroid };
  if (/NAVER\(|NaverApp|NAVER/i.test(ua)) return { inApp: true, name: "네이버 앱", code: "naver", isIOS, isAndroid };
  if (/Line\//i.test(ua)) return { inApp: true, name: "라인", code: "line", isIOS, isAndroid };
  if (/Instagram|FBAN|FBAV|BAND/i.test(ua)) return { inApp: true, name: "인앱 브라우저", code: "other", isIOS, isAndroid };
  return { inApp: false, name: "", code: "", isIOS, isAndroid };
}

export function launchExternalBrowser(info = detectInAppBrowser()) {
  const url = window.location.href;
  const noProto = url.replace(/^https?:\/\//i, "");
  const scheme = window.location.protocol === "http:" ? "http" : "https";

  if (info.code === "kakao") {
    // Works on both Android and iOS KakaoTalk
    window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`;
    return true;
  }

  if (info.isAndroid) {
    // Android Chrome intent (works reliably in Naver, Band, Instagram, etc.)
    window.location.href =
      `intent://${noProto}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
    return true;
  }

  return false;
}

export function initInAppEscape() {
  const info = detectInAppBrowser();
  if (!info.inApp) return info;

  // Attempt one automatic escape per session for KakaoTalk (Android/iOS) & Android Naver/Others
  const alreadyTried = sessionStorage.getItem(ESCAPE_SESSION_KEY) === "1";
  if (!alreadyTried && (info.code === "kakao" || info.isAndroid)) {
    sessionStorage.setItem(ESCAPE_SESSION_KEY, "1");
    setTimeout(() => {
      launchExternalBrowser(info);
    }, 120);
  }

  renderInAppBanner(info);
  return info;
}

function renderInAppBanner(info) {
  const banner = document.getElementById("inAppEscapeBanner");
  if (!banner) return;

  const iosNaverHint =
    info.isIOS && info.code !== "kakao"
      ? `아이폰 ${info.name}에서는 우측 하단 <strong>··· (또는 공유)</strong> → <strong>Safari로 열기</strong>를 눌러 주세요.`
      : `${info.name} 내장 브라우저에서는 알림음·화면 유지·홈 화면 설치가 제한될 수 있습니다.`;

  banner.innerHTML = `
    <div class="inapp-text">
      <strong>🌐 외부 브라우저 권장 (${info.name} 감지됨)</strong>
      <span>${iosNaverHint}</span>
    </div>
    <div class="inline-wrap">
      ${info.code === "kakao" || info.isAndroid ? `<button class="btn btn-xs btn-indigo" id="inAppOpenExtBtn" type="button">크롬/사파리로 열기</button>` : ""}
      <button class="btn btn-xs" id="inAppCopyUrlBtn" type="button">주소 복사</button>
      <button class="btn btn-xs" id="inAppDismissBtn" type="button">닫기</button>
    </div>
  `;
  banner.classList.remove("hidden");

  document.getElementById("inAppOpenExtBtn")?.addEventListener("click", () => {
    launchExternalBrowser(info);
  });
  document.getElementById("inAppCopyUrlBtn")?.addEventListener("click", async () => {
    const ok = await copyText(window.location.href);
    toast(ok ? "주소가 복사되었습니다. 사파리/크롬 주소창에 붙여넣으세요!" : "복사 실패", "success");
  });
  document.getElementById("inAppDismissBtn")?.addEventListener("click", () => {
    banner.classList.add("hidden");
  });
}
