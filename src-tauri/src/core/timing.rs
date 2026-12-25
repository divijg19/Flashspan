//! Authoritative flash-timing budget.
//!
//! Every executor (native session worker, browser scheduler) must realize
//! exactly this schedule. The browser mirrors these values in `src/timing.ts`
//! (a single module imported by both `src/runtime/browser.ts` and `src/App.tsx`);
//! changing any value here requires changing that module and updating the
//! schedule tests on both sides (`engine.rs` timing tests,
//! `src/__tests__/flashTiming.test.ts`).
//!
//! ```text
//! countdown("3") --1000ms--> countdown("2") --1000ms--> countdown("1")
//!     --1000ms + PRE_FLASH_SETTLE_MS (100ms)--> show(1)
//!     --number_duration_ms--> show(2) --> ...
//!     --number_duration_ms--> complete
//! ```
//!
//! Invariants:
//! - I1: every `show(i) -> show(i+1)` is at least the configured number
//!   duration minus the bounded repayment cap ([`MAX_REPAY_MS`] /
//!   [`REPAY_FRACTION`], whichever is smaller), including the first flash
//!   (no first-flash bonus). Lateness is repaid within that cap per step
//!   instead of accumulating as permanent drift; lateness beyond
//!   [`REANCHOR_AFTER_MS`] re-anchors the schedule (see [`next_delay`])
//!   rather than being repaid.
//! - I2: numbers replace one another continuously: no blank frame, no extra
//!   delay, and no two events share a timestamp. This is the continuous
//!   replacement policy used by competitive flash-number presentations.
//! - I3: the pre-first-flash settle is a pause *before* exposure, never an
//!   extension of it.

/// Number of countdown ticks ("3", "2", "1").
pub const COUNTDOWN_FROM: u32 = 3;

/// Gap between consecutive countdown ticks (ms).
pub const COUNTDOWN_TICK_MS: u64 = 1000;

/// Pause after the final countdown tick, before the first flash (ms).
/// Absorbs the fullscreen-transition grace so the first number paints late
/// rather than short.
pub const PRE_FLASH_SETTLE_MS: u64 = 100;

/// Most lateness one step may repay (ms). Mirrored in `src/timing.ts`.
pub const MAX_REPAY_MS: u64 = 25;

/// Most lateness one step may repay, as a fraction of its interval. Mirrored
/// in `src/timing.ts`.
pub const REPAY_FRACTION: f64 = 0.1;

/// Lateness beyond this (ms) is a stall, not overhead: re-anchor. Mirrored
/// in `src/timing.ts`.
pub const REANCHOR_AFTER_MS: u64 = 1000;

/// The result of [`next_delay`]: how long to wait, and any anchor shift the
/// caller must apply before computing later targets.
#[derive(Debug, PartialEq, Eq)]
pub struct NextDelay {
    pub delay: std::time::Duration,
    pub anchor_shift: std::time::Duration,
}

/// Delay before the event scheduled at `target`, given `now` on the same
/// monotonic clock and the interval since the previous event.
///
/// Lateness is repaid at most `min(MAX_REPAY_MS, REPAY_FRACTION * interval)`
/// per step, so no exposure ever falls below that floor and systematic
/// per-step overhead cannot accumulate drift. Lateness beyond
/// `REANCHOR_AFTER_MS` re-anchors instead: the caller shifts its anchor by
/// `anchor_shift`, the next target lands a full interval out, and the
/// session stretches by the stall exactly once — no catch-up burst, no
/// unseen number.
#[must_use]
pub fn next_delay(
    target: std::time::Instant,
    now: std::time::Instant,
    interval: std::time::Duration,
) -> NextDelay {
    let debt = now.saturating_duration_since(target);
    if debt > std::time::Duration::from_millis(REANCHOR_AFTER_MS) {
        return NextDelay {
            delay: interval,
            anchor_shift: debt + interval,
        };
    }
    let cap = interval
        .mul_f64(REPAY_FRACTION)
        .min(std::time::Duration::from_millis(MAX_REPAY_MS));
    let floor = interval.saturating_sub(cap);
    NextDelay {
        delay: target.saturating_duration_since(now).max(floor),
        anchor_shift: std::time::Duration::ZERO,
    }
}
