import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { readRuPo } from './helpers/po'

// learning-services#462: «Мои документы» as a list — each document says why
// it is there, how full it is and when it last changed.

const progress: {
	data: unknown
	error: unknown
	loading: boolean
	reload: ReturnType<typeof vi.fn>
} = {
	data: null,
	error: null,
	loading: false,
	reload: vi.fn().mockResolvedValue(undefined),
}
const query: Record<string, string> = {}

vi.mock('frappe-ui', () => ({
	Button: {
		props: ['label', 'variant'],
		emits: ['click'],
		template:
			'<button type="button" @click="$emit(\'click\')">{{ label }}</button>',
	},
	LoadingIndicator: { template: '<span data-testid="loading" />' },
	createResource: () => progress,
	usePageMeta: () => {},
}))
vi.mock('vue-router', () => ({ useRoute: () => ({ query }) }))
vi.mock('@/stores/session', () => ({
	sessionStore: () => ({ isLoggedIn: true }),
}))
vi.mock('@/stores/space', () => ({
	useSpace: () => ({ load: vi.fn(), isOrganization: false }),
}))

import { byRecent, changedAt, type CourseDocuments } from '@/utils/documentList'
import {
	countsProgress,
	sectionsProgress,
	summaryProgress,
} from '@/utils/documentView'
import DocumentRow from '@/components/Documents/DocumentRow.vue'
import Documents from '@/pages/Documents/Documents.vue'

const __ = (message: string) => {
	const format = (...args: unknown[]) =>
		message.replace(/{(\d+)}/g, (m, n) =>
			args[Number(n)] === undefined ? m : String(args[Number(n)])
		)
	return Object.assign(new String(message), { format })
}
;(globalThis as unknown as { __: typeof __ }).__ = __
const global = {
	mocks: { __ },
	stubs: {
		PageHeader: true,
		RouterLink: {
			props: ['to'],
			template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
		},
	},
}

const doc = (
	artifact: string,
	filled: number,
	total: number,
	extra: Record<string, unknown> = {}
) => ({
	artifact,
	title: artifact,
	blocks_filled: filled,
	blocks_total: total,
	...extra,
})

