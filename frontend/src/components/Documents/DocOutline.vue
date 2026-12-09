<template>
	<div>
		<!-- Below 900px, a modal over the app: out of `#app`, which goes inert
			behind it, as BottomSheet's does. -->
		<Teleport to="body" :disabled="!drawer">
			<div v-if="!drawer || open" :class="{ 'fixed inset-0 z-40': drawer }">
				<div
					v-if="drawer"
					class="absolute inset-0 bg-surface-gray-9 opacity-30"
					aria-hidden="true"
					@click="close"
				/>
				<div
					:id="DOC_OUTLINE_PANEL_ID"
					ref="panel"
					:role="drawer ? 'dialog' : undefined"
					:aria-modal="drawer || undefined"
					:aria-labelledby="drawer ? headingId : undefined"
					:tabindex="drawer ? -1 : undefined"
					:class="
						drawer
							? 'doc-outline-panel absolute inset-y-0 start-0 overflow-y-auto overscroll-contain bg-surface-base px-3.5 py-5 shadow-2xl'
							: ''
					"
				>
					<div class="mb-2 ms-2 flex items-center justify-between gap-2">
						<p :id="headingId" class="text-p-sm font-semibold text-ink-gray-7">
							{{ __('Contents') }}
						</p>
						<button
							v-if="drawer"
							type="button"
							class="doc-outline-close text-ink-gray-9 hover:bg-surface-gray-2"
							:aria-label="__('Close contents')"
							@click="close"
						>
							<span class="lucide-x size-[18px]" aria-hidden="true" />
						</button>
					</div>
					<nav :aria-label="__('Document contents')">
						<ul class="flex flex-col gap-0.5">
							<li v-for="item in items" :key="item.key">
								<a
									:href="safeUrl(`#${item.anchor}`)"
									class="doc-outline-link text-ink-gray-9"
									:class="{ 'is-current': current === item.key }"
									:aria-current="current === item.key ? 'location' : undefined"
									@click="
										(event) => follow(event, item.anchor, undefined, item.key)
									"
								>
									<span
										class="size-2 shrink-0 rounded-full"
										:class="DOT[item.state]"
										aria-hidden="true"
									/>
									<span class="min-w-0 flex-1"
										>{{ item.number }}. {{ item.title }}</span
									>
									<!-- The commas part the words for a screen reader, which
									runs inline text together. -->
									<span v-if="item.now" class="text-p-xs text-ink-teal-8"
										><span class="sr-only">, </span>{{ __('now') }}</span
									>
									<span
										:class="
											item.now || item.state === 'done'
												? 'sr-only'
												: `text-p-xs ${WORD_CLASS[item.state]}`
										"
										><span class="sr-only">, </span
										>{{ WORDS[item.state]() }}</span
									>
								</a>
								<ul v-if="item.records.length" class="flex flex-col">
									<li v-for="record in item.records" :key="record.anchor">
										<a
											:href="safeUrl(`#${record.href}`)"
											class="doc-outline-link doc-outline-record text-ink-gray-7"
											@click="
												(event) =>
													follow(event, record.anchor, item.anchor, item.key)
											"
										>
											<span class="min-w-0 truncate">{{ record.title }}</span>
										</a>
									</li>
								</ul>
							</li>
						</ul>
					</nav>
				</div>
			</div>
		</Teleport>
	</div>
</template>

<script lang="ts">
/**
 * The element id of the contents panel: the page's button that opens it
 * names it in `aria-controls`. One outline per page.
 */
export const DOC_OUTLINE_PANEL_ID = 'document-contents-panel'
</script>

<script setup lang="ts">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	useId,
	watch,
} from 'vue'
import { useEventListener } from '@vueuse/core'
import { useContentsDrawer } from '@/composables/useDocumentContents'
import { trapTab } from '@/composables/useFocusTrap'
import { useInertBackground } from '@/composables/useInertBackground'
import { isMany, type DocBlock } from '@/utils/documentTable'
import { safeUrl } from '@/utils/safeUrl'
import {
	recordAnchor,
	recordsOf,
	recordTitle,
	sectionAnchor,
	sectionState,
	type SectionState,
} from '@/utils/documentView'

