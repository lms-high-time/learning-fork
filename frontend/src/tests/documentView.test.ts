import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DocBlock, ManyBlock, OneBlock } from '@/utils/documentTable'
import {
	documentGaps,
	gapCount,
	gapText,
	missingOf,
	nextEmptySection,
	recordsOf,
	sectionState,
	shortLabel,
} from '@/utils/documentView'

// Modelled on the handoffs course: a «many» of handoffs, one of whose columns
// is required only once a failure was seen, and a «one» agreement.
const handoffs = (items: ManyBlock['items']): ManyBlock => ({
	key: 'handoffs',
	title: 'Передачи и сбои',
	lesson: 'L3',
	rows: 'many',
	columns: [
		{ key: 'handoff_step', title: 'Передача: кто кому и что', required: true },
		{ key: 'handoff_seen', title: 'Что видели: признак сбоя', required: false },
		{
			key: 'handoff_failure_kind',
			title: 'Вид сбоя',
			required: { if_column: 'handoff_seen' },
		},
		{ key: 'handoff_fix', title: 'Мера: что меняем', required: true },
		{ key: 'handoff_owner', title: 'Кто отвечает за меру', required: true },
		{ key: 'handoff_check', title: 'Как проверим', required: true },
	],
	items,
})

const agreement = (values: OneBlock['values'], filled = false): OneBlock => ({
	key: 'deal',
	title: 'Договорённость',
	lesson: 'L4',
	rows: 'one',
	columns: [
		{ key: 'deal_owner', title: 'Кто отвечает', required: true },
		{ key: 'deal_with', title: 'С кем договорились', required: true },
		{ key: 'deal_when', title: 'Когда сверяемся', required: false },
	],
	values,
	filled,
})

const doneHandoff = {
	id: 'h2',
	handoff_step: 'Счёт бухгалтерии',
	handoff_fix: 'Шаблон письма',
	handoff_owner: 'Ольга',
	handoff_check: 'Сверка в пятницу',
}

// Seen a failure, named nothing else: the failure kind becomes required too.
const brokenHandoff = {
	id: 'h1',
	handoff_step: 'Замеры менеджеру',
	handoff_seen: 'Менеджер ждал два дня',
}

const section = (key: string, written: boolean): OneBlock => ({
	key,
	title: key,
	lesson: null,
	rows: 'one',
	columns: [{ key: 'text', title: 'Текст', required: true }],
	values: written ? { text: 'есть' } : {},
})

describe('short labels', () => {
	it('takes the part before the colon', () => {
		expect(
			shortLabel({
				key: 'fire',
				title: 'Что случилось: срыв, когда и чем обернулся',
				required: true,
			})
		).toBe('Что случилось')
	})

	it('keeps a title without a colon whole', () => {
		expect(
			shortLabel({ key: 'deal_owner', title: 'Кто отвечает', required: true })
		).toBe('Кто отвечает')
	})

	it('prefers the course’s own short label', () => {
		expect(
			shortLabel({
				key: 'x',
				title: 'Мера: устная…',
				required: true,
				short: 'Мера',
			})
		).toBe('Мера')
	})

	it('falls back to the whole title when nothing precedes the colon', () => {
		expect(shortLabel({ key: 'x', title: ': странно', required: true })).toBe(
			': странно'
		)
	})
})

describe('what is missing', () => {
	it('counts a conditional column only once its condition is filled', () => {
		const block = handoffs([])
		const keys = (values: Record<string, string>) =>
			missingOf(block, { id: 'h', values }).map((c) => c.key)

		expect(keys({ handoff_step: 'Замеры менеджеру' })).toEqual([
			'handoff_fix',
			'handoff_owner',
			'handoff_check',
		])
		expect(
			keys({ handoff_step: 'Замеры менеджеру', handoff_seen: 'Ждал два дня' })
		).toEqual([
			'handoff_failure_kind',
			'handoff_fix',
			'handoff_owner',
			'handoff_check',
		])
	})

	it('misses nothing in a row added and left blank, as the server', () => {
		// The page adds a blank row and fills it cell by cell; the server counts
		// neither its gaps nor its filling until something is written.
		const block = handoffs([])
		expect(missingOf(block, { id: 'h3', values: { id: 'h3' } })).toEqual([])
		expect(
			missingOf(block, { id: 'h3', values: { id: 'h3', handoff_step: ' ' } })
		).toEqual([])
		expect(gapCount([handoffs([doneHandoff, { id: 'h3' }])])).toBe(0)
	})

	it('still misses the required fields of an empty «one» section', () => {
		expect(missingOf(agreement({}), { id: 'one', values: {} })).toHaveLength(2)
	})

	it('treats a «one» section as one record', () => {
		const values = { deal_owner: 'Марина' }
		expect(recordsOf(agreement(values))).toEqual([{ id: 'one', values }])
	})

	it('treats each row of a «many» section as a record', () => {
		expect(
			recordsOf(handoffs([brokenHandoff, doneHandoff])).map((r) => r.id)
		).toEqual(['h1', 'h2'])
	})

	it('reads a «one» section the server sent without values as empty', () => {
		const block = { ...agreement({}), values: undefined } as unknown as DocBlock
		expect(recordsOf(block)).toEqual([{ id: 'one', values: {} }])
	})
})