describe('helpers', () => {
	// Design §8: the list says how far a document is in the head's words, a
	// segment a section; the server sends counts, so the done ones go first.
	it('counts the done sections, a segment a section', () => {
		const states = (done: number, total: number) =>
			countsProgress(done, total).segments.map((s) => s.state)
		expect(countsProgress(2, 4)).toMatchObject({ done: 2, total: 4 })
		expect(states(2, 4)).toEqual(['done', 'done', 'empty', 'empty'])
		expect(states(0, 3)).toEqual(['empty', 'empty', 'empty'])
		expect(states(3, 3)).toEqual(['done', 'done', 'done'])
		// A schema without sections has nothing done and nothing to draw.
		expect(countsProgress(0, 0)).toEqual({ done: 0, total: 0, segments: [] })
		// A count past the total doesn't overflow the bar.
		expect(countsProgress(5, 3)).toMatchObject({ done: 3, total: 3 })
		expect(countsProgress(-1, 2).done).toBe(0)
	})

	it('takes the sections in order, by their state or by `filled`', () => {
		expect(
			sectionsProgress([
				{ key: 'a', title: 'Цель', state: 'done' },
				{ key: 'b', title: 'Спонсор', state: 'draft' },
				{ key: 'c', title: 'Итог', state: 'empty' },
			])
		).toEqual({
			done: 1,
			total: 3,
			segments: [
				{ key: 'a', title: 'Цель', state: 'done' },
				{ key: 'b', title: 'Спонсор', state: 'draft' },
				{ key: 'c', title: 'Итог', state: 'empty' },
			],
		})
		// An older server: `filled` only, so not done reads as not started.
		expect(
			sectionsProgress([
				{ key: 'a', title: 'Цель', filled: true },
				{ key: 'b', title: 'Спонсор', filled: false },
			]).segments.map((s) => s.state)
		).toEqual(['done', 'empty'])
	})

	it('falls back to the counts when the sections do not say', () => {
		const counts = { blocks_filled: 1, blocks_total: 3 }
		expect(summaryProgress(counts).segments.map((s) => s.state)).toEqual([
			'done',
			'empty',
			'empty',
		])
		expect(summaryProgress({ ...counts, blocks: [] }).total).toBe(3)
		// A section with neither state nor `filled`: the counts, not a guess.
		expect(
			summaryProgress({
				...counts,
				blocks: [
					{ key: 'a', title: 'A', state: 'done' },
					{ key: 'b', title: 'B' },
				],
			}).total
		).toBe(3)
		expect(
			summaryProgress({
				...counts,
				blocks: [
					{ key: 'a', title: 'A', state: 'draft' },
					{ key: 'b', title: 'B', state: 'done' },
				],
			}).segments.map((s) => s.state)
		).toEqual(['draft', 'done'])
	})

	it('says when a document changed: the time today, the day this year', () => {
		const now = new Date(2026, 9, 1, 18, 0)
		expect(changedAt(null, now, 'ru')).toBeNull()
		expect(changedAt('2026-10-01T14:32:00', now, 'ru')?.short).toBe('14:32')
		expect(changedAt('2026-09-28T22:14:42.064609', now, 'ru')?.short).toBe(
			'28 сент.'
		)
		expect(changedAt('2025-12-30T10:00:00', now, 'ru')?.short).toBe(
			'30.12.2025'
		)
		expect(changedAt('2026-09-28T22:14:42', now, 'ru')?.full).toBe(
			'Changed 28 сентября 2026, 22:14'
		)
	})

	// learning-services#765: the page's language, not Russian for everyone.
	it('writes the dates in the language of the page', () => {
		const now = new Date(2026, 9, 1, 18, 0)
		expect(changedAt('2026-09-28T22:14:42', now, 'en')).toEqual({
			short: 'Sep 28',
			full: 'Changed September 28, 2026, 10:14 PM',
		})
		expect(changedAt('2025-12-30T10:00:00', now, 'en')?.short).toBe(
			'12/30/2025'
		)
		// The short time style: no leading zero in English, as Russian writes it.
		expect(changedAt('2026-10-01T09:05:00', now, 'en')?.short).toBe('9:05 AM')
		expect(changedAt('2026-10-01T09:05:00', now, 'ru')?.short).toBe('09:05')
		// Only the Russian «г.» is cut: the 日 of a Japanese date is the day's.
		expect(changedAt('2026-09-28T22:14:42', now, 'ja')?.full).toBe(
			'Changed 2026年9月28日, 22:14'
		)
		document.documentElement.lang = 'en'
		try {
			expect(changedAt('2026-09-28T22:14:42', now)?.short).toBe('Sep 28')
			document.documentElement.lang = 'ru'
			expect(changedAt('2026-09-28T22:14:42', now)?.short).toBe('28 сент.')
		} finally {
			document.documentElement.lang = ''
		}
	})

	it('puts the most recently written courses first', () => {
		const course = (id: string, ...modified: (string | null)[]) => ({
			id,
			title: id,
			documents: modified.map((m, i) =>
				doc(`${id}${i}`, 0, 1, { modified: m })
			),
		})
		const order = byRecent([
			course('untouched', null),
			course('older', '2026-09-20T10:00:00'),
			course('quiet', null),
			course('newer', null, '2026-09-28T22:14:42'),
		] as CourseDocuments[]).map((c) => c.id)
		expect(order).toEqual(['newer', 'older', 'untouched', 'quiet'])
	})
})

