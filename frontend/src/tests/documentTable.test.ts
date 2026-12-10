import { describe, expect, it } from 'vitest'
import {
	isMissing,
	isRequired,
	isToClarify,
	titleColumn,
	type DocColumn,
	type ManyBlock,
	type OneBlock,
} from '@/utils/documentTable'

// learning-services#515: a document is the release's sections — rows for a
// `many` section, fields for a `one` — and every value is text.

const columns: DocColumn[] = [
	{ key: 'topic', title: 'Тема', required: true },
	{ key: 'driver', title: 'Драйвер', required: false },
	{ key: 'area', title: 'Область', required: { if_column: 'driver' } },
]

const agreements: ManyBlock = {
	key: 'agreements',
	title: 'Договорённости',
	description: 'Что сюда записывают',
	lesson: 'l1',
	rows: 'many',
	columns,
	items: [
		{ id: 'A1', topic: 'Ретро раз в две недели', driver: 'Сроки' },
		{ id: 'A2', topic: 'Созвоны по вторникам', area: 'уточнить у Анны' },
		{ id: 'A10', topic: 'Демо в пятницу' },
	],
	filled: false,
	empty_cells: [{ row: 'A1', column: 'area' }],
}

const howWeDecide: OneBlock = {
	key: 'how_we_decide',
	title: 'Как мы решаем',
	lesson: 'l2',
	rows: 'one',
	columns: [
		{ key: 'default_method', title: 'Способ', required: true },
		{ key: 'exception', title: 'Исключение', required: false },
		{
			key: 'who_decides',
			title: 'Кто решает',
			required: { if_column: 'exception' },
		},
	],
	values: { default_method: 'Согласие' },
	filled: true,
	empty_cells: [],
}

describe('columns and rows', () => {
	it('requires a cell always, or when its condition is filled', () => {
		const [topic, driver, area] = columns
		expect(isRequired(topic, {})).toBe(true)
		expect(isRequired(driver, { driver: 'x' })).toBe(false)
		expect(isRequired(area, {})).toBe(false)
		expect(isRequired(area, { driver: '  ' })).toBe(false)
		expect(isRequired(area, { driver: 'Сроки' })).toBe(true)
		expect(isMissing(area, agreements.items[0])).toBe(true)
		expect(isMissing(area, agreements.items[1])).toBe(false)
		expect(isMissing(topic, agreements.items[2])).toBe(false)
	})

	it('holds a field of a `one` section to the same rule', () => {
		const [, , who] = howWeDecide.columns
		expect(isMissing(who, howWeDecide.values)).toBe(false)
		expect(isMissing(who, { exception: 'Бюджет' })).toBe(true)
	})

	it('flags «уточнить у …» as filled but worth a look', () => {
		expect(isToClarify('уточнить у Анны')).toBe(true)
		expect(isToClarify('Уточнить')).toBe(true)
		expect(isToClarify('уточнитель')).toBe(false)
		expect(isToClarify(null)).toBe(false)
	})

	it('names a row by the first always-required column, whatever its key', () => {
		// No course's key is special (learning-services#360).
		expect(titleColumn(columns)?.key).toBe('topic')
		expect(titleColumn([columns[1], columns[2]])?.key).toBe('driver')
		expect(titleColumn([])).toBeUndefined()
	})
})
