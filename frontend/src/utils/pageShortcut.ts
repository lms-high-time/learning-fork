import { focusedElementOwnsLayer } from '@/composables/useFocusTrap'

// What a page-wide shortcut of the course document checks before it acts
// (learning-services#920, #953): «Return» (Ctrl+Z) and the next new answer
// (Alt+N).

/** A Mac's keyboard: ⌘ for Ctrl, ⌥ for Alt. */
export const isMac = /Mac|iPhone|iPad|iPod/i.test(
	(navigator as Navigator & { userAgentData?: { platform?: string } })
		.userAgentData?.platform ||
		navigator.platform ||
		navigator.userAgent
)

/** In a text field: the keys are the field's there. */
export function typing(at: EventTarget | null): boolean {
	return (
		at instanceof HTMLElement &&
		(at.isContentEditable ||
			at.closest('input, textarea, select, [contenteditable="true"]') !== null)
	)
}

// A modal on the page and showing: the assistant panel stays mounted when
// closed, hidden, its `aria-modal` kept.
function showing(el: Element) {
	for (let at: Element | null = el; at; at = at.parentElement)
		if (
			at instanceof HTMLElement &&
			(at.hidden || getComputedStyle(at).display === 'none')
		)
			return false
	return true
}

/**
 * Another layer over the page — the command palette, the downloads menu, a
 * dialog — owns the keys: a shortcut behind it would change the page out of
 * sight. frappe-ui's dialogs and menus say no `aria-modal` and hold the
 * focus inside: the key comes from in there.
 */
export function inDialog(at: EventTarget | null): boolean {
	return (
		focusedElementOwnsLayer() ||
		(at instanceof Element &&
			at.closest('[role="dialog"], [role="alertdialog"], dialog') !== null) ||
		Array.from(
			document.querySelectorAll('[aria-modal="true"], dialog[open]')
		).some(showing)
	)
}

/**
 * The key of a Latin letter: by the letter, or where the layout gives it
 * another (`я` for Z on a Russian one) or a Mac's ⌥ a dead key, by its place.
 */
export const isLetter = (event: KeyboardEvent, letter: string): boolean =>
	event.key.toLowerCase() === letter ||
	(event.code === `Key${letter.toUpperCase()}` &&
		!/^[\x20-\x7e]$/.test(event.key))

/** The next new answer, «Show one by one»'s step, from anywhere on the page. */
export const NEXT_NEW_KEYS = 'Alt+N'

/** The same as a Mac's keyboard writes it. */
export const nextNewShortcut = isMac ? '⌥N' : 'Alt+N'

/** Whether the key is the next new answer's (`NEXT_NEW_KEYS`). */
export const isNextNew = (event: KeyboardEvent): boolean =>
	event.altKey &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.shiftKey &&
	isLetter(event, 'n')
