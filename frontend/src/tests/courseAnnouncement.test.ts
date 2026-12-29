/**
 * An announced course (learning-services#389) on its page and in the catalog:
 * the page lists the course objectives in place of the programme and the
 * outline, and the catalog card says the course is in the works.
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { reactive } from 'vue'

const mapData: { value: unknown } = { value: null }
const route = { query: {} as Record<string, string> }
const replace = vi.fn()
const call = vi.fn(() => Promise.resolve({ ok: true }))

vi.mock('vue-router', () => ({
	useRoute: () => route,
	useRouter: () => ({ replace }),
}))

vi.mock('@/stores/space', () => ({
	PERSONAL: 'personal',
	useSpace: () => ({
		load: () => Promise.resolve(),
		paramFor: () => 'personal',
		enrolFor: () => 'personal',
		isOrganization: false,
		hasOrganizations: false,
		current: 'personal',
		spaces: [],
		myCourseIds: [],
		catalogIds: [],
	}),
}))

vi.mock('frappe-ui', () => ({
	call: (...args: unknown[]) => call(...(args as [])),
	Badge: { template: '<span><slot /></span>' },
	Tooltip: { template: '<span><slot /></span>' },
	createResource: (opts: { url: string }) =>
		reactive({
			...opts,
			data:
				opts.url === 'lms_frappe_app.api.public.course_map'
					? mapData.value
					: null,
			loading: false,
			fetch: vi.fn(() => Promise.resolve()),
			reload: vi.fn(),
		}),
}))
vi.mock('@/utils/', () => ({
	formatAmount: (a: unknown) => String(a),
	formatRating: (r: unknown) => String(r),
}))
vi.mock('@/utils', () => ({
	formatAmount: (a: unknown) => String(a),
	formatRating: (r: unknown) => String(r),
}))
vi.mock('@/utils/theme', () => ({ theme: { value: 'light' } }))
vi.mock('@/utils/sanitizeRichHTML', () => ({
	sanitizeRichHTML: (h: string) => h,
}))
vi.mock('@/stores/session', () => ({
	sessionStore: () => ({ user: null }),
}))
vi.mock('@/components/CourseCardOverlay.vue', () => ({
	default: {
		props: ['course', 'notify'],
		template: '<div data-testid="overlay" :data-notify="String(notify)" />',
	},
}))
vi.mock('@/components/CourseOutline.vue', () => ({
	default: { template: '<div data-testid="outline" />' },
}))
vi.mock('@/components/SkeletonLoader.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseReviews.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseInstructors.vue', () => ({
	default: { template: '<div data-testid="instructors" />' },
}))
vi.mock('@/components/UserAvatar.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/RelatedCourses.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/ProgressBar.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseProgram/CourseChapters.vue', () => ({
	default: { template: '<div data-testid="program" />' },
}))

vi.stubGlobal('__', (s: string) => s)

import { CourseOverviewHost } from './helpers/courseOverviewHost'
import CourseCard from '@/components/CourseCard.vue'

const mountOverview = (course: Record<string, unknown>) =>
	mount(CourseOverviewHost, {
		props: { course: reactive({ data: { instructors: [], ...course } }) },
		global: {
			provide: { $user: { data: { name: 'a@b.c', username: 'a' } } },
			mocks: { __: (s: string) => s },
			stubs: { CourseDocumentCard: true },
		},
	})

describe('CourseOverview of an announced course', () => {
	it('lists the course objectives in place of the programme', async () => {
		mapData.value = {
			data: {
				course: 'ops',
				title: 'Стыки',
				upcoming: true,
				notify: true,
				objectives: ['Описать процесс', 'Найти стыки'],
				chapters: [],
				documents: [],
			},
		}
		const wrapper = mountOverview({ name: 'ops', title: 'Стыки', upcoming: 1 })
		await flushPromises()

		const section = wrapper.get('[data-testid="course-announcement"]')
		expect(section.findAll('li').map((li) => li.text())).toEqual([
			'Описать процесс',
			'Найти стыки',
		])
		expect(wrapper.find('[data-testid="outline"]').exists()).toBe(false)
		expect(wrapper.find('[data-testid="program"]').exists()).toBe(false)
		expect(
			wrapper
				.findAll('[data-testid="overlay"]')
				.map((o) => o.attributes('data-notify')),
		).toContain('true')
	})

	it('holds a placeholder, not an empty state, until the map arrives', async () => {
		mapData.value = null
		const wrapper = mountOverview({ name: 'ops', title: 'Стыки', upcoming: 1 })
		await flushPromises()

		expect(
			wrapper.find('[data-testid="course-announcement-loading"]').exists(),
		).toBe(true)
		expect(wrapper.text()).not.toContain('This course is coming soon.')
		expect(wrapper.find('[data-testid="outline"]').exists()).toBe(false)
	})

	it('drops «About» when it only repeats the introduction', async () => {
		mapData.value = null
		const same = mountOverview({
			name: 'ops',
			title: 'Стыки',
			upcoming: 1,
			short_introduction: 'Найдите стыки.',
			description: '<p>Найдите стыки.</p>',
		})
		const other = mountOverview({
			name: 'ops',
			title: 'Стыки',
			upcoming: 1,
			short_introduction: 'Найдите стыки.',
			description: '<p>Курс для руководителей отделов.</p>',
		})
		await flushPromises()

		expect(same.find('[data-testid="course-about"]').exists()).toBe(false)
		expect(same.find('[data-testid="course-about-first"]').exists()).toBe(false)
		expect(other.find('[data-testid="course-about-first"]').exists()).toBe(true)
	})

	it('subscribes a guest who came back from the login page', async () => {
		mapData.value = {
			data: {
				upcoming: true,
				notify: false,
				objectives: [],
				chapters: [],
				documents: [],
			},
		}
		route.query = { notify: '1' }
		call.mockClear()
		replace.mockClear()
		mountOverview({ name: 'ops', title: 'Стыки', upcoming: 1 })
		await flushPromises()

		expect(call).toHaveBeenCalledWith(
			'lms_frappe_app.api.student.notify_when_released',
			{
				course: 'ops',
			},
		)
		expect(replace).toHaveBeenCalledWith({ query: {} })
		route.query = {}
	})

	it('keeps the outline for the course author', async () => {
		mapData.value = null
		const wrapper = mountOverview({
			name: 'ops',
			title: 'Стыки',
			upcoming: 1,
			instructors: [{ username: 'a' }],
		})
		await flushPromises()

		expect(wrapper.find('[data-testid="course-announcement"]').exists()).toBe(
			false,
		)
	})

	it('keeps the course as it was for a published course', async () => {
		mapData.value = null
		const wrapper = mountOverview({ name: 'p3', title: 'P3', upcoming: 0 })
		await flushPromises()

		expect(wrapper.find('[data-testid="course-announcement"]').exists()).toBe(
			false,
		)
	})
})

describe('CourseOverview for a tester', () => {
	it('says the course is tested before publication', async () => {
		mapData.value = { data: { tester: true, chapters: [], documents: [] } }
		const wrapper = mountOverview({
			name: 'draft',
			title: 'Черновик',
			published: 0,
		})
		await flushPromises()

		expect(wrapper.get('[data-testid="course-tester-note"]').text()).toContain(
			'The course is not published yet',
		)
	})

	it('says nothing to anyone else', async () => {
		mapData.value = { data: { chapters: [], documents: [] } }
		const wrapper = mountOverview({ name: 'p3', title: 'P3', published: 1 })
		await flushPromises()

		expect(wrapper.find('[data-testid="course-tester-note"]').exists()).toBe(
			false,
		)
	})
})

describe('the course author', () => {
	// learning-services#396: one author for every course says nothing yet.
	it('is not named on the course page', async () => {
		mapData.value = null
		const wrapper = mountOverview({
			name: 'p3',
			title: 'P3',
			upcoming: 0,
			instructors: [{ name: 'admin@example.com', full_name: 'Administrator' }],
		})
		await flushPromises()

		expect(wrapper.find('[data-testid="instructors"]').exists()).toBe(false)
	})

	it('leaves no separator hanging after the last item', async () => {
		mapData.value = null
		const wrapper = mountOverview({
			name: 'p3',
			title: 'P3',
			upcoming: 0,
			rating: 4.5,
			instructors: [{ name: 'admin@example.com' }],
		})
		await flushPromises()

		expect(wrapper.findAll('.lucide-dot')).toHaveLength(0)
	})

	it('is not named on the catalog card', () => {
		const wrapper = mount(CourseCard, {
			props: {
				course: {
					title: 'P3',
					instructors: [
						{ name: 'admin@example.com', full_name: 'Administrator' },
					],
				},
			},
			global: { mocks: { __: (s: string) => s } },
		})

		expect(wrapper.find('[data-testid="instructors"]').exists()).toBe(false)
	})
})

describe('CourseCard of an announced course', () => {
	const mountCard = (course: Record<string, unknown>) =>
		shallowMount(CourseCard, {
			props: { course: { title: 'Стыки', instructors: [], ...course } },
			global: { mocks: { __: (s: string) => s } },
		})

	it('says the course is in the works', () => {
		expect(
			mountCard({ upcoming: 1 })
				.find('[data-testid="course-card-upcoming"]')
				.exists(),
		).toBe(true)
		expect(
			mountCard({ upcoming: 0 })
				.find('[data-testid="course-card-upcoming"]')
				.exists(),
		).toBe(false)
	})
})
