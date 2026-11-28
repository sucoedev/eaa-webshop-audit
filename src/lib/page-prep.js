// Getting a page into a stable, fully loaded state before it is scanned.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wait for the page to settle after a navigation (or after the consent click,
 * which may reload the page).
 *
 * Strategy: "load" event -> network idle -> fixed pause. Neither wait is
 * fatal: many shops never become network-idle because of analytics beacons,
 * chat widgets or polling. Whether each milestone was reached is recorded.
 */
export async function settle(page, config) {
  const result = { load_event_reached: true, network_idle_reached: true };

  await page.waitForLoadState('load', { timeout: config.loadEventTimeoutMs }).catch(() => {
    result.load_event_reached = false;
  });
  // "networkidle" = no network connections for at least 500 ms.
  await page
    .waitForLoadState('networkidle', { timeout: config.networkIdleTimeoutMs })
    .catch(() => {
      result.network_idle_reached = false;
    });
  await sleep(config.settleDelayMs);
  return result;
}

/**
 * Scroll down the page in steps to trigger lazy-loaded content, then return
 * to the top. Runs inside the page.
 *
 * Returns what happened, so the metadata shows e.g. that scrolling was locked
 * (many cookie dialogs disable page scrolling while they are open).
 */
export async function scrollThroughPage(page, config) {
  try {
    const result = await page.evaluate(async ({ viewportFraction, stepPauseMs, maxSteps }) => {
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const docHeight = () =>
        Math.max(
          document.documentElement ? document.documentElement.scrollHeight : 0,
          document.body ? document.body.scrollHeight : 0,
        );
      // behavior:'instant' overrides CSS "scroll-behavior: smooth", which
      // would otherwise animate each step and make timing unpredictable.
      const jump = (y) => window.scrollTo({ top: y, left: 0, behavior: 'instant' });

      const heightBefore = docHeight();
      const step = Math.max(100, Math.round(window.innerHeight * viewportFraction));
      let steps = 0;
      let reachedBottom = false;
      let target = 0;

      while (steps < maxSteps) {
        target += step;
        jump(target);
        await pause(stepPauseMs);
        steps++;
        // Re-read the height every step: lazy loading can make the page grow.
        if (window.scrollY + window.innerHeight >= docHeight() - 2) {
          reachedBottom = true;
          break;
        }
        // Window did not move at all after two attempts: scrolling is locked,
        // so further steps would only waste time.
        if (steps >= 2 && window.scrollY === 0) break;
      }
      const maxScrollY = window.scrollY;
      jump(0);

      return {
        steps,
        reached_bottom: reachedBottom,
        hit_step_limit: !reachedBottom && steps >= maxSteps,
        // The page is taller than the viewport but the window did not move:
        // scrolling is locked (modal dialog) or happens in an inner container.
        scroll_locked: maxScrollY === 0 && heightBefore > window.innerHeight + 2,
        document_height_before: heightBefore,
        document_height_after: docHeight(),
      };
    }, config.scroll);

    await sleep(config.postScrollSettleMs);
    // Lazy-loaded resources may still be arriving; give them a short chance.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    return result;
  } catch (error) {
    // Typically "execution context was destroyed" because the page navigated.
    return { error: String(error.message ?? error).split('\n')[0] };
  }
}

/** Basic facts about the loaded document, used for sanity checks and metadata. */
export async function pageStats(page) {
  try {
    const stats = await page.evaluate(() => ({
      title: document.title,
      html_lang: document.documentElement ? document.documentElement.getAttribute('lang') : null,
      element_count: document.getElementsByTagName('*').length,
      body_text_length: document.body ? document.body.innerText.trim().length : 0,
      document_height: document.documentElement ? document.documentElement.scrollHeight : 0,
    }));
    stats.frame_count = page.frames().length;
    return stats;
  } catch (error) {
    return { error: String(error.message ?? error).split('\n')[0] };
  }
}
