import { useCallback, useEffect, useRef, useState } from "react";

/** Keep fullscreen chart navigation local and restore the opening control on exit. */
export function useChartFullscreen() {
  const frameRef = useRef<HTMLDivElement>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const toggleFullscreen = useCallback(() => setIsMaximized(value => !value), []);

  useEffect(() => {
    if (!isMaximized) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const frame = frameRef.current;
    const openingControl = frame?.querySelector<HTMLElement>("[data-chart-fullscreen]");
    openingControl?.focus({ preventScroll: true });

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setIsMaximized(false);
      } else if (event.key === "Tab" && frame) {
        const controls = Array.from(frame.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]',
        )).filter(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
        const first = controls[0], last = controls[controls.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (!frame.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      if (openingControl?.isConnected) openingControl.focus({ preventScroll: true });
      else if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [isMaximized]);

  return { frameRef, isMaximized, toggleFullscreen };
}