// The contents of the course document (learning-services#920, design §1):
// its sections in the document's order — not by lesson, the document reads
// as one — each with a dot for its state and «now» at the lesson the student
// is on; a «many» section's records under it. The section in view is the
// current one (`aria-current`), as an `IntersectionObserver` sees the
// sections' `section-<key>` elements; without one, none is marked.
//
// Below 900px (`useContentsDrawer`: a phone, a tablet held upright) the
// contents are a panel that slides out: a modal dialog, the app inert behind
// it, open while the page's `open` model says so. The page's header holds the
// button that opens it (`opener`, its `aria-controls` the panel's id). The
// panel keeps the focus inside while open; it closes on Esc, on its close
// button and on the backdrop — the focus back on the opener — on a choice,
// the focus on the section chosen, and when the window widens past it.

const props = defineProps<{
	blocks: DocBlock[]
	/** The lesson the student is on, by id. */
	currentLesson?: string | null
	/** The page's button that opens the panel: the focus goes back to it. */
	opener?: HTMLElement | null
}>()

/** The panel slid out; the page's to set, below 900px only. */
const open = defineModel<boolean>('open', { default: false })

const drawer = useContentsDrawer()
const headingId = useId()
const panel = ref<HTMLElement | null>(null)
const opened = computed(() => drawer.value && open.value)

const WORDS: Record<SectionState, () => string> = {
	done: () => __('done'),
	draft: () => __('draft'),
	empty: () => __('empty'),
}
const WORD_CLASS: Record<SectionState, string> = {
	done: 'text-ink-gray-7',
	draft: 'text-ink-amber-8',
	empty: 'text-ink-gray-6',
}
const DOT: Record<SectionState, string> = {
	done: 'bg-surface-teal-7',
	draft: 'bg-surface-amber-5',
	empty: 'bg-surface-gray-4',
}

const items = computed(() =>
	props.blocks.map((block, i) => {
		const state = sectionState(block)
		return {
			key: block.key,
			anchor: sectionAnchor(block.key),
			number: i + 1,
			title: block.title,
			state,
			now: !!block.lesson && block.lesson === props.currentLesson,
			// Every row, as the section may show it: whether a not-started
			// section shows its blank rows is the section's own state. A row it
			// does not show leads to the section (`reach`).
			records: isMany(block)
				? recordsOf(block).map((record) => ({
						anchor: recordAnchor(block.key, record.id),
						// Opened in a new tab, a row of a section not started has no
						// card to land on (most likely): the link names the section.
						href:
							state === 'empty'
								? sectionAnchor(block.key)
								: recordAnchor(block.key, record.id),
						title: recordTitle(block, record),
				  }))
				: [],
		}
	})
)

// The section in view: the first, in the document's order, that crosses a
// band near the top of the screen. Between sections none does, and the last
// one stays current rather than the mark flickering off. A short last
// section may never reach the band — the page ends first — so in sight whole
// with the page scrolled to its end, it is the current one.
const current = ref<string | null>(null)

/**
 * Where a jump puts a section's top, and a little more: the layout's scroll
 * padding under the sticky header (`--header-frame-h`, 48px, index.css) and
 * the section's own `scroll-margin-top` (72px, DocSection's `.doc-section`
 * and `.doc-section-record`). Change one, change this.
 */
const BAND_TOP = 128

/**
 * The least height of the band: a section heading's line and a little, so a
 * low window still marks the section the reader is in.
 */
const MIN_BAND = 48

let band: IntersectionObserver | null = null
let tail: IntersectionObserver | null = null
const inView = new Set<string>()
let lastWhole = false
let scroller: Element | null = null

/** The element the page scrolls in: the layout's, or the document's. */
function scrollParent(el: Element | null): Element | null {
	for (let at = el?.parentElement; at; at = at.parentElement) {
		const { overflowY } = getComputedStyle(at)
		// Whether it overflows now or not: a card expanded later makes it.
		if (/(auto|scroll)/.test(overflowY)) return at
	}
	return document.scrollingElement
}

