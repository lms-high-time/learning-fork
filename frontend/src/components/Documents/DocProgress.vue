<template>
	<!-- «Done 3 of 6 sections» and its bar: «My documents» and the course
	page's card draw it alike (design §8); the document itself opens with
	what it found out instead (learning-services#963). Spans only: it goes
	inside a link in the list. -->
	<span class="block">
		<span
			:id="textId"
			class="mb-1.5 block text-p-sm font-medium text-ink-gray-8"
			data-testid="progress-text"
			>{{ doneText(progress)
			}}<span v-if="drafts" class="sr-only"
				>, {{ __('{0} in draft').format(String(drafts)) }}</span
			></span
		>
		<!-- The line says it in words; a segment a section, coloured by its
		state as in the contents. The gap shrinks with the width: a long
		document in a narrow row would spend the whole bar on gaps. -->
		<span
			data-testid="progress"
			class="flex gap-[clamp(1px,1%,0.25rem)]"
			aria-hidden="true"
		>
			<span
				v-for="segment in progress.segments"
				:key="segment.key"
				class="h-1.5 flex-1 rounded-full"
				:class="STATE_DOT[segment.state]"
				:data-state="segment.state"
				:title="segment.title || undefined"
			/>
		</span>
	</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
	doneText,
	STATE_DOT,
	type DocumentProgress,
} from '@/utils/documentView'

const props = defineProps<{
	progress: DocumentProgress
	/** The line's id, for a link that takes its name from it. */
	textId?: string
}>()

// The bar shows the drafts by colour and is hidden from a screen reader: the
// line says how many, or a document all in drafts reads as an untouched one.
const drafts = computed(
	() => props.progress.segments.filter((s) => s.state === 'draft').length
)
</script>
