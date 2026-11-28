// Config for the offline fixture run: same as the real config, but with short
// waits so the test finishes quickly. Never use this for real measurements.
import base from '../config.js';

export default {
  ...base,
  delayBetweenPageLoadsMs: 200,
  navigationTimeoutMs: 4000,
  loadEventTimeoutMs: 3000,
  networkIdleTimeoutMs: 3000,
  settleDelayMs: 300,
  postScrollSettleMs: 200,
  bannerWaitMs: 2000,
  bannerCloseTimeoutMs: 1500,
  scroll: { ...base.scroll, stepPauseMs: 50 },
};
