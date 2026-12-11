<template>
	<!-- One document, one link: why it is there, how far it is, when it
	changed (learning-services#462, design §8). The count and its bar are the
	document head's. The link is named by the title and the count, the purpose
	and the date describe it: read whole, the row was one long sentence. The
	course is the heading the rows sit under. -->
	<router-link
		:to="{
			name: 'Document',
			params: { courseName: course, artifact: doc.artifact },
		}"
		class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 rounded-lg px-3 py-3 hover:bg-surface-gray-2 sm:px-4"
		:aria-labelledby="`${id}-title ${id}-done`"
		:aria-describedby="described"
		:data-testid="`document-${doc.artifact}`"
	>
		<span class="min-w-0">
			<span
				:id="`${id}-title`"
				class="block text-base-medium text-ink-gray-9"
				>{{ doc.title }}</span
			>
			<span
				v-if="doc.purpose"
				:id="`${id}-purpose`"
				class="mt-0.5 block truncate text-p-sm text-ink-gray-6"
				:title="doc.purpose"
				data-testid="document-purpose"
				>{{ doc.purpose }}</span
			>
			<DocProgress
				:progress="progress"
				:text-id="`${id}-done`"
				class="mt-2.5 max-w-[20rem]"
				data-testid="document-progress"
			/>
		</span>

		<span
			v-if="changed"
			class="whitespace-nowrap text-xs tabular-nums text-ink-gray-5"
			:title="changed.full"
			data-testid="document-changed"
			><span aria-hidden="true">{{ changed.short }}</span
			><span :id="`${id}-changed`" class="sr-only">{{
				changed.full
			}}</span></span
		>
	</router-link>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { changedAt, type DocumentSummary } from '@/utils/documentList'
import { countsProgress } from '@/utils/documentView'
import DocProgress from '@/components/Documents/DocProgress.vue'

const props = defineProps<{
	course: string
	doc: DocumentSummary
}>()

const id = `document-row-${useId()}`

const progress = computed(() =>
	countsProgress(props.doc.blocks_filled, props.doc.blocks_total)
)
const changed = computed(() => changedAt(props.doc.modified))
const described = computed(
	() =>
		[
			props.doc.purpose ? `${id}-purpose` : '',
			changed.value ? `${id}-changed` : '',
		]
			.filter(Boolean)
			.join(' ') || undefined
)
</script>