describe('DocumentRow', () => {
	const row = (d: ReturnType<typeof doc>) =>
		mount(DocumentRow, { props: { course: 'c1', doc: d }, global })
	const states = (wrapper: ReturnType<typeof row>) =>
		wrapper
			.findAll('[data-testid="progress"] > span')
			.map((s) => s.attributes('data-state'))
	const byId = (wrapper: ReturnType<typeof row>, ids: string) =>
		ids
			.split(' ')
			.map((id) => wrapper.get(`[id="${id}"]`).text())
			.join(' ')

	it('shows the purpose, the count with its segments and when it changed', () => {
		const wrapper = row(
			doc('risk_register', 4, 6, {
				purpose: 'Риски проекта — чтобы замечать угрозы заранее.',
				modified: '2026-09-28T22:14:42',
			})
		)
		expect(wrapper.get('[data-testid="document-purpose"]').text()).toBe(
			'Риски проекта — чтобы замечать угрозы заранее.'
		)
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 4 of 6 sections'
		)
		expect(states(wrapper)).toEqual([
			'done',
			'done',
			'done',
			'done',
			'empty',
			'empty',
		])
		const changed = wrapper.get('[data-testid="document-changed"]')
		expect(changed.text()).toMatch(/Changed .*28.*2026/)
		// The whole row opens the document.
		expect(JSON.parse(wrapper.get('a').attributes('data-to') ?? '')).toEqual({
			name: 'Document',
			params: { courseName: 'c1', artifact: 'risk_register' },
		})
	})

	// Design §7.1: the ring read «0%» on a document with text in every
	// section. The row says what the document's head says: none done, every
	// section a draft.
	it('shows the drafts of a document written in but not done', () => {
		const wrapper = row(
			doc('summary', 0, 3, {
				blocks: [
					{ key: 'a', title: 'Цель', state: 'draft' },
					{ key: 'b', title: 'Спонсор', state: 'draft' },
					{ key: 'c', title: 'Итог', state: 'draft' },
				],
			})
		)
		expect(wrapper.text()).not.toMatch(/\d+%/)
		expect(wrapper.find('svg').exists()).toBe(false)
		// The bar is hidden from a screen reader: the line says the drafts.
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 0 of 3 sections, 3 in draft'
		)
		expect(wrapper.get('[data-testid="progress-text"] .sr-only').text()).toBe(
			', 3 in draft'
		)
		expect(states(wrapper)).toEqual(['draft', 'draft', 'draft'])
		expect(
			wrapper
				.findAll('[data-testid="progress"] > span')
				.map((s) => s.attributes('title'))
		).toEqual(['Цель', 'Спонсор', 'Итог'])
	})

	it('draws from the counts for a server that sends no sections', () => {
		const wrapper = row(doc('summary', 0, 6))
		expect(wrapper.get('[data-testid="progress-text"]').text()).toBe(
			'Done 0 of 6 sections'
		)
		expect(states(wrapper)).toEqual(Array(6).fill('empty'))
		expect(row(doc('summary', 6, 6)).text()).not.toContain('100%')
	})

	// learning-services#953, design §8: what the agent wrote since the
	// student looked.
	it('says how many answers the agent added, only when it did', () => {
		const wrapper = row(
			doc('summary', 1, 3, {
				new_since_visit: 3,
				modified: '2026-09-28T22:14:42',
			})
		)
		const news = wrapper.get('[data-testid="document-news"]')
		expect(news.text()).toBe('The agent added 3 answers')
		expect(wrapper.get('a').attributes('aria-describedby')).toContain(
			news.attributes('id')
		)
		expect(row(doc('summary', 1, 3, { new_since_visit: 1 })).text()).toContain(
			'The agent added 1 answer'
		)
		for (const none of [0, undefined])
			expect(
				row(doc('summary', 1, 3, { new_since_visit: none }))
					.find('[data-testid="document-news"]')
					.exists()
			).toBe(false)
	})

	it('names the link by the title and the count, described by the rest', () => {
		const wrapper = row(
			doc('summary', 1, 3, {
				purpose: 'Зачем документ.',
				modified: '2026-09-28T22:14:42',
			})
		)
		const link = wrapper.get('a')
		expect(byId(wrapper, link.attributes('aria-labelledby')!)).toBe(
			'summary Done 1 of 3 sections'
		)
		expect(byId(wrapper, link.attributes('aria-describedby')!)).toMatch(
			/^Зачем документ\. Changed .*2026, /
		)
	})

	it('leaves out the purpose and the date it does not have', () => {
		const wrapper = row(doc('summary', 0, 6))
		expect(wrapper.find('[data-testid="document-purpose"]').exists()).toBe(
			false
		)
		expect(wrapper.find('[data-testid="document-changed"]').exists()).toBe(
			false
		)
		expect(wrapper.get('a').attributes('aria-describedby')).toBeUndefined()
	})

	// The page draws many rows in one app: each points to its own spans.
	it('keeps two rows apart in the names it points to', () => {
		const wrapper = mount(
			{
				components: { DocumentRow },
				props: ['a', 'b'],
				template:
					'<div><DocumentRow course="c1" :doc="a" /><DocumentRow course="c1" :doc="b" /></div>',
			},
			{ props: { a: doc('a', 0, 1), b: doc('b', 1, 1) }, global }
		)
		const names = wrapper
			.findAll('a')
			.map((link) => byId(wrapper, link.attributes('aria-labelledby')!))
		expect(names).toEqual(['a Done 0 of 1 section', 'b Done 1 of 1 section'])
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

		it('says the count with the noun that goes with the total', () => {
			const text = (done: number, total: number) =>
				row(doc('a', done, total)).get('[data-testid="progress-text"]').text()
			expect(text(3, 6)).toBe('Готово 3 из 6 разделов')
			expect(text(1, 1)).toBe('Готово 1 из 1 раздела')
			expect(text(2, 3)).toBe('Готово 2 из 3 разделов')
			expect(text(0, 21)).toBe('Готово 0 из 21 раздела')
		})

		it('says what the agent added with the noun that goes with it', () => {
			const news = (count: number) =>
				row(doc('a', 0, 1, { new_since_visit: count }))
					.get('[data-testid="document-news"]')
					.text()
			expect(news(1)).toBe('Агент дописал 1 ответ')
			expect(news(3)).toBe('Агент дописал 3 ответа')
			expect(news(5)).toBe('Агент дописал 5 ответов')
			expect(news(21)).toBe('Агент дописал 21 ответ')
		})
	})
})

