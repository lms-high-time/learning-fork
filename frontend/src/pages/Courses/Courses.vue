<template>
	<ListPage
		:breadcrumbs="breadcrumbs"
		:title="__('All Courses')"
		:rows="courses.data || []"
		:loading="courses.list.loading || reloading"
		:total-count="courseCount"
		:has-next-page="courses.hasNextPage"
		:page-length-options="pageLengthOptions"
		v-model:page-length="pageLength"
		empty-name="Courses"
		empty-icon="lucide-book-open"
		:empty-title="emptyState?.title"
		:empty-description="emptyState?.description"
		:search-query="title"
		:filtered="Boolean(currentCategory)"
		@load-more="courses.next()"
		@clear-filters="clearFilters"
	>
		<template v-if="emptyState" #empty-actions>
			<EmptyStateActions
				list="courses"
				:tab="currentTab"
				:create-label="__('New Course')"
				docs="https://docs.frappe.io/learning/create-a-course"
				@create="newCourseFromEmptyState"
			/>
		</template>

		<template #actions>
			<div v-if="canCreateCourse()" class="flex items-center gap-2">
				<Dropdown
					align="end"
					side="bottom"
					:options="importMenu"
					@update:open="(open) => open && capture('course_import_menu_opened')"
				>
					<Button variant="subtle">
						{{ __('Import') }}
					</Button>
				</Dropdown>
				<Button variant="solid" @click="openNewCourse">
					<template #prefix>
						<span class="lucide-plus size-4" />
					</template>
					{{ __('New Course') }}
				</Button>
			</div>
		</template>

		<!-- The header above already names the page; the h1 stays for screen
		readers so the page keeps its landmark. -->
		<template #name>
			<span class="sr-only">{{ __('All Courses') }}</span>
		</template>

		<template #filters>
			<TabButtons
				:options="courseTabs"
				v-model="currentTab"
				class="!w-fit shrink-0"
			/>
			<FormControl
				v-model="title"
				:placeholder="__('Search')"
				:aria-label="__('Search')"
				type="text"
			>
				<template #prefix>
					<span class="lucide-search size-4 text-ink-gray-5" />
				</template>
			</FormControl>
			<ClearableCombobox
				v-if="categories.data?.length"
				v-model="currentCategory"
				:options="categories.data.filter((c) => c.value)"
				:placeholder="__('Category')"
				@update:modelValue="updateCourses()"
			/>
		</template>

		<template #card="{ row }">
			<router-link
				:to="{ name: 'CourseDetail', params: { courseName: row.name } }"
			>
				<CourseCard :course="row" />
			</router-link>
		</template>
	</ListPage>

	<router-view />
</template>
<script setup>
import {
	Button,
	createListResource,
	createResource,
	Dropdown,
	FormControl,
	TabButtons,
	usePageMeta,
} from 'frappe-ui'
import ClearableCombobox from '@/components/Controls/ClearableCombobox.vue'
import ListPage from '@/components/Layouts/ListPage.vue'
import EmptyStateActions from '@/components/EmptyStateActions.vue'
import { computed, inject, onMounted, ref, watch } from 'vue'
import { sessionStore } from '@/stores/session'
import { canCreateCourse } from '@/utils'
import CourseCard from '@/components/CourseCard.vue'
import { useRouter } from 'vue-router'
import { openFormRoute } from '@/composables/useFormRoute'
import { useSpace } from '@/stores/space'
import { setFormSource } from '@/composables/formTracking'
import { useTelemetry } from '@framework/ui/telemetry/index'

const user = inject('$user')
const dayjs = inject('$dayjs')
const start = ref(0)
const currentCategory = ref(null)
const title = ref('')
const filters = ref({})
const currentTab = ref('live')
const { brand } = sessionStore()
const router = useRouter()
const space = useSpace()

onMounted(async () => {
	setFiltersFromQuery()
	// The organization's list is known only once the space is: fetching first
	// would draw every course and then snap to the narrower list.
	await space.load()
	updateCourses()
	// TextInput emits on input and change; watched after query hydration to avoid a refetch.
	watch(title, updateCourses)
})

const setFiltersFromQuery = () => {
	let queries = new URLSearchParams(location.search)
	title.value = queries.get('title') || ''
	currentCategory.value = queries.get('category') || null
	const tab = queries.get('tab')
	if (tab) currentTab.value = tab
	// Compatibility shim: ?newCourse=1 was this page's ad-hoc deep link before
	// /courses/new existed. BatchCourseModal.vue:27 still emits it, as may
	// bookmarks and anything outside the SPA, so forward it rather than drop it.
	// replace(), so the query-param URL is not left behind as an entry the user
	// can go Back to and re-open the form from.
	if (queries.get('newCourse') == '1') {
		router.replace({ name: 'NewCourse' })
	}
}

