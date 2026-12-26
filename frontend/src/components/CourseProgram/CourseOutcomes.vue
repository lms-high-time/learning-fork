<template>
	<!-- What the course teaches, for someone deciding on it: a few large skills
	the author wrote for this page, not the full list the agent checks by
	(learning-services#1007). -->
	<section
		data-testid="course-outcomes"
		aria-labelledby="course-outcomes-title"
	>
		<h2
			id="course-outcomes-title"
			class="mb-4 text-3xl-semibold text-ink-gray-9"
		>
			{{ __('After the course you will be able to') }}
		</h2>
		<ul class="max-w-prose space-y-4">
			<li v-for="skill in skills" :key="skill.title">
				<h3 class="text-lg-semibold text-ink-gray-9">{{ skill.title }}</h3>
				<p v-if="skill.text" class="mt-1 text-p-base text-ink-gray-7">
					{{ skill.text }}
				</p>
			</li>
		</ul>
	</section>
</template>

<script setup lang="ts">
import type { CourseSkill } from '@/utils/courseProgram'

defineProps<{
	skills: CourseSkill[]
}>()
</script>