describe('Documents page', () => {
	beforeEach(() => {
		progress.data = null
		progress.error = null
		progress.loading = false
		for (const key of Object.keys(query)) delete query[key]
	})
	const page = () => mount(Documents, { global })
	const answer = (courses: unknown[]) => ({ ok: true, data: { courses } })

	it('tells a failed load apart from having no documents', async () => {
		progress.data = { ok: false, error: { code: 'x', message: 'x' } }
		const wrapper = page()
		expect(wrapper.find('[data-testid="documents-error"]').exists()).toBe(true)
		expect(wrapper.find('[data-testid="documents-empty"]').exists()).toBe(false)
		await wrapper.get('button').trigger('click')
		expect(progress.reload).toHaveBeenCalled()
	})

	it('offers the courses when no course builds a document', () => {
		progress.data = answer([{ id: 'c1', title: 'Курс', documents: [] }])
		const wrapper = page()
		expect(wrapper.find('[data-testid="documents-empty"]').exists()).toBe(true)
		expect(wrapper.text()).toContain('To courses')
	})

	it('lists documents under their courses, the recently written first', () => {
		progress.data = answer([
			{ id: 'p3', title: 'P3.express', documents: [doc('summary', 0, 6)] },
			{
				id: 'risks',
				title: 'Риски',
				documents: [
					doc('risk_register', 11, 14, { modified: '2026-09-28T22:14:42' }),
				],
			},
		])
		const wrapper = page()
		expect(wrapper.findAll('h2').map((h) => h.text())).toEqual([
			'Риски',
			'P3.express',
		])
		expect(wrapper.find('[data-testid="document-summary"]').exists()).toBe(true)
		expect(wrapper.find('[data-testid="documents-filter"]').exists()).toBe(
			false
		)
	})

	it('names the course it is narrowed to and leads back to all', () => {
		query.course = 'risks'
		progress.data = answer([
			{ id: 'p3', title: 'P3.express', documents: [doc('summary', 0, 6)] },
			{ id: 'risks', title: 'Риски', documents: [doc('risk_register', 1, 14)] },
		])
		const wrapper = page()
		const filter = wrapper.get('[data-testid="documents-filter"]')
		expect(filter.text()).toContain('Course: Риски')
		expect(wrapper.findAll('h2').map((h) => h.text())).toEqual(['Риски'])
	})
})
