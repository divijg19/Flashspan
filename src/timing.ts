/**
 * Flash-timing constants, declared once and imported by every consumer so the
 * Rust and TypeScript schedules cannot drift apart.
 *
 * The authoritative values all live in `src-tauri/src/core/timing.rs`. This
 * module mirrors them for the browser; `flashTiming.test.ts` and the Rust timing
 * tests pin the same numbers on both sides, and `wasmParity.test.ts` exercises
 * the WASM planner that carries them.
 */

/** Number of countdown ticks. Rust: `COUNTDOWN_FROM` in `core/timing.rs`. */
export const COUNTDOWN_FROM = 3;

/** The displayed countdown values, counting down from `COUNTDOWN_FROM`. */
export const COUNTDOWN_TICKS = [3, 2, 1] as const;

/** Length of each countdown tick in milliseconds. Rust: `COUNTDOWN_TICK_MS`. */
export const COUNTDOWN_TICK_MS = 1000;

/**
 * Pre-flash pause after the final countdown tick before the first number. Rust:
 * `PRE_FLASH_SETTLE_MS`. It must not extend the first number's exposure.
 */
export const PRE_FLASH_SETTLE_MS = 100;

/** Rust: `MAX_REPAY_MS` in `core/timing.rs`. */
export const MAX_REPAY_MS = 25;

/** Rust: `REPAY_FRACTION` in `core/timing.rs`. */
export const REPAY_FRACTION = 0.1;

/** Rust: `REANCHOR_AFTER_MS` in `core/timing.rs`. */
export const REANCHOR_AFTER_MS = 1000;

export interface NextDelay {
	delayMs: number;
	/** Added to the session anchor when the schedule re-anchors. */
	anchorShiftMs: number;
}

/**
 * Delay before the event scheduled at `targetMs`, given `nowMs` on the same
 * monotonic clock and the interval since the previous event.
 *
 * Lateness is repaid at most `min(MAX_REPAY_MS, REPAY_FRACTION * intervalMs)`
 * per step, so no exposure ever falls below that floor and systematic
 * per-step overhead cannot accumulate drift. Lateness beyond
 * `REANCHOR_AFTER_MS` (a stall, not overhead) re-anchors instead: the caller
 * shifts its anchor by `anchorShiftMs`, the next target lands a full interval
 * out, and the session stretches by the stall exactly once — no catch-up
 * burst, no unseen number.
 */
export function nextDelayMs(
	targetMs: number,
	nowMs: number,
	intervalMs: number,
): NextDelay {
	const debtMs = nowMs - targetMs;
	if (debtMs > REANCHOR_AFTER_MS) {
		return { delayMs: intervalMs, anchorShiftMs: debtMs + intervalMs };
	}
	const capMs = Math.min(MAX_REPAY_MS, intervalMs * REPAY_FRACTION);
	return {
		delayMs: Math.max(targetMs - nowMs, intervalMs - capMs),
		anchorShiftMs: 0,
	};
}

/**
 * Numbers replace one another continuously during a session: there is no
 * inter-number gap and no blank step. Rust: `core/timing.rs`.
 */