const atBottom = () => {
	const el = scroller
	return !el || el.scrollTop + el.clientHeight >= el.scrollHeight - 2
}

function pick() {
	const last = props.blocks[props.blocks.length - 1]
	const first = props.blocks.find((b) => inView.has(b.key))
	const chosen = lastWhole && atBottom() && last ? last : first
	if (chosen) current.value = chosen.key
}

// While the last section is in sight whole, reaching the end makes it
// current: no observer fires for a scroll that changes no intersection.
useEventListener(
	document,
	'scroll',
	() => {
		if (lastWhole) pick()
	},
	{ capture: true, passive: true }
)

/**
 * The band's bottom margin: the screen's lower 55%, short of leaving the band
 * under `MIN_BAND` on a low window (a phone on its side, a split screen),
 * where a band of nothing would mark no section at all.
 */
const bandBottom = (h: number) =>
	Math.max(0, Math.min(Math.round(h * 0.55), h - BAND_TOP - MIN_BAND))

function observe() {
	height = window.innerHeight
	band?.disconnect()
	tail?.disconnect()
	inView.clear()
	lastWhole = false
	if (typeof IntersectionObserver === 'undefined') return
	const keys = new Map<Element, string>()
	band = new IntersectionObserver(
		(entries) => {
			for (const entry of entries) {
				const key = keys.get(entry.target)
				if (key === undefined) continue
				if (entry.isIntersecting) inView.add(key)
				else inView.delete(key)
			}
			pick()
		},
		// In pixels: a percentage margin is resolved against the root's width,
		// top and bottom too, and on a wide screen the band would vanish. From
		// just below where a jump puts a section's top down to the upper half
		// of the screen: the section jumped to is the first in it, not the one
		// ending above it. See `BAND_TOP`.
		{
			rootMargin: `-${BAND_TOP}px 0px -${bandBottom(height)}px 0px`,
		}
	)
	tail = new IntersectionObserver(
		(entries) => {
			const entry = entries[entries.length - 1]
			if (!entry) return
			lastWhole = entry.isIntersecting && entry.intersectionRatio >= 0.99
			pick()
		},
		{ rootMargin: '-72px 0px 0px 0px', threshold: [0, 0.99] }
	)
	for (const block of props.blocks) {
		const el = document.getElementById(sectionAnchor(block.key))
		if (!el) continue
		keys.set(el, block.key)
		band.observe(el)
	}
	const last = props.blocks[props.blocks.length - 1]
	const end = last && document.getElementById(sectionAnchor(last.key))
	scroller = scrollParent(end || null)
	if (end) tail.observe(end)
}

onMounted(observe)
// A section added or removed: its element is on the page after the render.
watch(
	() => props.blocks.map((b) => b.key).join('|'),
	() => observe(),
	{ flush: 'post' }
)
// The band follows the screen's height, but not every step of it: a phone
// resizes the window each time its address bar hides or shows, a few
// percent at a time, and the observers are made anew only past a tenth.
let height = window.innerHeight
useEventListener(window, 'resize', () => {
	if (Math.abs(window.innerHeight - height) <= height * 0.1) return
	observe()
})
onBeforeUnmount(() => {
	band?.disconnect()
	tail?.disconnect()
})

/**
 * To the section or record, the focus with the reader: a keyboard or screen
 * reader user lands where they asked to go. The target is focusable for the
 * jump only, so a click inside it later does not focus it.
 */
function reach(anchor: string, fallback?: string) {
	let target = document.getElementById(anchor)
	// A record not on the page, or in a part of it hidden: its section.
	if ((!target || target.closest('[hidden]')) && fallback)
		target = document.getElementById(fallback)
	if (!target) return
	const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
	target.scrollIntoView?.({
		behavior: reduce ? 'auto' : 'smooth',
		block: 'start',
	})
	if (!target.hasAttribute('tabindex')) {
		target.setAttribute('tabindex', '-1')
		target.addEventListener('blur', () => target.removeAttribute('tabindex'), {
			once: true,
		})
	}
	target.focus({ preventScroll: true })
}

