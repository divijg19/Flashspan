import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserRuntime } from "../runtime/browser";
import {
	MAX_REPAY_MS,
	nextDelayMs,
	REANCHOR_AFTER_MS,
	REPAY_FRACTION,
} from "../timing";

describe("flash timing: uniform exposure with continuous replacement", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
	});

	afterEach(async () => {
		await browserRuntime.stopSession();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("schedules countdown and uniform flashes with no blank between them", async () => {
		await browserRuntime.setSoundEnabled(false);

		const countdowns: Array<{ value: string; at: number }> = [];
		const shows: Array<{ index: number; at: number }> = [];
		const clears: number[] = [];
		let completedAt: number | null = null;

		await browserRuntime.onCountdownTick((value) => {
			countdowns.push({ value, at: Date.now() });
		});
		await browserRuntime.onShowNumber((payload) => {
			shows.push({ index: payload.index, at: Date.now() });
		});
		await browserRuntime.onClearScreen(() => {
			clears.push(Date.now());
		});
		await browserRuntime.onSessionComplete(() => {
			completedAt = Date.now();
		});

		await browserRuntime.startSession({
			digits_per_number: 1,
			number_duration_s: 0.5,
			total_numbers: 2,
			allow_negative_numbers: false,
		});

		// Countdown ticks at 0 / 1000 / 2000.
		await vi.advanceTimersByTimeAsync(0);
		expect(countdowns).toEqual([{ value: "3", at: 0 }]);
		await vi.advanceTimersByTimeAsync(1000);
		expect(countdowns.map((c) => c.value)).toEqual(["3", "2"]);
		await vi.advanceTimersByTimeAsync(1000);
		expect(countdowns.map((c) => c.value)).toEqual(["3", "2", "1"]);

		// 1000ms tick + 100ms pre-flash settle -> first show at 3100.
		await vi.advanceTimersByTimeAsync(1100);
		expect(shows).toEqual([{ index: 1, at: 3100 }]);

		// Continuous replacement: the second number takes the first one's place
		// exactly one exposure later. There is no clear event in between — only
		// the global clear at session start and the one after the last number.
		await vi.advanceTimersByTimeAsync(500);
		expect(shows).toEqual([
			{ index: 1, at: 3100 },
			{ index: 2, at: 3600 },
		]);
		expect(clears).toEqual([0]);

		// Uniform 500ms exposure for the second flash too, then the closing
		// clear and completion with no trailing gap.
		await vi.advanceTimersByTimeAsync(500);
		expect(clears).toEqual([0, 4100]);
		expect(completedAt).toBe(4100);
	});

	it("schedules large sessions without upfront generation", async () => {
		await browserRuntime.setSoundEnabled(false);

		const shows: Array<{ index: number; at: number }> = [];
		const completion: {
			current: { numbers: number[]; sum: number } | null;
		} = { current: null };

		await browserRuntime.onShowNumber((payload) => {
			shows.push({ index: payload.index, at: Date.now() });
		});
		await browserRuntime.onSessionComplete((payload) => {
			completion.current = { numbers: payload.numbers, sum: payload.sum };
		});

		// startSession returns before any event fires: the chain is armed but
		// nothing is scheduled beyond the single next timer. The local planner
		// *does* generate its 500 numbers eagerly here, so what this pins is the
		// absence of a timer fan-out rather than an absence of upfront work.
		const started = await browserRuntime.startSession({
			digits_per_number: 1,
			number_duration_s: 0.1,
			total_numbers: 500,
			allow_negative_numbers: false,
		});
		expect(started).not.toBeNull();
		expect(shows).toEqual([]);
		expect(started?.effective_config.total_numbers).toBe(500);

		// Early events keep exact golden times: one exposure per number, no gap.
		await vi.advanceTimersByTimeAsync(3100);
		expect(shows[0]).toEqual({ index: 1, at: 3100 });
		await vi.advanceTimersByTimeAsync(100);
		expect(shows[1]).toEqual({ index: 2, at: 3200 });

		// The chained driver runs the full session to identical completion:
		// 3100 + 500 * 100.
		await vi.advanceTimersByTimeAsync(50000 - 100);
		if (completion.current === null) {
			throw new Error("large session did not complete");
		}
		expect(completion.current.numbers).toHaveLength(500);
		expect(completion.current.sum).toBe(
			completion.current.numbers.reduce((s, n) => s + n, 0),
		);
	});
});

describe("nextDelayMs: bounded repayment with re-anchoring", () => {
	it("pins the shared constants (mirrored in core/timing.rs)", () => {
		expect(MAX_REPAY_MS).toBe(25);
		expect(REPAY_FRACTION).toBe(0.1);
		expect(REANCHOR_AFTER_MS).toBe(1000);
	});

	it("waits the full remaining interval when on time", () => {
		expect(nextDelayMs(500, 0, 500)).toEqual({
			delayMs: 500,
			anchorShiftMs: 0,
		});
	});

	it("repays small lateness in full, within the cap", () => {
		// 3ms late for a target 500ms out: the wait shrinks by those 3ms.
		expect(nextDelayMs(500, 3, 500)).toEqual({
			delayMs: 497,
			anchorShiftMs: 0,
		});
	});

	it("floors the wait at interval minus the cap when lateness exceeds it", () => {
		// 200ms late: at most 25ms is repaid this step.
		expect(nextDelayMs(500, 200, 500)).toEqual({
			delayMs: 475,
			anchorShiftMs: 0,
		});
		// The cap is also at most 10% of the interval (100ms → 10ms).
		expect(nextDelayMs(100, 90, 100)).toEqual({
			delayMs: 90,
			anchorShiftMs: 0,
		});
	});

	it("never waits negative, however late (within the re-anchor threshold)", () => {
		expect(nextDelayMs(500, 999, 500).delayMs).toBe(475);
	});

	it("re-anchors after a stall: full interval, anchor shifted past the next target", () => {
		// 6000ms of debt against a 500ms interval: wait a full interval and
		// shift the anchor so the next target is one interval from now —
		// subsequent targets then stay a full interval apart.
		expect(nextDelayMs(500, 10_500, 500)).toEqual({
			delayMs: 500,
			anchorShiftMs: 10_500,
		});
	});

	it("handles the zero interval at the head of the chain", () => {
		expect(nextDelayMs(1000, 1000, 0)).toEqual({
			delayMs: 0,
			anchorShiftMs: 0,
		});
	});
});
