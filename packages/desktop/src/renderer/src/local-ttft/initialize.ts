import { LocalTtftObserver, setLocalTtftObserver } from "@zcode/ui";

/** 装配只写本地日志的首字耗时观测器。 */
export function initializeDesktopLocalTtft(): () => void {
  const observer = new LocalTtftObserver(
    () => {},
    undefined,
    undefined,
    () => document.visibilityState === "visible" && document.hasFocus(),
  );
  observer.enabled = true;
  observer.logLocally = true;
  observer.localOnly = true;
  setLocalTtftObserver(observer);
  const flush = () => {
    observer.sampleClock();
    observer.expire();
  };
  const background = () => observer.background();
  const foreground = () => {
    if (document.visibilityState === "visible") observer.foreground();
  };
  const visibility = () => {
    if (document.visibilityState !== "visible") background();
    else foreground();
  };
  if (!document.hasFocus() || document.visibilityState !== "visible") background();
  window.addEventListener("blur", background);
  window.addEventListener("focus", foreground);
  document.addEventListener("visibilitychange", visibility);
  const timer = setInterval(flush, 1000);
  return () => {
    observer.interrupt();
    flush();
    clearInterval(timer);
    setLocalTtftObserver(undefined);
    window.removeEventListener("blur", background);
    window.removeEventListener("focus", foreground);
    document.removeEventListener("visibilitychange", visibility);
  };
}
