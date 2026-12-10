/**
 * Takes the reader to an element of the page and the focus with them, so a
 * keyboard or screen reader user lands where they asked to go — the course
 * document's contents and its address (learning-services#920). The element
 * is focusable for the jump only: a click inside it later does not focus
 * it. An anchor missing, or in a part of the page hidden (a collapsed
 * card), gives way to `fallback`, the anchor of what holds it.
 *
 * The scroll is smooth for a jump the reader asked for, unless they asked
 * for less motion; the page opening at an address passes `auto`.
 *
 * Returns the element reached, null when there was none.
 */
export function reachAnchor(
	anchor: string | HTMLElement,
	options: { fallback?: string; behavior?: ScrollBehavior } = {}
): HTMLElement | null {
	let target =
		typeof anchor === 'string' ? document.getElementById(anchor) : anchor
	if ((!target || target.closest('[hidden]')) && options.fallback)
		target = document.getElementById(options.fallback)
	if (!target) return null
	const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
	target.scrollIntoView?.({
		behavior: options.behavior ?? (reduce ? 'auto' : 'smooth'),
		block: 'start',
	})
	if (!target.hasAttribute('tabindex')) {
		const reached = target
		reached.setAttribute('tabindex', '-1')
		reached.addEventListener(
			'blur',
			() => reached.removeAttribute('tabindex'),
			{
				once: true,
			}
		)
	}
	target.focus({ preventScroll: true })
	return target
}
