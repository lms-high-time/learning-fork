import { onBeforeUnmount, onMounted } from 'vue'

/**
 * A press of the main pointer button, from `pointerdown` to the `click` it
 * ends in (learning-services#920). A field that saves and closes as the
 * focus leaves it, closing on the mousedown, moves the page under the
 * pointer before the mouseup: the click lands on what came under it, or on
 * an ancestor of both. Such a field leaves its closing for after the press.
 *
 * The click is caught as it starts, before its target's own handlers: they
 * see the field closed, as they did when it closed on the mousedown. A press
 * without a click — a drag that ends elsewhere, a release outside the page —
 * runs what waits once its release has been handled; a cancelled press (a
 * native drag, a scroll on a touch screen) at once. The window losing the
 * focus mid-press ends the press, and what waits runs as the window gets the
 * focus back, so it finds where the focus landed then. A tap on a touch
 * screen lifts the finger before the focus moves: its field closes at once,
 * as it always did.
 *
 * Only the pointer that pressed ends the press: a finger lifted while the
 * mouse is held does not. One set of listeners on the window for all who use
 * it, while any does.
 */

let pressed = false
// The pressing pointer; undefined for an event without one.
let pointer: number | undefined
let waiting: (() => void)[] = []
let timer: ReturnType<typeof setTimeout> | null = null
let users = 0

function stopTimer() {
	if (timer !== null) clearTimeout(timer)
	timer = null
}

function flush() {
	stopTimer()
	const list = waiting
	waiting = []
	for (const run of list) run()
}

function flushSoon() {
	if (waiting.length && timer === null) timer = setTimeout(flush, 0)
}

// Only the main button: a right-click's menu may swallow its release, and a
// press thought held would hold a later save by key.
function onDown(event: PointerEvent) {
	if (event.button > 0) return
	// A second pointer pressing meanwhile leaves the press the first one's.
	if (pressed) return
	pressed = true
	pointer = event.pointerId
	// What waits for an earlier press waits for this one's end as well.
	stopTimer()
}

const ours = (event: PointerEvent) => pressed && event.pointerId === pointer

function onUp(event: PointerEvent) {
	if (!ours(event)) return
	pressed = false
	// The click, if one comes, is dispatched with the release, before this.
	flushSoon()
}

function onCancel(event: PointerEvent) {
	if (!ours(event)) return
	pressed = false
	flush()
}

// A click from another pointer is not this press's end. A click by key
// has no pointer (-1, or none at all).
function onClick(event: PointerEvent) {
	const from = event.pointerId
	if (pressed && typeof from === 'number' && from >= 0 && from !== pointer)
		return
	pressed = false
	if (waiting.length) flush()
}

// Caught on the way down, every element's focus and blur pass the window
// too: only the window's own count, the one event not aimed at a node.
const windows = (event: FocusEvent) => !(event.target instanceof Node)

function onBlur(event: FocusEvent) {
	if (!windows(event)) return
	pressed = false
	stopTimer()
}

function onFocus(event: FocusEvent) {
	if (windows(event) && !pressed) flushSoon()
}

const listeners: [string, (event: never) => void][] = [
	['pointerdown', onDown],
	['pointerup', onUp],
	['pointercancel', onCancel],
	['click', onClick],
	['blur', onBlur],
	['focus', onFocus],
]

function listen() {
	for (const [name, handler] of listeners)
		window.addEventListener(name, handler as EventListener, true)
}

function unlisten() {
	for (const [name, handler] of listeners)
		window.removeEventListener(name, handler as EventListener, true)
	pressed = false
	flush()
}

export function usePointerPress() {
	onMounted(() => {
		if (users++ === 0) listen()
	})
	onBeforeUnmount(() => {
		if (--users === 0) unlisten()
	})
	return {
		/** A press of the main button is under way. */
		pressed: () => pressed,
		/**
		 * Runs `run` once the press under way ends: as its click starts, or
		 * after its release. At once when there is none.
		 */
		afterPress(run: () => void) {
			if (!pressed && timer === null) return run()
			waiting.push(run)
		},
	}
}