const courses = createListResource({
	doctype: 'LMS Course',
	url: 'lms.lms.utils.get_courses',
	cache: ['courses', user.data?.name],
	pageLength: 24,
	start: start.value,
})

// The tabs filter on `enrolled`, `created` and `live`, which are not fields,
// so `frappe.client.get_count` cannot answer this; only the endpoint that
// resolves them can. Without it the footer can say how many rows it has but
// not how many there are.
const courseCountResource = createResource({
	url: 'lms.lms.utils.get_course_count',
	makeParams: () => ({ filters: filters.value }),
	onError: (error) => {
		console.error(error)
	},
})

const courseCount = computed(() => courseCountResource.data ?? null)

// A choice of page size means nothing while everything fits on one page.
const pageLengthOptions = computed(() =>
	courseCount.value > 24 ? [24, 60, 120] : []
)

const getCourseCount = () => {
	// Same sequencing hazard as the list: nothing orders the responses, so a
	// slow count for filters the user has left would overwrite the current one.
	courseCountResource.abort()
	courseCountResource.submit()
}

// `list.loading` goes false mid-request: the aborted fetch's tail resolves
// after the new reload() has started and clears the flag for it, so the empty
// state flashes until the reload lands.
const reloading = ref(false)

const reloadCourses = async () => {
	reloading.value = true
	try {
		await courses.reload()
	} finally {
		reloading.value = false
	}
}

const pageLength = computed({
	get: () => courses.pageLength,
	set: (value) => {
		// reload() refetches only the rows already loaded when start > 0, so
		// without rewinding to the first page a bigger page size changes nothing.
		courses.update({ pageLength: value, start: 0 })
		reloadCourses()
	},
})

const categories = createListResource({
	doctype: 'LMS Category',
	url: 'lms.lms.utils.get_course_categories',
	cache: ['course_categories'],
	auto: true,
})

const clearFilters = () => {
	currentCategory.value = null
	// The title watcher reloads on its own; reloading here as well fetches twice.
	if (title.value) title.value = ''
	else updateCourses()
}

const updateCourses = () => {
	updateFilters()
	// createResource keeps no request sequence: every response assigns
	// `data`, so a slow fetch for filters the user has already left repaints
	// the list with the wrong courses seconds later. Cancel it first: an
	// aborted fetch is swallowed and never reaches the list.
	courses.list.abort()
	courses.update({
		filters: filters.value,
	})
	reloadCourses()
	getCourseCount()
}

const updateFilters = () => {
	updateCategoryFilter()
	updateTitleFilter()
	updateTabFilter()
	updateStudentFilter()
	updateSpaceFilter()
	setQueryParams()
}

const updateCategoryFilter = () => {
	if (currentCategory.value) {
		filters.value['category'] = currentCategory.value
	} else {
		delete filters.value['category']
	}
}

const updateTitleFilter = () => {
	if (title.value) {
		filters.value['title'] = ['like', `%${title.value}%`]
	} else {
		delete filters.value['title']
	}
}

const updateTabFilter = () => {
	delete filters.value['live']
	delete filters.value['created']
	delete filters.value['published_on']
	delete filters.value['upcoming']

	if (currentTab.value == 'enrolled' && user.data?.is_student) {
		filters.value['enrolled'] = 1
		delete filters.value['published']
	} else {
		delete filters.value['published']
		delete filters.value['enrolled']

		if (currentTab.value == 'live') {
			// Open courses only: announcements have their own tab
			// (learning-services#397).
			filters.value['published'] = 1
			filters.value['upcoming'] = 0
			filters.value['live'] = 1
		} else if (currentTab.value == 'upcoming') {
			filters.value['upcoming'] = 1
		} else if (currentTab.value == 'new') {
			filters.value['published'] = 1
			filters.value['published_on'] = [
				'>=',
				dayjs().add(-3, 'month').format('YYYY-MM-DD'),
			]
		} else if (currentTab.value == 'created') {
			filters.value['created'] = 1
		} else if (currentTab.value == 'unpublished') {
			filters.value['published'] = 0
		}
	}
}