/**
 * A plain click jumps in the page. One with a modifier or another button is
 * the browser's: a new tab, a new window, a link saved.
 */
function follow(
	event: MouseEvent,
	anchor: string,
	fallback: string | undefined,
	section: string
) {
	const modified =
		event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
	if (modified || event.button !== 0) return
	event.preventDefault()
	void go(anchor, fallback, section)
}

// Closed by a choice: the focus goes to the section chosen, not the opener.
let toTarget = false

async function go(anchor: string, fallback?: string, section?: string) {
	// The section asked for, at once: the observer agrees once the page has
	// scrolled, and the reader is told without waiting for it.
	if (section) current.value = section
	if (opened.value) {
		toTarget = true
		open.value = false
		await nextTick()
	}
	reach(anchor, fallback)
}

function close() {
	open.value = false
}

/** The focused element left the page, and the focus with it. */
const focusLost = () => {
	const at = document.activeElement
	return !at || at === document.body || !at.isConnected
}

/** Into the open panel: onto the current section, else the close button. */
function focusIn() {
	const at =
		panel.value?.querySelector<HTMLElement>('[aria-current="location"]') ??
		panel.value?.querySelector<HTMLElement>('button')
	at?.focus()
}

// Mounted open (the page kept `open` through a remount): the focus goes in
// as on opening, and the app behind is already inert.
onMounted(() => {
	if (opened.value) focusIn()
})

// Opened: the focus goes in. Closed: back to the opener, if it was in the
// panel — or lost with a click on the backdrop — and not taken to a section
// chosen.
watch(
	opened,
	async (now) => {
		if (now) {
			await nextTick()
			focusIn()
			return
		}
		const chosen = toTarget
		toTarget = false
		// Widened past the drawer, the panel stays on the page, at the side.
		if (!drawer.value) return
		const inside = !!panel.value?.contains(document.activeElement)
		if (chosen || !(inside || focusLost())) return
		await nextTick()
		props.opener?.focus()
	},
	{ flush: 'pre' }
)

// Wide, the panel is not a drawer, and `open` stays false — kept from
// before the outline mounted, set while wide, or left as the window widened:
// nothing modal is left to slide out when it narrows again.
watch(
	[drawer, open],
	([slides, now]) => {
		if (!slides && now) open.value = false
	},
	{ immediate: true }
)

useInertBackground(opened)

// On the document rather than the panel: a live read can take away the link
// the focus was on, and the keys must still work with the focus on <body>.
useEventListener(document, 'keydown', (event: KeyboardEvent) => {
	if (!opened.value) return
	if (event.key === 'Escape') {
		event.preventDefault()
		close()
		return
	}
	if (event.key !== 'Tab') return
	if (panel.value && !panel.value.contains(document.activeElement)) {
		event.preventDefault()
		panel.value.focus()
		return
	}
	trapTab(event, panel.value)
})

// The link in focus gone with a read: the panel takes the focus rather than
// <body>, behind the dialog.
watch(
	items,
	() => {
		const at = document.activeElement
		if (opened.value && (!at || at === document.body || !at.isConnected))
			panel.value?.focus()
	},
	{ flush: 'post' }
)
</script>

<style scoped>
.doc-outline-close {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 2.5rem;
	height: 2.5rem;
	border-radius: 0.5rem;
}

.doc-outline-panel {
	width: min(20rem, 86vw);
}

.doc-outline-link {
	display: flex;
	gap: 0.5rem;
	align-items: center;
	width: 100%;
	padding: 0.4375rem 0.5rem;
	border-radius: 0.375rem;
	font-size: 0.875rem;
}

.doc-outline-link:hover {
	background-color: var(--surface-gray-2);
}

.doc-outline-link.is-current {
	background-color: var(--surface-gray-3);
	font-weight: 500;
}

.doc-outline-record {
	padding-inline-start: 1.875rem;
	font-size: 0.8125rem;
}

/* A finger needs room the mouse does not (design §9). */
@media (max-width: 639px) {
	.doc-outline-link {
		min-height: 2.5rem;
	}
}

.doc-outline-close:focus-visible,
.doc-outline-link:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
