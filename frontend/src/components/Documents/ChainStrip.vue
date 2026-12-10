<template>
	<nav :aria-label="__('Chain of steps')">
		<ol class="flex flex-wrap items-center gap-x-1">
			<li
				v-for="(step, i) in steps"
				:key="step.id"
				class="flex min-w-0 max-w-full items-center gap-1"
			>
				<a
					:href="safeUrl(`#${recordAnchor(section, step.id)}`)"
					class="doc-chain-step text-ink-gray-8 hover:text-ink-gray-9"
					@click="(event) => follow(event, step.id)"
				>
					<template v-if="step.role">
						<span
							class="doc-chain-role min-w-0 max-w-[50%] truncate text-ink-gray-6"
							>{{ step.role }}</span
						>
						<span class="text-ink-gray-5" aria-hidden="true">·</span>
						<span class="sr-only">, </span>
					</template>
					<span class="doc-chain-title min-w-0 truncate">{{ step.title }}</span>
				</a>
				<span
					v-if="i < steps.length - 1"
					class="lucide-arrow-right size-3.5 shrink-0 text-ink-gray-5 rtl:rotate-180"
					aria-hidden="true"
				/>
			</li>
		</ol>
	</nav>
</template>

<script setup lang="ts">
import { recordAnchor, type ChainStep } from '@/utils/documentView'
import { safeUrl } from '@/utils/safeUrl'

// The records of a section the course marks as a chain, in a row over its
// cards (learning-services#940, design §1, §5.4): «role · step →», so the
// course's point shows — the work goes along a chain of people. A step leads
// to its record. The row wraps rather than scrolls, on a phone too: a step's
// title is cut to a line, and its arrow trails it onto the line it ends.

defineProps<{
	/** The section's key, for the records' anchors. */
	section: string
	steps: ChainStep[]
}>()

const emit = defineEmits<{
	/** A step chosen: the section opens its record and takes the reader there. */
	go: [record: string]
}>()

/**
 * A plain click goes in the page. One with a modifier or another button is
 * the browser's: a new tab opens at the record's address.
 */
function follow(event: MouseEvent, record: string) {
	const modified =
		event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
	if (modified || event.button !== 0) return
	event.preventDefault()
	emit('go', record)
}
</script>

<style scoped>
.doc-chain-step {
	display: inline-flex;
	gap: 0.375rem;
	align-items: center;
	min-width: 0;
	max-width: min(20rem, 100%);
	min-height: 2.5rem;
	padding: 0 0.25rem;
	border-radius: 0.25rem;
	font-size: 0.875rem;
	text-decoration: underline;
	text-decoration-color: var(--outline-gray-3);
	text-underline-offset: 3px;
}

.doc-chain-step:hover {
	text-decoration-color: currentColor;
}

.doc-chain-step:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