const updateStudentFilter = () => {
	if (!user.data || (user.data?.is_student && currentTab.value != 'enrolled')) {
		filters.value['published'] = 1
	}
}

// In an organization's space a student sees its courses: the Enrolled tab holds
// the ones it gave them or they took from its catalog, the other tabs add what
// it opened (learning-services#347). The personal space holds everything, so it
// narrows nothing. Staff are not narrowed: they manage the catalog, not study it.
const updateSpaceFilter = () => {
	delete filters.value['name']
	if (!user.data?.is_student || !space.isOrganization) return
	const ids =
		currentTab.value == 'enrolled'
			? space.myCourseIds
			: [...space.myCourseIds, ...space.catalogIds]
	// `enrolled` would replace the list with every enrolment the learner has.
	delete filters.value['enrolled']
	// An empty `in` is invalid SQL; a name no course has matches nothing.
	filters.value['name'] = ['in', ids.length ? ids : ['']]
}

const setQueryParams = () => {
	let queries = new URLSearchParams(location.search)
	let filterKeys = {
		title: title.value,
		category: currentCategory.value,
	}

	Object.keys(filterKeys).forEach((key) => {
		if (filterKeys[key]) {
			queries.set(key, filterKeys[key])
		} else {
			queries.delete(key)
		}
	})

	let queryString = ''
	if (queries.toString()) {
		queryString = `?${queries.toString()}`
	}

	// Carry the existing state forward rather than replacing it with `{}`. This
	// page hosts form child routes whose open/close semantics hang off a marker
	// in history.state, and that marker only survives a reload through
	// window.history. `{}` also being truthy means vue-router never re-seeds its
	// own `position` key after such a reload, so every later pop delta is NaN.
	history.replaceState(history.state, '', `${location.pathname}${queryString}`)
}

watch(currentTab, () => {
	updateCourses()
})

const courseTabs = computed(() => {
	let tabs = [
		{
			label: __('Published'),
			value: 'live',
		},
		{
			label: __('Coming soon'),
			value: 'upcoming',
		},
	]
	if (
		user.data?.is_moderator ||
		user.data?.is_instructor ||
		user.data?.is_evaluator
	) {
		tabs.push({ label: __('Created'), value: 'created' })
		tabs.push({ label: __('Unpublished'), value: 'unpublished' })
	} else if (user.data) {
		tabs.push({ label: __('Enrolled'), value: 'enrolled' })
	}
	return tabs
})

const { capture } = useTelemetry()

// openFormRoute, not a bare router.push: it stamps the history entry so the
// form's own close() pops it instead of replacing.
const openNewCourse = () => {
	setFormSource('header_button')
	openFormRoute(router, { name: 'NewCourse' })
}

// What lands in this list and how to start it, for the person who would fill it;
// learners keep the default wording.
const emptyState = computed(() => {
	if (!canCreateCourse()) return null
	switch (currentTab.value) {
		case 'live':
			return {
				title: __('Publish your first course'),
				description: __(
					'Turn what you know into lessons, quizzes and a certificate people can take at their own pace.'
				),
			}
		case 'upcoming':
			return {
				title: __('No upcoming courses'),
				description: __(
					'Courses marked as upcoming show up here, so learners can see what is coming next.'
				),
			}
		case 'created':
			return {
				title: __('No courses created by you'),
				description: __(
					'Courses you create or teach show up here, for your team, students or customers.'
				),
			}
		case 'unpublished':
			return {
				title: __('No unpublished courses'),
				description: __(
					'New courses wait here while you build them. Publish one when it is ready.'
				),
			}
		default:
			return null
	}
})

function newCourseFromEmptyState() {
	setFormSource('empty_state')
	openFormRoute(router, { name: 'NewCourse' })
}

const importMenu = computed(() => [
	{
		label: __('Import from a spreadsheet'),
		icon: 'lucide-upload',
		onClick() {
			capture('course_import_clicked', { via: 'spreadsheet' })
			router.push({ name: 'NewDataImport', params: { doctype: 'LMS Course' } })
		},
	},
	{
		label: __('Import via ZIP'),
		icon: 'lucide-folder-plus',
		onClick() {
			capture('course_import_clicked', { via: 'zip' })
			openFormRoute(router, { name: 'CourseImport' })
		},
	},
])

const breadcrumbs = computed(() => [
	{
		label: __('Courses'),
		route: { name: 'Courses' },
	},
])

usePageMeta(() => {
	return {
		title: __('Courses'),
		icon: brand.favicon,
	}
})
</script>
