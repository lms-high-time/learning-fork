import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readRuPo } from './helpers/po'

// learning-services#340: the course page and the lesson say what document
// they build, and a student goes straight to its block.

// frappe-ui's Button with a `route` is a router link, else a button.
vi.mock('frappe-ui', () => ({
	Button: {
		props: ['label', 'route'],
		template:
			'<a v-if="route" :data-to="JSON.stringify(route)">{{ label }}</a><button v-else>{{ label }}</button>',
	},
}))

import LessonBlocks from '@/components/Documents/LessonBlocks.vue'
import CourseDocumentCard from '@/components/CourseDocumentCard.vue'

const __ = (message: string) => {
	if (!/{\d+}/.test(message)) return message
	return {
		format: (...args: unknown[]) =>
			message.replace(/{(\d+)}/g, (m, n) =>
				args[Number(n)] === undefined ? m : String(args[Number(n)])
			),
	}
}

const RouterLink = {
	props: ['to'],
	template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
}
const global = {
	mocks: { __ },
	stubs: { 'router-link': RouterLink },
}

beforeEach(() => {
	vi.stubGlobal('__', __)
})

const blocks = [
	{
		artifact: 'risk_register',
		key: 'assessment',
		title: 'Оценка',
		filled: true,
	},
	{
		artifact: 'risk_register',
		key: 'probability_scale',
		title: 'Шкала вероятности',
		filled: false,
	},
]

describe('LessonBlocks', () => {
	it('links a student to each block, marking the done ones', () => {
		const wrapper = mount(LessonBlocks, {
			props: { blocks, courseName: 'c1', linked: true },
			global,
		})
		const link = wrapper.get('[data-testid="lesson-block-assessment"]')
		expect(JSON.parse(link.attributes('data-to')!)).toEqual({
			name: 'Document',
			params: {
				courseName: 'c1',
				artifact: 'risk_register',
				view: 'assessment',
			},
		})
		expect(link.find('.lucide-circle-check').exists()).toBe(true)
		expect(
			wrapper
				.get('[data-testid="lesson-block-probability_scale"]')
				.find('.lucide-circle-check')
				.exists()
		).toBe(false)
	})

	it('names the blocks to a visitor without links', () => {
		const wrapper = mount(LessonBlocks, {
			props: {
				blocks: blocks.map(({ filled, ...b }) => b),
				courseName: 'c1',
				linked: false,
			},
			global,
		})
		expect(wrapper.find('a').exists()).toBe(false)
		expect(wrapper.text()).toContain('Оценка')
		expect(wrapper.text()).toContain('Into the document:')
	})

	// learning-services#515: what a block is for reaches a screen reader in
	// the line, and every reader on the lesson page.
	it('says what each block is for', () => {
		const described = [
			{ ...blocks[0], description: 'Оценка каждого события' },
			blocks[1],
		]
		const inline = mount(LessonBlocks, {
			props: { blocks: described, courseName: 'c1', linked: true },
			global,
		})
		const link = inline.get('[data-testid="lesson-block-assessment"]')
		expect(link.attributes('title')).toBe('Оценка каждого события')
		expect(link.get('.sr-only').text()).toBe('— Оценка каждого события')

		const page = mount(LessonBlocks, {
			props: {
				blocks: described,
				courseName: 'c1',
				linked: true,
				detailed: true,
			},
			global,
		})
		expect(page.findAll('li')).toHaveLength(2)
		expect(
			page
				.findAll('[data-testid="lesson-block-description"]')
				.map((p) => p.text())
		).toEqual(['Оценка каждого события'])
		expect(page.find('.sr-only').exists()).toBe(false)
	})
})

