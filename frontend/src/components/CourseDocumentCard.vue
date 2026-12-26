<template>
	<section
		v-if="documents.length"
		class="space-y-4"
		data-testid="course-documents"
	>
		<h2 class="text-3xl-semibold text-ink-gray-9">
			{{ enrolled ? __('Your document') : __('What you will get') }}
		</h2>
		<div
			v-for="doc in documents"
			:key="doc.artifact"
			class="max-w-prose space-y-2"
		>
			<div class="flex items-start gap-2">
				<span
					class="lucide-file-text mt-1 size-5 shrink-0 text-ink-gray-6"
					aria-hidden="true"
				/>
				<span class="text-lg-semibold text-ink-gray-9">{{ doc.title }}</span>
			</div>
			<!-- The count and its bar are «My documents»', and what the
			agent wrote since the student looked (design §8). -->
			<template v-if="enrolled && doc.blocks_total">
				<DocProgress
					:progress="summaryProgress(doc)"
					class="max-w-[28rem] pt-1"
					data-testid="course-document-progress"
				/>
				<p
					v-if="doc.new_since_visit"
					class="text-p-sm text-ink-blue-8"
					data-testid="course-document-news"
				>
					{{ plural(doc.new_since_visit, AGENT_ADDED) }}
				</p>
			</template>
			<!-- What this document is for, in the course's own words: a line about
			any document promised «your own project» to those without one, and a
			list of its sections meant little before the course
			(learning-services#1007). -->
			<p
				v-if="doc.purpose"
				class="whitespace-pre-line text-p-base text-ink-gray-7"
				data-testid="course-document-purpose"
			>
				{{ doc.purpose }}
			</p>
			<!-- The button is the link itself: a button inside a link is two
			controls for one action. -->
			<div v-if="enrolled && doc.blocks_total" class="pt-1">
				<Button
					variant="subtle"
					:label="__('Open the document')"
					:route="{
						name: 'Document',
						params: { courseName, artifact: doc.artifact },
					}"
				/>
			</div>
		</div>
	</section>
</template>

<script setup lang="ts">
import { Button } from 'frappe-ui'
import DocProgress from '@/components/Documents/DocProgress.vue'
import type { ProgramDocument } from '@/utils/courseProgram'
import { AGENT_ADDED, summaryProgress } from '@/utils/documentView'
import { plural } from '@/utils/plural'

// What the course leaves the student with (learning-services#340): for a
// visitor its promise, for a student the document itself and how far it is.
// A section of the overview's main column, between the task the course helps
// with and its programme (learning-services#854).
defineProps<{
	documents: ProgramDocument[]
	courseName: string
	enrolled: boolean
}>()
</script>
