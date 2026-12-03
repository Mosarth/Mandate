import { useEffect, useRef, useState } from "react";

interface DigitalTokenCounterProps {
  /** Target numeric value to display and animate toward. */
  value: number;
  /** Optional suffix displayed after the number (e.g., "USDC", "MNDT"). */
  suffix?: string;
  /** Optional prefix displayed before the number (e.g., "$"). */
  prefix?: string;
  /** Minimum decimal digits to show (defaults to 2 for steady digital digits). */
  minimumFractionDigits?: number;
  /** Maximum decimal digits to show (defaults to 4). */
  maximumFractionDigits?: number;
  /** When false (e.g., before first on-chain sync), snaps immediately without flashing a delta. */
  animateChanges?: boolean;
  /** Duration of the digital roll animation in ms. */
  durationMs?: number;
  /** Whether to show an inline + / - delta pill when the value changes. */
  showDelta?: boolean;
  /** Compact styling for table cells or sidebar strips. */
  compact?: boolean;
  /** "device" renders segmented digital-readout cells that illuminate while counting up/down. */
  variant?: "inline" | "device";
  /** Additional class names for the numeric readout. */
  className?: string;
}

export function DigitalTokenCounter({
  value,
  suffix = "",
  prefix = "",
  minimumFractionDigits = 2,
  maximumFractionDigits = 4,
  animateChanges = true,
  durationMs = 1550,
  showDelta = true,
  compact = false,
  variant = "inline",
  className = "",
}: DigitalTokenCounterProps) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const [isRolling, setIsRolling] = useState<boolean>(false);
  const [deltaState, setDeltaState] = useState<{
    amount: number;
    direction: "up" | "down";
    active: boolean;
  } | null>(null);

  const displayValueRef = useRef<number>(safeTarget);
  const lastTargetRef = useRef<number>(safeTarget);
  const hasSyncedRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const delayTimerRef = useRef<number | null>(null);
  const badgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!animateChanges) {
      displayValueRef.current = safeTarget;
      lastTargetRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    if (!hasSyncedRef.current) {
      hasSyncedRef.current = true;
      displayValueRef.current = safeTarget;
      lastTargetRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const from = displayValueRef.current;
    const diff = safeTarget - from;
    const targetDiff = safeTarget - lastTargetRef.current;
    lastTargetRef.current = safeTarget;

    if (Math.abs(diff) < 1e-6) {
      displayValueRef.current = safeTarget;
      setDisplayValue(safeTarget);
      return;
    }

    const direction: "up" | "down" = diff > 0 ? "up" : "down";
    const shownDelta = Math.abs(targetDiff) >= 1e-6 ? targetDiff : diff;
    setDeltaState({ amount: shownDelta, direction, active: true });
    setIsRolling(true);

    if (badgeTimerRef.current !== null) {
      window.clearTimeout(badgeTimerRef.current);
    }
    badgeTimerRef.current = window.setTimeout(() => {
      setDeltaState((prev) => (prev ? { ...prev, active: false } : null));
    }, 10000);

    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }

    // Small 160ms lead-in so viewers see the roll begin right after modal close
    delayTimerRef.current = window.setTimeout(() => {
      const startTime = performance.now();
      const tick = (now: number) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        // Smooth ease-out quartic digital odometer roll
        const eased = 1 - Math.pow(1 - progress, 4);
        const nextVal = progress >= 1 ? safeTarget : from + diff * eased;
        displayValueRef.current = nextVal;
        setDisplayValue(nextVal);
        if (progress < 1) {
          rafRef.current = window.requestAnimationFrame(tick);
        } else {
          setIsRolling(false);
          rafRef.current = null;
        }
      };
      rafRef.current = window.requestAnimationFrame(tick);
    }, 160);

    return () => {
      if (delayTimerRef.current !== null) window.clearTimeout(delayTimerRef.current);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [safeTarget, animateChanges, durationMs]);

  useEffect(() => {
    return () => {
      if (delayTimerRef.current !== null) window.clearTimeout(delayTimerRef.current);
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (badgeTimerRef.current !== null) window.clearTimeout(badgeTimerRef.current);
    };
  }, []);

  const formatted = displayValue.toLocaleString(undefined, {
    minimumFractionDigits,
    maximumFractionDigits,
  });

  const activeUp = deltaState?.active && deltaState.direction === "up";
  const activeDown = deltaState?.active && deltaState.direction === "down";

  const flashTextClass = activeUp
    ? "text-emerald-500 dark:text-emerald-400"
    : activeDown
    ? "text-amber-500 dark:text-amber-400"
    : "";

  const deltaFormatted = deltaState
    ? `${deltaState.amount > 0 ? "+" : "-"}${Math.abs(deltaState.amount).toLocaleString(undefined, {
        minimumFractionDigits: Math.min(2, maximumFractionDigits),
        maximumFractionDigits,
      })}`
    : "";

  if (variant === "device") {
    const chars = `${prefix}${formatted}`.split("");
    const frameClass = activeUp
      ? "border-emerald-500/60 bg-emerald-500/10 shadow-[0_0_16px_rgba(16,185,129,0.22)]"
      : activeDown
      ? "border-amber-500/60 bg-amber-500/10 shadow-[0_0_16px_rgba(245,158,11,0.22)]"
      : "border-border bg-muted/45";

    return (
      <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 sm:gap-2">
        <span
          className={`inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border px-1.5 py-0.5 font-mono tabular-nums transition-all duration-300 sm:px-2 sm:py-1 ${frameClass} ${className}`}
        >
          {chars.map((ch, idx) => {
            const isDigit = ch >= "0" && ch <= "9";
            if (!isDigit) {
              return (
                <span key={`${idx}-${ch}`} className={`px-0.5 opacity-75 ${flashTextClass}`}>
                  {ch}
                </span>
              );
            }
            return (
              <span
                key={idx}
                className={`inline-flex min-w-[0.72em] items-center justify-center rounded-[4px] bg-background/85 px-[3px] py-[1px] text-center shadow-2xs ring-1 ring-inset transition-all duration-200 ${
                  activeUp
                    ? "ring-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                    : activeDown
                    ? "ring-amber-500/40 text-amber-600 dark:text-amber-400"
                    : "ring-border/70 text-foreground"
                } ${isRolling ? "scale-[1.03]" : ""}`}
              >
                {ch}
              </span>
            );
          })}
          {suffix && (
            <span className="ml-1.5 text-[0.58em] font-semibold uppercase tracking-wider text-muted-foreground">
              {suffix}
            </span>
          )}
        </span>
        {showDelta && deltaState?.active && (
          <span
            aria-live="polite"
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums transition-all duration-300 ${
              deltaState.direction === "up"
                ? "border border-emerald-500/45 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "border border-amber-500/45 bg-amber-500/15 text-amber-600 dark:text-amber-400"
            }`}
          >
            <span>{deltaState.direction === "up" ? "▲" : "▼"}</span>
            <span>
              {deltaFormatted}
              {suffix ? ` ${suffix}` : ""}
            </span>
          </span>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-1.5">
      <span
        className={`font-mono tabular-nums tracking-tight transition-colors duration-300 ${flashTextClass} ${className}`}
      >
        {prefix}
        {formatted}
        {suffix ? ` ${suffix}` : ""}
      </span>
      {showDelta && deltaState?.active && (
        <span
          aria-live="polite"
          className={`inline-flex items-center gap-0.5 rounded-full font-mono font-semibold tabular-nums transition-all duration-300 ${
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
          } ${
            deltaState.direction === "up"
              ? "border border-emerald-500/35 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              : "border border-amber-500/35 bg-amber-500/15 text-amber-600 dark:text-amber-400"
          }`}
        >
          <span>{deltaState.direction === "up" ? "▲" : "▼"}</span>
          <span>
            {deltaFormatted}
            {suffix && !compact ? ` ${suffix}` : ""}
          </span>
        </span>
      )}
    </span>
  );
}
