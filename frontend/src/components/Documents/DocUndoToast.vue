<template>
	<Teleport to="body">
		<!-- Always on the page, so what comes into it is announced. -->
		<!-- Inert under the contents panel: that is a modal, and the app
			behind it is inert too. -->
		<div
			role="status"
			class="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-4"
			:inert="blocked || undefined"
		>
			<div
				v-if="offer"
				:key="offer.id"
				data-testid="undo-toast"
				class="pointer-events-auto flex max-w-[32rem] items-center gap-1 rounded-lg bg-surface-gray-9 py-1 pe-1 ps-4 text-p-sm text-ink-base shadow-xl"
				@mouseenter="hold('hovered', true)"
				@mouseleave="hold('hovered', false)"
				@focusin="hold('focused', true)"
				@focusout="onFocusOut"
				@keydown.esc.stop="close"
			>
				<span class="min-w-0 flex-1 break-words py-2 pe-2"
					>{{ offer.message
					}}<span class="sr-only"
						>. {{ __('To return it, press {0}').format(shortcut) }}</span
					></span
				>
				<kbd
					class="doc-undo-key me-1 hidden shrink-0 sm:inline-block"
					aria-hidden="true"
					>{{ shortcut }}</kbd
				>
				<button
					type="button"
					class="doc-undo-control font-semibold text-ink-blue-3"
					:aria-keyshortcuts="isMac ? 'Meta+Z' : 'Control+Z'"
					@click="take"
				>
					{{ offer.action ?? __('Return') }}
				</button>
				<button
					type="button"
					class="doc-undo-control doc-undo-close"
					:aria-label="__('Close')"
					@click="close"
				>
					<span class="lucide-x size-4" aria-hidden="true" />
				</button>
			</div>
		</div>
	</Teleport>
</template>

<script lang="ts">
/** How long «Return» is offered (design §3.5). */
export const UNDO_MS = 8000

/** What the page offers back: a deleted record, a discarded edit. */
export interface UndoOffer {
	/** A new id for each offer: the time it is shown starts again. */
	id: number
	message: string
	/**
	 * Called in the click itself: what it restores reads the focus then.
	 * False keeps the offer: the return is held back for now, not refused.
	 */
	onReturn: () => boolean | void
	/** The button's word, «Return» unless said: «Try again» after a failure. */
	action?: string
}
</script>

<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { inDialog, isLetter, isMac, typing } from '@/utils/pageShortcut'

// The course document's one «… · Return» (learning-services#920, design §3.5):
// a newer offer takes the place of the last, as the page has one thing to
// give back at a time. Its own, not frappe-ui's toast: the offer needs its
// button kept while the reader is on it — hovered or focused, the time stops —
// and its text is shown as text, a title like «<Черновик>» included.

const props = withDefaults(
	defineProps<{
		offer: UndoOffer | null
		/** A modal is open over the page: the offer waits under it. */
		blocked?: boolean
	}>(),
	{ blocked: false }
)
const emit = defineEmits<{ close: [] }>()

let timer: ReturnType<typeof setTimeout> | null = null
// The time stops while the pointer is on the offer, the focus is in it or a
// modal is over it, and starts again only once none is.
const held = { hovered: false, focused: false, blocked: false }

function stop() {
	if (timer !== null) clearTimeout(timer)
	timer = null
}

function start() {
	stop()
	if (props.offer && !held.hovered && !held.focused && !held.blocked)
		timer = setTimeout(close, UNDO_MS)
}

watch(
	() => props.offer?.id,
	() => {
		held.hovered = false
		held.focused = false
		held.blocked = props.blocked
		start()
	},
	{ immediate: true }
)
watch(
	() => props.blocked,
	(now) => hold('blocked', now)
)

function hold(by: keyof typeof held, now: boolean) {
	held[by] = now
	if (now) stop()
	else start()
}

function onFocusOut(event: FocusEvent) {
	const into = event.relatedTarget as Node | null
	if (into && (event.currentTarget as Node).contains(into)) return
	hold('focused', false)
}

function close() {
	stop()
	emit('close')
}

// From the keyboard the offer is out of reach: it sits at the end of the
// page, past the whole document, and goes in eight seconds. Ctrl+Z (⌘Z on a
// Mac) takes it from anywhere on the page — but not from a text field, whose own undo
// the student means there.
const shortcut = isMac ? '⌘Z' : 'Ctrl+Z'

useEventListener(document, 'keydown', (event: KeyboardEvent) => {
	if (!props.offer || props.blocked || event.defaultPrevented) return
	// Another layer over the page owns the keys there (`inDialog`).
	if (inDialog(event.target)) return
	if (!isLetter(event, 'z') || event.shiftKey || event.altKey) return
	if (!event.ctrlKey && !event.metaKey) return
	if (typing(event.target)) return
	event.preventDefault()
	take()
})

function take() {
	const offer = props.offer
	// Before the toast goes: the restore notes where the focus is as the
	// student clicks, to hand it on only if they have not moved since.
	if (offer?.onReturn() === false) return
	close()
}

onBeforeUnmount(stop)
</script>

<style scoped>
.doc-undo-control {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 2.5rem;
	min-height: 2.5rem;
	padding: 0 0.75rem;
	border-radius: 0.375rem;
}

.doc-undo-key {
	padding: 0.0625rem 0.375rem;
	border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
	border-radius: 0.25rem;
	font-family: inherit;
	font-size: 0.75rem;
	opacity: 0.75;
}

.doc-undo-close {
	padding: 0;
}

.doc-undo-control:hover {
	background-color: color-mix(in srgb, currentColor 14%, transparent);
}

.doc-undo-control:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 1px;
}
</style>
