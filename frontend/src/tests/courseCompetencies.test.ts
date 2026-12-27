/**
 * The course's skills (learning-services#843) moved off the overview onto a
 * tab of their own (learning-services#854): the overview speaks of the task,
 * the document and the programme; the «Skills» tab lists the integrative
 * skills with their parts shown under each, then the base ones no integrative
 * skill takes in, under a heading of their own. Which viewers get the tab is
 * in courseSkillsTab.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import type {
	CourseCompetency,
	CourseSkill,
	ProgramData,
} from '@/utils/courseProgram'

const mapData: { value: unknown } = { value: null }

vi.mock('vue-router', () => ({
	useRoute: () => ({ query: {} }),
	useRouter: () => ({ replace: vi.fn() }),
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
	call: vi.fn(() => Promise.resolve({ ok: true })),
	Badge: { template: '<span><slot /></span>' },
	createResource: (opts: { url: string }) =>
		reactive({
			...opts,
			data:
				opts.url === 'lms_frappe_app.api.public.course_map'
					? mapData.value
					: null,
			fetched: true,
			loading: false,
			fetch: vi.fn(() => Promise.resolve()),
			reload: vi.fn(),
		}),
}))
vi.mock('@/utils/', () => ({
	formatAmount: (a: unknown) => String(a),
	formatRating: (r: unknown) => String(r),
}))
vi.mock('@/utils/sanitizeRichHTML', () => ({
	sanitizeRichHTML: (h: string) => h,
}))
vi.mock('@/components/CourseCardOverlay.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseOutline.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/SkeletonLoader.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseReviews.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseInstructors.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/UserAvatar.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/RelatedCourses.vue', () => ({
	default: { template: '<div />' },
}))
vi.mock('@/components/CourseProgram/CourseChapters.vue', () => ({
	default: { template: '<section data-testid="program" />' },
}))

import { CourseOverviewHost } from './helpers/courseOverviewHost'
import CourseCompetencies from '@/components/CourseProgram/CourseCompetencies.vue'
import CourseSkillGroups from '@/components/CourseProgram/CourseSkillGroups.vue'

const base = (key: string, title: string): CourseCompetency => ({
	key,
	kind: 'base',
	title,
	description: `Описание: ${title}`,
})

const competencies: CourseCompetency[] = [
	{
		key: 'launch',
		kind: 'integrative',
		title: 'Запуск проекта',
		description: 'Запускаете проект со спонсором и целью.',
		parts: [base('sponsor', 'Выбор спонсора'), base('goal', 'Цель проекта')],
	},
	base('ops', 'Проект и операции'),
]

const program = (list: CourseCompetency[]): ProgramData => ({
	course: 'course-1',
	title: 'Проекты',
	documents: [],
	competencies: list,
	chapters: [
		{
			title: 'Запуск',
			lessons: [
				{ id: 'l-1', number: 1, title: 'Урок', hook: null, objectives: [] },
			],
		},
	],
})

const skills: CourseSkill[] = [
	{
		title: 'Запускать проект',
		text: 'Договариваетесь о цели и начинаете.',
		parts: [
			{
				...base('sponsor', 'Выбор спонсора'),
				target: 3,
				status: 'level',
				level: 3,
			},
			base('goal', 'Цель проекта'),
		],
	},
]

const mountOverview = (membership: unknown = null) =>
	mount(CourseOverviewHost, {
		props: {
			course: reactive({
				data: {
					name: 'course-1',
					title: 'Проекты',
					instructors: [],
					membership,
				},
			}) as never,
		},
		global: {
			provide: { $user: { data: { name: 'a@b.c' } } },
			mocks: { __: (s: string) => s },
			stubs: {
				CourseDocumentCard: {
					template: '<section data-testid="course-documents" />',
				},
			},
		},
	})

afterEach(() => {
	mapData.value = null
	document.body.innerHTML = ''
})

describe('the overview of a course with skills', () => {
	it('lists no skills: they have a tab of their own', async () => {
		mapData.value = { data: program(competencies) }
		const wrapper = mountOverview()
		await flushPromises()

		expect(wrapper.find('[data-testid="course-competencies"]').exists()).toBe(
			false
		)
		expect(wrapper.text()).not.toContain('Запуск проекта')
		expect(wrapper.find('[data-testid="program"]').exists()).toBe(true)
	})

	it('puts the document in the main column, once, before the programme', async () => {
		mapData.value = { data: program(competencies) }
		const wrapper = mountOverview()
		await flushPromises()

		const documents = wrapper.findAll('[data-testid="course-documents"]')
		expect(documents).toHaveLength(1)
		expect(documents[0].element.closest('aside')).toBeNull()
		const program_ = wrapper.get('[data-testid="program"]')
		expect(
			documents[0].element.compareDocumentPosition(program_.element) &
				Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy()
	})
})

// learning-services#1007
describe('a course with large skills', () => {
	it('shows a visitor the few on the overview, without the ones they are made of', async () => {
		mapData.value = { data: { ...program(competencies), skills } }
		const wrapper = mountOverview()
		await flushPromises()

		const block = wrapper.get('[data-testid="course-outcomes"]')
		expect(block.get('h2').text()).toBe('After the course you will be able to')
		expect(block.findAll('h3').map((h) => h.text())).toEqual([
			'Запускать проект',
		])
		expect(block.text()).toContain('Договариваетесь о цели и начинаете.')
		expect(wrapper.text()).not.toContain('Выбор спонсора')
	})

	// learning-services#1008
	it('tells a visitor, not a student, that a case of their own is optional', async () => {
		mapData.value = { data: { ...program(competencies), skills } }
		const line = '[data-testid="course-no-own-case"]'
		const visitor = mountOverview()
		await flushPromises()
		expect(visitor.get(line).text()).toContain('No case of your own?')
		const student = mountOverview({ name: 'm-1' })
		await flushPromises()
		expect(student.find(line).exists()).toBe(false)
	})

	it('leaves them to the tab for a student', async () => {
		mapData.value = { data: { ...program(competencies), skills } }
		const wrapper = mountOverview({ name: 'm-1' })
		await flushPromises()

		expect(wrapper.find('[data-testid="course-outcomes"]').exists()).toBe(false)
	})

	it('folds the parts, with the standing in each, under a skill on the tab', () => {
		const wrapper = mount(CourseSkillGroups, {
			props: { skills },
			global: { mocks: { __: (s: string) => s } },
		})

		expect(wrapper.get('details').attributes('open')).toBeUndefined()
		const parts = wrapper.findAll('[data-testid="course-skill-parts"] > li')
		expect(parts).toHaveLength(2)
		expect(parts[0].text()).toContain('Выбор спонсора')
		expect(parts[0].text()).toContain('You apply it')
		expect(parts[1].find('[data-testid="competency-level"]').exists()).toBe(
			false
		)
	})
})

describe('CourseCompetencies, the «Skills» tab', () => {
	const mountBlock = (list: CourseCompetency[] = competencies) =>
		mount(CourseCompetencies, {
			props: { competencies: list },
			global: { mocks: { __: (s: string) => s } },
			attachTo: document.body,
		})

	it('says why the skills are there, and counts none of them', () => {
		const wrapper = mountBlock()

		expect(wrapper.get('p').text()).toBe(
			'The course checks these skills in your conversation with the agent instead of a test.'
		)
		expect(wrapper.text()).not.toMatch(/\d/)
	})

	it('lists the integrative ones with their parts shown, nothing to unfold', () => {
		const wrapper = mountBlock()

		const items = wrapper.findAll('[data-testid="course-competency"]')
		expect(items.map((item) => item.get('h2').text())).toEqual([
			'Запуск проекта',
		])
		expect(items[0].text()).toContain('Запускаете проект со спонсором и целью.')
		// A caption naming the list, not a heading repeated under every skill.
		const partsList = items[0].get('[data-testid="course-competency-parts"]')
		const caption = items[0].get(`#${partsList.attributes('aria-labelledby')}`)
		expect(caption.element.tagName).toBe('P')
		expect(caption.text()).toBe('What it is made of')
		expect(wrapper.find('button').exists()).toBe(false)
		const parts = wrapper.get('[data-testid="course-competency-parts"]')
		expect(parts.isVisible()).toBe(true)
		expect(
			parts
				.findAll('li')
				.map((li) => [
					li.get('[data-testid="competency-title"]').text(),
					li.get('.text-p-sm').text(),
				])
		).toEqual([
			['Выбор спонсора', 'Описание: Выбор спонсора'],
			['Цель проекта', 'Описание: Цель проекта'],
		])
	})

	it('lists the base ones apart, under a heading of their own', () => {
		const wrapper = mountBlock()

		const standalone = wrapper.get('[data-testid="course-competencies-base"]')
		const heading = standalone.get('h2')
		expect(heading.text()).toBe('Other skills')
		expect(standalone.attributes('aria-labelledby')).toBe(
			heading.attributes('id')
		)
		expect(standalone.text()).toContain('Проект и операции')
		expect(standalone.text()).toContain('Описание: Проект и операции')
		expect(standalone.text()).not.toContain('Выбор спонсора')
		// Set apart from the last integrative one, or it reads as its part.
		expect(standalone.classes()).toContain('border-t')
	})

	it('needs no heading for the base ones when there is nothing else', () => {
		const wrapper = mountBlock([base('ops', 'Проект и операции')])

		const standalone = wrapper.get('[data-testid="course-competencies-base"]')
		expect(standalone.find('h2').exists()).toBe(false)
		expect(standalone.attributes('aria-labelledby')).toBeUndefined()
		expect(standalone.classes()).not.toContain('border-t')
		expect(standalone.text()).toContain('Проект и операции')
	})
})

// Where an enrolled student stands, in the words of the scale and with no
// numbers (learning-services#857).
describe("CourseCompetencies, an enrolled student's levels", () => {
	const mountBlock = (list: CourseCompetency[]) =>
		mount(CourseCompetencies, {
			props: { competencies: list },
			global: { mocks: { __: (s: string) => s } },
		})
	const skill = (extra: Partial<CourseCompetency>): CourseCompetency => ({
		...base('ops', 'Проект и операции'),
		target: 2,
		...extra,
	})
	const badges = (wrapper: ReturnType<typeof mountBlock>) =>
		wrapper.findAll('[data-testid="competency-level"]')
	// What a sighted student reads on the badge: without the screen reader's
	// «Your level:» in front.
	const shown = (badge: { text: () => string }) =>
		badge.text().replace('Your level:', '').trim()

	it('shows no levels to a visitor: the server sends none', () => {
		const wrapper = mountBlock(competencies)

		expect(badges(wrapper)).toHaveLength(0)
	})

	it.each([
		[{ status: 'locked', level: null }, 'Ahead in the course'],
		[{ status: 'no_info', level: null }, 'Not checked yet'],
		[{ status: 'level', level: 1 }, 'You recognise it'],
		[{ status: 'level', level: 2 }, 'You explain it'],
		[{ status: 'level', level: 3 }, 'You apply it'],
		[{ status: 'level', level: 4 }, 'You transfer it'],
	])('says %o as «%s»', (standing, label) => {
		const wrapper = mountBlock([skill(standing)])

		const [badge] = badges(wrapper)
		expect(badge.text()).toContain(label)
		expect(badge.text()).not.toMatch(/\d/)
	})

	it('ticks a level that reaches the course goal', () => {
		const wrapper = mountBlock([
			skill({ status: 'level', level: 3, target: 3 }),
		])

		const [badge] = badges(wrapper)
		expect(badge.find('.lucide-check').exists()).toBe(true)
		expect(badge.get('[data-testid="competency-goal"]').text()).toContain(
			'course goal reached'
		)
		// Read after the title, the badge says whose level it is.
		expect(badge.text()).toContain('Your level:')
	})

	it('leaves a level below the course goal unticked', () => {
		const wrapper = mountBlock([
			skill({ status: 'level', level: 2, target: 3 }),
		])

		const [badge] = badges(wrapper)
		expect(badge.find('.lucide-check').exists()).toBe(false)
		expect(badge.find('[data-testid="competency-goal"]').exists()).toBe(false)
	})

	it('shows nothing for a standing it does not know', () => {
		const wrapper = mountBlock([skill({ status: 'credited', level: null })])

		expect(badges(wrapper)).toHaveLength(0)
	})

	it('shows the levels of an integrative skill and of its parts', () => {
		const wrapper = mountBlock([
			{
				...competencies[0],
				target: 3,
				status: 'level',
				level: 2,
				parts: [
					{
						...base('sponsor', 'Выбор спонсора'),
						target: 2,
						status: 'no_info',
						level: null,
					},
					{ ...base('goal', 'Цель проекта'), target: null },
				],
			},
		])

		const item = wrapper.get('[data-testid="course-competency"]')
		const parts = item.get('[data-testid="course-competency-parts"]')
		expect(
			parts.findAll('[data-testid="competency-level"]').map(shown)
		).toEqual(['Not checked yet'])
		expect(badges(wrapper).map(shown)).toEqual([
			'You explain it',
			'Not checked yet',
		])
	})
})
