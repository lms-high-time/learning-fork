<template>
	<section
		class="rounded-lg bg-surface-amber-1 px-4 py-4 sm:px-5"
		:aria-labelledby="headingId"
	>
		<h2 :id="headingId" class="mb-2 text-md font-semibold text-ink-amber-9">
			{{ __('What is left to fill in') }}
		</h2>
		<ul v-if="gaps.length" class="flex flex-col gap-1">
			<li
				v-for="gap in gaps"
				:key="`${gap.blockKey}|${gap.recordId}`"
				class="text-p-base"
			>
				<button type="button" class="gaps-panel-link" @click="answer(gap)">
					{{ gapText(gap) }}
				</button>
			</li>
		</ul>
		<p v-else class="text-p-base text-ink-gray-8">
			{{
				allStarted
					? __('Everything required is filled in.')
					: __('Nothing required is missing so far.')
			}}
		</p>
	</section>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { answerId, type AnswerEditor } from '@/composables/useAnswerEditor'
import type { DocBlock } from '@/utils/documentTable'
import { gapText, sectionState, type Gap } from '@/utils/documentView'

// «What is left to fill in» (learning-services#920, design §2): with the
// switch on, a line per record with required answers still empty. A line
// opens the record's first gap through the editor: the card expands itself
// for an answer of its opened from elsewhere, and the field takes the focus
// as it opens — the panel moves nothing itself.
//
// With no gaps the panel says so rather than vanishing under the switch the
// student just turned on. Sections not started count no gaps (they read as
// «filled in lesson N»), so «everything is filled in» is said only when
// every section is started; before that, nothing is missing «so far».

const props = defineProps<{
	/** The document's gaps, as the page lists them for the switch too. */
	gaps: Gap[]
	/** The document's sections: whether any is still not started. */
	blocks: DocBlock[]
	editor: AnswerEditor
}>()

const headingId = useId()

const allStarted = computed(() =>
	props.blocks.every((block) => sectionState(block) !== 'empty')
)

/**
 * Opens the gap. The editor keeps an answer open in conflict with the agent
 * until the student chooses; then the line does not open its gap, and the
 * focus goes to that answer's field instead — the choice to make first —
 * rather than the click doing nothing. One answer is open at a time, so the
 * page holds one field (`DocAnswer`'s).
 */
function answer(gap: Gap) {
	const first = gap.missing[0]
	if (!first) return
	if (props.editor.open(answerId(gap.blockKey, gap.recordId, first.key))) return
	if (props.editor.editing.value === null) return
	document
		.querySelector<HTMLTextAreaElement>('textarea.doc-answer-field')
		?.focus()
}
</script>

<style scoped>
.gaps-panel-link {
	min-height: 2.5rem;
	padding: 0.25rem 0;
	border-radius: 0.25rem;
	text-align: start;
	font-weight: 500;
	color: var(--ink-amber-9);
	text-decoration: underline;
	text-underline-offset: 3px;
}

.gaps-panel-link:focus-visible {
	outline: 2px solid var(--outline-blue-6);
	outline-offset: 2px;
}
</style>
