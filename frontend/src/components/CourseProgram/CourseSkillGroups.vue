<template>
	<!-- The «Skills» tab of a course with large skills: the same few the page
	shows a visitor, each opening to the skills the agent checks and to where
	the student stands in them (learning-services#1007). -->
	<section data-testid="course-skill-groups" class="max-w-prose space-y-8">
		<p class="text-p-base text-ink-gray-7">
			{{
				__(
					'The course checks these skills in your conversation with the agent instead of a test.'
				)
			}}
		</p>
		<ul class="space-y-8">
			<li v-for="skill in skills" :key="skill.title">
				<h2 class="text-lg-semibold text-ink-gray-9">{{ skill.title }}</h2>
				<p v-if="skill.text" class="mt-1 text-p-base text-ink-gray-7">
					{{ skill.text }}
				</p>
				<details v-if="skill.parts.length" class="group/parts mt-3">
					<summary
						class="inline-flex cursor-pointer list-none items-center gap-1 rounded-4 text-p-sm font-medium text-ink-gray-6 hover:text-ink-gray-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-blue-6 [&::-webkit-details-marker]:hidden"
					>
						{{ __('What it is made of') }}
						<!-- Said aloud after the same words under every skill. -->
						<span class="sr-only">: {{ skill.title }}</span>
						<span
							class="lucide-chevron-down size-4 transition-transform group-open/parts:rotate-180 motion-reduce:transition-none"
							aria-hidden="true"
						/>
					</summary>
					<ul
						class="mt-3 space-y-3 border-s-2 border-outline-gray-2 ps-4"
						data-testid="course-skill-parts"
					>
						<li v-for="part in skill.parts" :key="part.key">
							<span class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
								<span class="text-p-base font-medium text-ink-gray-8">
									{{ part.title }}
								</span>
								<CompetencyLevel :competency="part" />
							</span>
							<span
								v-if="part.description"
								class="block text-p-sm text-ink-gray-6"
							>
								{{ part.description }}
							</span>
						</li>
					</ul>
				</details>
			</li>
		</ul>
	</section>
</template>

<script setup lang="ts">
import type { CourseSkill } from '@/utils/courseProgram'
import CompetencyLevel from '@/components/CourseProgram/CompetencyLevel.vue'

defineProps<{
	skills: CourseSkill[]
}>()
</script>
