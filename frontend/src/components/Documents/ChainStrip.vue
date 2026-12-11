<template>
	<!-- Named with its section: a page of chains has a landmark each, told
		apart in a screen reader's list. -->
	<nav :aria-labelledby="`${labelId} ${heading}`">
		<span :id="labelId" hidden>{{ __('Chain of steps') }}</span>
		<!-- role="list": with its markers gone, VoiceOver in Safari would not
			call it a list. -->
		<ol class="doc-chain" role="list">
			<li v-for="(step, i) in steps" :key="step.id" class="doc-chain-item">
				<a
					:href="safeUrl(`#${recordAnchor(section, step.id)}`)"
					:title="whole(step)"
					class="doc-chain-step hover:bg-surface-gray-2"
					@click="(event) => follow(event, step.id)"
				>
					<span class="sr-only"
						>{{ __('Step {0}').format(String(step.number)) }}, </span
					><span class="doc-chain-head">
						<span
							class="doc-chain-number text-p-xs tabular-nums text-ink-gray-6"
							aria-hidden="true"
							>{{ step.number }}</span
						>
						<span
							class="doc-chain-lead text-p-sm font-medium text-ink-gray-8"
							:class="step.role ? 'doc-chain-role' : 'doc-chain-title'"
							>{{ step.role ?? step.title }}</span
						>
					</span>
					<template v-if="step.role">
						<span class="doc-chain-dash text-ink-gray-6" aria-hidden="true">
							—
						</span>
						<span class="sr-only">, </span>
						<span
							class="doc-chain-title doc-chain-sub text-p-xs text-ink-gray-6"
							>{{ step.title }}</span
						>
					</template>
				</a>
				<span
					v-if="i < steps.length - 1"
					class="doc-chain-arrow lucide-arrow-right size-3.5 text-ink-gray-5 rtl:rotate-180"
					aria-hidden="true"
				/>
			</li>
		</ol>
	</nav>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { recordAnchor, type ChainStep } from '@/utils/documentView'
import { safeUrl } from '@/utils/safeUrl'

// The records of a section the course marks as a chain, over its cards
// (learning-services#940, design §1, §5.4): who acts at each step and what
// the step is, so the course's point shows — the work goes along a chain of
// people. A step leads to its record.
//
// From 640px, a row of steps that wraps: the number and the role, the
// record's title under them, an arrow to the next. On a phone, a list: one
// step a line or two, «1 Role — title», the numbers keeping the order. Never
// a horizontal scroll. The role is what the chain is about, so the title
// gives way first; the link's `title` holds both whole.

defineProps<{
	/** The section's key, for the records' anchors. */
	section: string
	/** The id of the section's heading: the landmark is named with it. */
	heading: string
	steps: ChainStep[]
}>()

const emit = defineEmits<{
	/** A step chosen: the section opens its record and takes the reader there. */
	go: [record: string]
}>()

const labelId = useId()

const whole = (step: ChainStep) =>
	step.role ? __('{0} — {1}').format(step.role, step.title) : step.title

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
/* A phone: a list, a step a line or two, no arrows. */
.doc-chain {
	display: flex;
	flex-direction: column;
	gap: 0.125rem;
}

.doc-chain-item {
	display: flex;
	align-items: center;
	min-width: 0;
}

.doc-chain-step {
	display: -webkit-box;
	flex: 1 1 auto;
	min-width: 0;
	min-height: 2.5rem;
	padding: 0.5rem 0.625rem;
	overflow: hidden;
	border-radius: 0.5rem;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-height: 1.35;
	/* A word wider than its line breaks, so the clamp's ellipsis shows. */
	overflow-wrap: anywhere;
}

.doc-chain-head {
	display: inline;
}

.doc-chain-number {
	margin-inline-end: 0.375rem;
}

.doc-chain-arrow {
	display: none;
}

/* Wider: a row of steps, each a small block, that wraps with its arrow. */
@media (min-width: 640px) {
	.doc-chain {
		flex-direction: row;
		flex-wrap: wrap;
		gap: 0.25rem 0;
	}

	/* Top-aligned: steps of one, two or four lines start level, and the
	   arrow sits by the first line. */
	.doc-chain-item {
		flex: 1 1 10rem;
		align-items: flex-start;
		max-width: 14rem;
	}

	/* The number in its own column, the role and the title lined up after it. */
	.doc-chain-step {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 0.125rem 0.375rem;
		align-content: start;
		align-items: baseline;
		overflow: visible;
	}

	.doc-chain-head {
		display: contents;
	}

	.doc-chain-number {
		margin-inline-end: 0;
	}

	.doc-chain-lead,
	.doc-chain-sub {
		display: -webkit-box;
		grid-column: 2;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
	}

	.doc-chain-dash {
		display: none;
	}

	.doc-chain-arrow {
		display: block;
		flex-shrink: 0;
		margin-top: 0.75rem;
		margin-inline: 0.125rem;
	}
}

.doc-chain-step:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
