"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { XIcon } from "../Icons";

type Said = { id: number; text: string; tone?: "ok" | "error"; action?: { label: string; run: () => unknown } };
type Say = (text: string, options?: Omit<Said, "id" | "text">) => void;

const ToastContext = createContext<Say>(() => {});
/** Says what just happened at the foot of the screen, with an optional way back ("Undo"). */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState<Said | null>(null);
  const [held, setHeld] = useState(false);
  const next = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const say = useCallback<Say>((text, options) => setSaid({ id: ++next.current, text, ...options }), []);
  useEffect(() => {
    if (!said || held) return;
    const t = setTimeout(() => setSaid(null), said.action ? 9000 : 5000);
    return () => clearTimeout(t);
  }, [said, held]);
  // In the top layer, so it also shows over an open panel.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof el.showPopover !== "function") return;
    if (el.matches(":popover-open")) el.hidePopover();
    if (said) el.showPopover();
  }, [said]);
  const value = useMemo(() => say, [say]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live={said?.tone === "error" ? "assertive" : "polite"} className="sr-only">
        {said?.text}
      </div>
      <div
        ref={box}
        popover="manual"
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
        className="fixed inset-auto bottom-[calc(var(--tabs)+1rem)] left-1/2 m-0 w-max max-w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 rounded-row border-0 bg-accent p-0 text-on-accent shadow-menu tablet:left-[calc(50%+var(--rail)/2)]"
      >
        {said && (
          <div className="flex min-h-12 items-center gap-4 py-1.5 pr-1.5 pl-5">
            <p className="py-1.5 text-sm font-medium">{said.text}</p>
            {said.action && (
              <button
                type="button"
                className="min-h-11 flex-none px-1 text-sm font-semibold underline underline-offset-[3px] focus-visible:outline-current"
                onClick={() => {
                  const { run } = said.action!;
                  setSaid(null);
                  void run();
                }}
              >
                {said.action.label}
              </button>
            )}
            <button type="button" aria-label="Close message" onClick={() => setSaid(null)} className="grid size-11 flex-none place-items-center rounded-input focus-visible:outline-current">
              <XIcon size={18} />
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
