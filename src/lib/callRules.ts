// ─────────────────────────────────────────────────────────────────────────────
// Call rules shared by every screen that flags or displays fake calls.
// One source of truth — do not hardcode a different threshold anywhere else.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A call shorter than this many seconds is flagged as a potential fake call.
 * Chosen by Ricky: 12 seconds (neither the old 5s nor the old 10s).
 */
export const FAKE_CALL_THRESHOLD_SECONDS = 12;

/** True when a call of `durationSeconds` counts as a potential fake call. */
export const isFakeCall = (durationSeconds: number): boolean =>
  durationSeconds < FAKE_CALL_THRESHOLD_SECONDS;
