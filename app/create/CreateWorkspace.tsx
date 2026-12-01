"use client";

import type { MouseEvent, PointerEvent, ReactNode } from "react";
import styles from "./create.module.css";

const reducedMotion = "(prefers-reduced-motion: reduce)";

function trackPointer(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse" || window.matchMedia(reducedMotion).matches) return;
  const stage = event.currentTarget;
  const bounds = stage.getBoundingClientRect();
  stage.style.setProperty("--light-x", `${event.clientX - bounds.left}px`);
  stage.style.setProperty("--light-y", `${event.clientY - bounds.top}px`);
  stage.dataset.pointerLight = "on";
}

function tapFeedback(event: MouseEvent<HTMLElement>) {
  if (!event.detail || !(event.target instanceof Element)) return;
  const control = event.target.closest("button, [role='button']");
  if (!control || control.matches(":disabled, [aria-disabled='true']")) return;
  if (!window.matchMedia(reducedMotion).matches) navigator.vibrate?.(12);
}

export function CreateWorkspace({ children }: { children: ReactNode }) {
  return (
    <main className={`${styles.workspace} flex-1`}
      onPointerMove={trackPointer}
      onPointerLeave={(event) => { delete event.currentTarget.dataset.pointerLight; }}
      onClick={tapFeedback}>
      <div className={styles.light} aria-hidden="true" />
      <div className={styles.studio}>{children}</div>
    </main>
  );
}