describe('CourseDocumentCard', () => {
	it('promises the document to a visitor', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{ artifact: 'risk_register', title: 'Реестр рисков проекта' },
				],
				courseName: 'c1',
				enrolled: false,
			},
			global,
		})
		// A section of the overview's main column now (learning-services#854).
		expect(wrapper.get('h2').text()).toBe('What you will get')
		expect(wrapper.find('a').exists()).toBe(false)
	})

	const states = (wrapper: ReturnType<typeof mount>) =>
		wrapper
			.findAll('[data-testid="progress"] > span')
			.map((s) => s.attributes('data-state'))

	// Design §8: the count and the bar of the document's head.
	it('shows a student how far the document is and opens it', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'risk_register',
						title: 'Реестр рисков проекта',
						blocks_total: 5,
						blocks_filled: 2,
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 2 of 5 sections'
		)
		// No sections from the server: the done ones first.
		expect(states(wrapper)).toEqual(['done', 'done', 'empty', 'empty', 'empty'])
		expect(wrapper.text()).not.toMatch(/\d+%|Filled/)
		// One control: the button is the link.
		const open = wrapper.get('a')
		expect(open.text()).toBe('Open the document')
		expect(wrapper.find('button').exists()).toBe(false)
		expect(JSON.parse(open.attributes('data-to')!)).toEqual({
			name: 'Document',
			params: { courseName: 'c1', artifact: 'risk_register' },
		})
	})

	it('draws the segments in the order of the sections it was sent', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'agreements_log',
						title: 'Журнал',
						blocks_total: 3,
						blocks_filled: 1,
						blocks: [
							{ key: 'a', title: 'Договорённости', filled: false },
							{ key: 'b', title: 'Области решений', filled: true },
							{ key: 'c', title: 'Как мы решаем', filled: false },
						],
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 1 of 3 sections'
		)
		expect(states(wrapper)).toEqual(['empty', 'done', 'empty'])
		expect(
			wrapper
				.findAll('[data-testid="progress"] > span')
				.map((s) => s.attributes('title'))
		).toEqual(['Договорённости', 'Области решений', 'Как мы решаем'])
	})

	// The server's states (learning-services#953): drafts as in the head.
	it('draws the drafts the server names', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'agreements_log',
						title: 'Журнал',
						blocks_total: 3,
						blocks_filled: 1,
						blocks: [
							{
								key: 'a',
								title: 'Договорённости',
								filled: true,
								state: 'done',
							},
							{ key: 'b', title: 'Области', filled: false, state: 'draft' },
							{
								key: 'c',
								title: 'Как мы решаем',
								filled: false,
								state: 'empty',
							},
						],
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 1 of 3 sections, 1 in draft'
		)
		expect(states(wrapper)).toEqual(['done', 'draft', 'empty'])
	})

	it('says how many answers the agent added, where the server says', () => {
		const card = (extra: Record<string, unknown>) =>
			mount(CourseDocumentCard, {
				props: {
					documents: [
						{
							artifact: 'a',
							title: 'Журнал',
							blocks_total: 3,
							blocks_filled: 1,
							...extra,
						},
					],
					courseName: 'c1',
					enrolled: true,
				},
				global,
			})
		expect(
			card({ new_since_visit: 2 })
				.get('[data-testid="course-document-news"]')
				.text()
		).toBe('The agent added 2 answers')
		for (const none of [{}, { new_since_visit: 0 }])
			expect(
				card(none).find('[data-testid="course-document-news"]').exists()
			).toBe(false)
	})

	it('shows a visitor no count', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'risk_register',
						title: 'Реестр рисков проекта',
						blocks_total: 5,
					},
				],
				courseName: 'c1',
				enrolled: false,
			},
			global,
		})
		expect(wrapper.find('[data-testid="progress-text"]').exists()).toBe(false)
	})

	describe('on a Russian page', () => {
		const catalogue = Object.fromEntries(readRuPo())
		const english = globalThis.__
		beforeEach(() => {
			document.documentElement.lang = 'ru'
			vi.stubGlobal('translatedMessages', catalogue)
			vi.stubGlobal('__', (message: string) =>
				__(catalogue[message] || message)
			)
		})
		afterEach(() => {
			document.documentElement.lang = ''
			vi.stubGlobal('translatedMessages', undefined)
			vi.stubGlobal('__', english)
		})

		it('says «Готово … разделов» and «Открыть документ»', () => {
			const card = (filled: number, total: number) =>
				mount(CourseDocumentCard, {
					props: {
						documents: [
							{
								artifact: 'a',
								title: 'Журнал',
								blocks_total: total,
								blocks_filled: filled,
							},
						],
						courseName: 'c1',
						enrolled: true,
					},
					global: { ...global, mocks: { __: globalThis.__ } },
				})
			const wrapper = card(4, 6)
			expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
				'Готово 4 из 6 разделов'
			)
			expect(wrapper.get('a').text()).toBe('Открыть документ')
			expect(card(1, 1).get('[data-testid="progress-text"]').text()).toBe(
				'Готово 1 из 1 раздела'
			)
			expect(card(1, 21).get('[data-testid="progress-text"]').text()).toBe(
				'Готово 1 из 21 раздела'
			)
		})
	})

	// What will be in the document (learning-services#856).
	const sections = (filled?: boolean[]) =>
		['Договорённости', 'Области решений', 'Как мы решаем'].map(
			(title, index) => ({
				key: `k${index}`,
				title,
				...(filled ? { filled: filled[index] } : {}),
			})
		)

	it('lists the sections to a visitor, without marks', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{ artifact: 'agreements_log', title: 'Журнал', blocks: sections() },
				],
				courseName: 'c1',
				enrolled: false,
			},
			global,
		})
		const list = wrapper.get('[data-testid="course-document-sections"]')
		expect(list.findAll('li').map((li) => li.text())).toEqual([
			'Договорённости',
			'Области решений',
			'Как мы решаем',
		])
		expect(list.find('[data-filled]').exists()).toBe(false)
		expect(list.find('.sr-only').exists()).toBe(false)
		// A visitor has no document of their own to open yet.
		expect(wrapper.find('a').exists()).toBe(false)
		const caption = list.get(`#${list.get('ul').attributes('aria-labelledby')}`)
		expect(caption.text()).toBe('Document sections')
	})

	it('marks the filled sections for a student', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'agreements_log',
						title: 'Журнал',
						blocks_total: 3,
						blocks_filled: 1,
						blocks: sections([true, false, false]),
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		const items = wrapper.findAll('[data-testid="course-document-sections"] li')
		expect(items.map((li) => li.attributes('data-filled'))).toEqual([
			'true',
			'false',
			'false',
		])
		expect(items[0].get('.sr-only').text()).toContain('section filled')
		expect(items[1].get('.sr-only').text()).toContain('not filled yet')
		// The way into the document stays, under its sections.
		expect(wrapper.find('a').exists()).toBe(true)
	})

	// learning-services#953: the list shows the states the bar above draws,
	// a draft not as «not filled yet».
	it('marks each section by the state the bar draws it with', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'agreements_log',
						title: 'Журнал',
						blocks_total: 3,
						blocks_filled: 1,
						blocks: [
							{
								key: 'a',
								title: 'Договорённости',
								filled: true,
								state: 'done',
							},
							{ key: 'b', title: 'Области', filled: false, state: 'draft' },
							{
								key: 'c',
								title: 'Как мы решаем',
								filled: false,
								state: 'empty',
							},
						],
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		const items = wrapper.findAll('[data-testid="course-document-sections"] li')
		expect(items.map((li) => li.attributes('data-state'))).toEqual(
			states(wrapper)
		)
		expect(items.map((li) => li.attributes('data-state'))).toEqual([
			'done',
			'draft',
			'empty',
		])
		expect(items.map((li) => li.get('.sr-only').text())).toEqual([
			'— section filled',
			'— draft',
			'— not filled yet',
		])
		// Each by a mark of its own: the draft's is the bar's colour.
		expect(items[0].find('.lucide-circle-check').exists()).toBe(true)
		expect(items[1].find('.lucide-circle, .lucide-circle-check').exists()).toBe(
			false
		)
		expect(items[1].find('.bg-surface-amber-5').exists()).toBe(true)
		expect(
			wrapper.find('[data-testid="progress"] > [data-state="draft"]').classes()
		).toContain('bg-surface-amber-5')
		expect(items[2].find('.lucide-circle').exists()).toBe(true)
	})

	it('reads a state it does not know by the fill', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{
						artifact: 'agreements_log',
						title: 'Журнал',
						blocks: [
							{ key: 'a', title: 'Договорённости', filled: true, state: '?' },
							{ key: 'b', title: 'Области', filled: false },
						],
					},
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		const items = wrapper.findAll('[data-testid="course-document-sections"] li')
		expect(items.map((li) => li.attributes('data-state'))).toEqual([
			'done',
			'empty',
		])
	})

	// The page may count the viewer enrolled before the server does: no
	// «not filled yet» it never said.
	it('marks nothing for a student when the server sends no fill', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [
					{ artifact: 'agreements_log', title: 'Журнал', blocks: sections() },
				],
				courseName: 'c1',
				enrolled: true,
			},
			global,
		})
		const list = wrapper.get('[data-testid="course-document-sections"]')
		expect(list.findAll('li')).toHaveLength(3)
		expect(list.find('[data-filled]').exists()).toBe(false)
		expect(list.find('.sr-only').exists()).toBe(false)
	})

	it('keeps the card as it was when the server sends no sections', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: {
				documents: [{ artifact: 'agreements_log', title: 'Журнал' }],
				courseName: 'c1',
				enrolled: false,
			},
			global,
		})
		expect(
			wrapper.find('[data-testid="course-document-sections"]').exists()
		).toBe(false)
	})

	it('draws nothing for a course without a document', () => {
		const wrapper = mount(CourseDocumentCard, {
			props: { documents: [], courseName: 'c1', enrolled: true },
			global,
		})
		expect(wrapper.find('[data-testid="course-documents"]').exists()).toBe(
			false
		)
	})
})
