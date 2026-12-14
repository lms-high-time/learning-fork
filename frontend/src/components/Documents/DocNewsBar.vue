<template>
	<!-- In flow at the end of the document and stuck to the bottom of the
		screen above it: the answer a step scrolls to sits at the top, clear
		of it, and with the page at its end the bar rests under the last
		section instead of over it. The layout's scrolling main ends where the
		phone's tab bar begins, so the bar sits above that bar too. -->
	<section
		ref="bar"
		data-testid="agent-news-bar"
		:aria-label="__('New from the agent')"
		class="doc-news-bar sticky bottom-0 z-10 -mx-[18px] mt-8 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-outline-blue-2 bg-surface-base px-3 py-2 sm:bottom-4 sm:mx-0 sm:rounded-lg sm:border sm:shadow-lg"
	>
		<!-- Each step says how many are left, without taking the reader
			from the answer it took them to. -->
		<p
			aria-live="polite"
			aria-atomic="true"
			class="min-w-0 flex-1 basis-full text-p-sm text-ink-blue-9 sm:basis-auto"
		>
			{{ plural(count, AGENT_NEWS_LEFT) }}
		</p>
		<div class="flex flex-wrap gap-2">
			<button
				type="button"
				class="doc-news-control bg-surface-blue-8 text-ink-blue-1 hover:bg-surface-blue-9"
				:aria-keyshortcuts="NEXT_NEW_KEYS"
				@click="emit('next')"
			>
				<!-- On a phone the short label: with the full one both buttons
					fit one line only from 390px, and the bar wrapped to three
					lines on a 360px phone. -->
				<span class="sm:hidden">{{ __('Next') }}</span>
				<span class="hidden sm:inline">{{ __('Next answer') }}</span>
				<!-- The page's shortcut, for a keyboard: from the answer a step
					took the reader to, the bar is past the rest of the document. -->
				<kbd
					class="doc-news-key hidden shrink-0 sm:inline-block"
					aria-hidden="true"
					>{{ nextNewShortcut }}</kbd
				>
			</button>
			<button
				type="button"
				class="doc-news-control border border-outline-blue-2 bg-surface-base text-ink-blue-9 hover:bg-surface-blue-2"
				:aria-disabled="marking || undefined"
				@click="emit('seen')"
			>
				{{ __('Mark as seen') }}
			</button>
		</div>
	</section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { plural } from '@/utils/plural'
import { AGENT_NEWS_LEFT } from '@/utils/documentView'
import { NEXT_NEW_KEYS, nextNewShortcut } from '@/utils/pageShortcut'

// The next step of «Show one by one» (learning-services#953, design §1),
// kept in reach while the student goes through what the agent wrote: the
// banner with its buttons stays at the document's head, far above by the
// first answer.

defineProps<{
	/** How many answers are still new. */
	count: number
	/** «Mark as seen» is on its way to the server. */
	marking: boolean
}>()
const emit = defineEmits<{ next: []; seen: [] }>()

const bar = ref<HTMLElement | null>(null)
let port: HTMLElement | null = null

// The page's scroll padding at the bottom clears the bar, as at the top it
// clears the sticky header (index.css): an answer the focus moves to from
// the keyboard is scrolled into sight above the bar, not under it.
function sync() {
	const el = bar.value
	if (!el) return
	port =
		el.closest<HTMLElement>('main') ??
		(document.scrollingElement as HTMLElement | null) ??
		document.documentElement
	const gap = parseFloat(getComputedStyle(el).bottom) || 0
	port?.style.setProperty(
		'scroll-padding-block-end',
		`${el.offsetHeight + gap}px`
	)
}

onMounted(sync)
useResizeObserver(bar, sync)
onBeforeUnmount(() => port?.style.removeProperty('scroll-padding-block-end'))
</script>

<style scoped>
.doc-news-control {
	display: inline-flex;
	gap: 0.375rem;
	align-items: center;
	min-height: 2.5rem;
	padding: 0 0.625rem;
	border-radius: 0.5rem;
	font-size: 0.875rem;
	white-space: nowrap;
}

.doc-news-key {
	padding: 0.0625rem 0.375rem;
	border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
	border-radius: 0.25rem;
	font-family: inherit;
	font-size: 0.75rem;
	opacity: 0.8;
}

.doc-news-control:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
