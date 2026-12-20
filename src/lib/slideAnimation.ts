/**
 * Page-turn animation for Auto-Slide in the paged reader modes: the current spread slides out
 * while the next one slides in. Manga (RTL) pages travel left-to-right, comics (LTR) right-to-left.
 *
 * It works on the live DOM so both readers can share it: a snapshot of the outgoing spread is
 * animated in an overlay while the real container (which React is about to fill with the next
 * page) animates in. Call it right before advancing the page.
 */
const DURATION_FALLBACK_MS = 800;

export function animateAutoSlide(container: HTMLElement | null, direction: 'rtl' | 'ltr'): void {
  const stage = container?.parentElement;
  if (!container || !stage) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // A hidden or minimised window gets no animation frames; just turn the page.
  if (document.visibilityState !== 'visible') return;

  const dirClass = direction === 'rtl' ? 'to-right' : 'to-left';

  // Outgoing spread: a detached copy, so it keeps showing the old page while React swaps the real one.
  stage.querySelectorAll('.reader-slide-ghost').forEach((n) => n.remove());
  const ghost = document.createElement('div');
  ghost.className = `reader-slide-ghost ${dirClass}`;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.appendChild(container.cloneNode(true));
  stage.appendChild(ghost);

  // Incoming spread: restart the animation on the real container.
  container.classList.remove('reader-slide-in', 'to-left', 'to-right');
  void container.offsetWidth; // force a reflow so re-adding the class replays the animation
  container.classList.add('reader-slide-in', dirClass);
  stage.classList.add('reader-sliding');

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    ghost.remove();
    // A newer slide may already be running on the same elements; leave its classes alone.
    if (!stage.querySelector('.reader-slide-ghost')) {
      container.classList.remove('reader-slide-in', 'to-left', 'to-right');
      stage.classList.remove('reader-sliding');
    }
  };
  ghost.addEventListener('animationend', finish, { once: true });
  window.setTimeout(finish, DURATION_FALLBACK_MS);
}