describe('section state', () => {
	it('is done when the server says filled', () => {
		// The server's word stands even where the client would count a gap.
		expect(sectionState(agreement({}, true))).toBe('done')
	})

	it('is a draft when something is written and something required is not', () => {
		expect(sectionState(agreement({ deal_when: 'По пятницам' }))).toBe('draft')
		expect(sectionState(handoffs([brokenHandoff]))).toBe('draft')
	})

	it('is empty when nothing is written', () => {
		expect(sectionState(agreement({}))).toBe('empty')
		expect(sectionState(agreement({ deal_owner: '  ' }))).toBe('empty')
		expect(sectionState(handoffs([]))).toBe('empty')
		// An added row with nothing in it is not writing yet.
		expect(sectionState(handoffs([{ id: 'h3' }]))).toBe('empty')
	})
})

describe('gaps', () => {
	const blocks = (): DocBlock[] => [
		handoffs([brokenHandoff, doneHandoff]),
		agreement({ deal_when: 'По пятницам' }),
	]

	it('lists each record with an empty required answer', () => {
		const gaps = documentGaps(blocks())
		expect(
			gaps.map((g) => ({
				block: g.block,
				section: g.section,
				record: g.record,
				title: g.title,
				many: g.many,
				missing: g.missing.map((c) => c.key),
			}))
		).toEqual([
			{
				block: 'handoffs',
				section: 'Передачи и сбои',
				record: 'h1',
				title: 'Замеры менеджеру',
				many: true,
				missing: [
					'handoff_failure_kind',
					'handoff_fix',
					'handoff_owner',
					'handoff_check',
				],
			},
			{
				block: 'deal',
				section: 'Договорённость',
				record: 'one',
				title: 'Договорённость',
				many: false,
				missing: ['deal_owner', 'deal_with'],
			},
		])
	})

	it('names a row with nothing in its first column as untitled', () => {
		const [gap] = documentGaps([
			handoffs([{ id: 'h4', handoff_fix: 'Чек-лист' }]),
		])
		expect(gap.title).toBe('Untitled')
	})

	it('counts all empty required answers for the switch', () => {
		expect(gapCount(blocks())).toBe(6)
		expect(gapCount([handoffs([doneHandoff])])).toBe(0)
	})

	it('finds the next empty section after the last written one', () => {
		const keys = (written: boolean[]) =>
			nextEmptySection(written.map((w, i) => section(`s${i + 1}`, w)))

		expect(keys([true, false, false])).toBe('s2')
		expect(keys([false, true, false])).toBe('s3')
		expect(keys([false, false, false])).toBe('s1')
		// Nothing empty after the last written one: the skipped one is next.
		expect(keys([false, true, true])).toBe('s1')
		expect(keys([true, true])).toBeNull()
		expect(nextEmptySection([])).toBeNull()
	})

	it('counts a draft as written when looking for the next empty one', () => {
		expect(
			nextEmptySection([
				agreement({ deal_when: 'По пятницам' }),
				section('s2', false),
			])
		).toBe('s2')
	})
})

// The panel's lines as a Russian page shows them, read through ru.po itself:
// the word forms and quotes are the catalogue's, not this file's.
describe('gap text on a Russian page', () => {
	const po = readFileSync(resolve(process.cwd(), '../lms/locale/ru.po'), 'utf8')
	const catalogue: Record<string, string> = {}
	for (const m of po.matchAll(
		/^msgid "((?:[^"\\]|\\.)*)"\nmsgstr "((?:[^"\\]|\\.)*)"/gm
	))
		catalogue[JSON.parse(`"${m[1]}"`)] = JSON.parse(`"${m[2]}"`)

	const english = globalThis.__
	beforeEach(() => {
		document.documentElement.lang = 'ru'
		vi.stubGlobal('translatedMessages', catalogue)
		vi.stubGlobal('__', (message: string) => {
			const text = catalogue[message] || message
			return Object.assign(new String(text), {
				format: (...args: unknown[]) =>
					text.replace(/{(\d+)}/g, (_, i) => String(args[Number(i)])),
			})
		})
	})
	afterEach(() => {
		document.documentElement.lang = ''
		vi.stubGlobal('translatedMessages', undefined)
		vi.stubGlobal('__', english)
	})

	const lines = (blocks: DocBlock[]) =>
		documentGaps(blocks).map((g) => String(gapText(g)))

	it('names up to two empty answers', () => {
		expect(lines([agreement({ deal_when: 'По пятницам' })])).toEqual([
			'Договорённость — «Кто отвечает» и «С кем договорились»',
		])
		expect(lines([agreement({ deal_with: 'Склад' })])).toEqual([
			'Договорённость — «Кто отвечает»',
		])
	})

	it('names them by their short labels', () => {
		const [line] = lines([
			handoffs([{ ...doneHandoff, handoff_fix: '', handoff_owner: '' }]),
		])
		expect(line).toBe(
			'Передачи и сбои → Счёт бухгалтерии — «Мера» и «Кто отвечает за меру»'
		)
	})

	it('counts the rest instead of naming them', () => {
		expect(lines([handoffs([brokenHandoff])])).toEqual([
			'Передачи и сбои → Замеры менеджеру — без ответа 4 вопроса',
		])
		expect(lines([handoffs([{ id: 'h5', handoff_seen: 'Сбой' }])])).toEqual([
			'Передачи и сбои → Без названия — без ответа 5 вопросов',
		])
	})
})
