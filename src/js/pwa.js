import { toast } from "./utils.js";

let deferredInstallPrompt = null;
let swRegistration = null;
let onPwaChange = () => {};

export function setPwaStateCallback(cb) {
  onPwaChange = cb;
}

export function isRunningStandalone() {
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    window.navigator.standalone === true
  );
}

export function isIOSDevice() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
}

export function canTriggerInstallUI() {
  if (isRunningStandalone()) return false;
  return Boolean(deferredInstallPrompt) || isIOSDevice();
}

export function getSwRegistration() {
  return swRegistration;
}

export async function initPWA() {
  if ("serviceWorker" in navigator) {
    try {
      swRegistration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    } catch (_) {
      swRegistration = null;
    }
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    onPwaChange();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    toast("📲 홈 화면에 앱이 설치되었습니다!", "success");
    onPwaChange();
  });

  onPwaChange();
}

export async function triggerPwaInstall(openIosGuideModalFn) {
  if (isRunningStandalone()) {
    toast("이미 설치된 앱 모드로 실행 중입니다.", "info");
    return;
  }
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result.outcome === "accepted") {
        toast("홈 화면에 앱을 설치하고 있습니다...", "success");
      }
      deferredInstallPrompt = null;
      onPwaChange();
      return;
    } catch (_) {}
  }

  if (typeof openIosGuideModalFn === "function") {
    openIosGuideModalFn();
  }
}
