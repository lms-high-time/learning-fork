<template>
	<!-- A lesson of the programme: its opening and the way in. Its topics and
	document sections are on the lesson's own page: here they repeated the title
	(learning-services#1007). -->
	<details
		class="group/lesson"
		data-testid="course-lesson"
		:data-status="status"
	>
		<summary
			class="flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-gray-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-blue-6 [&::-webkit-details-marker]:hidden"
		>
			<span
				class="flex size-5 shrink-0 items-center justify-center"
				aria-hidden="true"
			>
				<span
					v-if="status === 'completed'"
					class="lucide-circle-check size-5 text-ink-green-6"
				/>
				<span
					v-else-if="status === 'next'"
					class="lucide-circle-arrow-right size-5 text-ink-blue-7"
				/>
				<span
					v-else-if="status === 'in-progress'"
					class="lucide-circle-dashed size-5 text-ink-blue-7"
				/>
				<span
					v-else-if="status === 'ahead'"
					class="lucide-circle size-5 text-ink-gray-4"
				/>
				<span v-else class="text-p-sm tabular-nums text-ink-gray-5">{{
					number
				}}</span>
			</span>
			<span
				class="min-w-0 flex-1 text-p-base"
				:class="
					status === 'next'
						? 'font-semibold text-ink-gray-9'
						: 'text-ink-gray-8'
				"
			>
				{{ lesson.title }}
				<span v-if="statusWord" class="sr-only"> — {{ statusWord }}</span>
			</span>
			<span
				v-if="status === 'next'"
				class="shrink-0 rounded-full bg-surface-blue-2 px-2 py-0.5 text-p-xs font-medium text-ink-blue-7"
				aria-hidden="true"
			>
				{{ __('Up next') }}
			</span>
			<span
				v-else-if="status === 'in-progress'"
				class="shrink-0 text-p-xs text-ink-gray-6"
				aria-hidden="true"
			>
				{{ __('Lesson in progress') }}
			</span>
			<span
				class="lucide-chevron-down size-4 shrink-0 text-ink-gray-4 transition-transform group-open/lesson:rotate-180 motion-reduce:transition-none"
				aria-hidden="true"
			/>
		</summary>
		<div class="space-y-4 pb-4 pe-2 ps-10 pt-1">
			<p
				v-if="lesson.hook"
				class="max-w-prose whitespace-pre-line text-p-base text-ink-gray-7"
			>
				{{ lesson.hook }}
			</p>
			<a
				:href="safeUrl(lessonHref)"
				data-testid="lesson-open"
				class="inline-flex min-h-11 items-center gap-1 text-p-base font-medium text-ink-blue-7 hover:underline"
			>
				{{ __('Open lesson') }}
				<span class="lucide-arrow-right size-4" aria-hidden="true" />
			</a>
		</div>
	</details>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { safeUrl } from '@/utils/safeUrl'
import type { LessonStatus, ProgramLesson } from '@/utils/courseProgram'

const props = defineProps<{
	lesson: ProgramLesson
	status: LessonStatus
	number: number
	lessonHref: string
}>()

const statusWord = computed((): string => {
	switch (props.status) {
		case 'completed':
			return __('Lesson complete')
		case 'in-progress':
			return __('Lesson in progress')
		case 'next':
			return __('Up next')
		default:
			return ''
	}
})
</script>
