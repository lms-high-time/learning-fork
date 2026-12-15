import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readRuPo } from './helpers/po'
import type {
	DocBlock,
	DocColumn,
	ManyBlock,
	OneBlock,
} from '@/utils/documentTable'
import { plural } from '@/utils/plural'
import {
	AGENT_NEWS,
	NEWS_MORE,
	chainSteps,
	documentGaps,
	documentProgress,
	doneText,
	gapCount,
	gapText,
	leadLines,
	type Gap,
	missingOf,
	nextEmptySection,
	pairedAnswers,
	questionGroups,
	RECORDS_FOUND,
	recordsOf,
	sectionState,
	SHORT_ANSWER,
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

	it('cuts at a colon only when a space follows it', () => {
		const label = (title: string) =>
			shortLabel({ key: 'x', title, required: true })
		expect(label('Созвон в 10:00: кто ведёт')).toBe('Созвон в 10:00')
		expect(label('Ссылка на https://example.com/brief')).toBe(
			'Ссылка на https://example.com/brief'
		)
		expect(label('Что случилось:')).toBe('Что случилось')
	})

	it('gives the full question to labels two questions of a section share', () => {
		const section: DocColumn[] = [
			{
				key: 'red',
				title: 'Красный: при каком числе действовать',
				required: true,
			},
			{
				key: 'red_do',
				title: 'Красный: кто получает и что делает',
				required: true,
			},
			{ key: 'who', title: 'Кто считает: имя', required: true },
		]
		expect(section.map((c) => shortLabel(c, section))).toEqual([
			'Красный: при каком числе действовать',
			'Красный: кто получает и что делает',
			'Кто считает',
		])
		// Without the section, each is cut on its own.
		expect(shortLabel(section[0])).toBe('Красный')
	})

	it('falls back to the whole title when nothing precedes the colon', () => {
		expect(shortLabel({ key: 'x', title: ': странно', required: true })).toBe(
			': странно'
		)
	})
})

describe('pairs of short answers in a card', () => {
	const long =
		'Менеджер пересылал заявку в чат производства, а технолог переспрашивал замеры'

	it('sets two short answers side by side', () => {
		expect(pairedAnswers(['Анна', '15 января'])).toEqual([true, true])
	})

	it('gives a long answer the card’s width, and its short neighbour too', () => {
		expect(pairedAnswers(['Анна', long, '15 января'])).toEqual([
			false,
			false,
			false,
		])
		expect(pairedAnswers([long, 'Анна', 'Склад'])).toEqual([false, true, true])
	})

	it('pairs from the start: the third of three short answers stands alone', () => {
		expect(pairedAnswers(['Анна', 'Склад', 'Цех'])).toEqual([true, true, false])
		expect(pairedAnswers(['a', 'b', 'c', 'd'])).toEqual([
			true,
			true,
			true,
			true,
		])
	})

	it('counts characters up to the limit, and a line break as long', () => {
		const limit = 'я'.repeat(SHORT_ANSWER)
		expect(pairedAnswers([limit, 'Анна'])).toEqual([true, true])
		expect(pairedAnswers([limit + 'я', 'Анна'])).toEqual([false, false])
		expect(pairedAnswers(['Анна\nСклад', 'Цех'])).toEqual([false, false])
		expect(pairedAnswers(['Анна\u2028Склад', 'Цех'])).toEqual([false, false])
		expect(pairedAnswers(['Анна\u2029Склад', 'Цех'])).toEqual([false, false])
		// Surrounding spaces and newlines are not the answer's.
		expect(pairedAnswers(['  Анна\n', 'Цех'])).toEqual([true, true])
	})

	it('pairs empty answers as short ones', () => {
		expect(pairedAnswers(['', ''])).toEqual([true, true])
	})

	it('leaves a single answer and none alone', () => {
		expect(pairedAnswers(['Анна'])).toEqual([false])
		expect(pairedAnswers([])).toEqual([])
	})
})

describe('question groups', () => {
	const column = (key: string, group?: string | null): DocColumn => ({
		key,
		title: key,
		required: false,
		...(group === undefined ? {} : { group }),
	})
	const runs = (columns: DocColumn[]) =>
		questionGroups(columns).map((run) => [
			run.group,
			run.columns.map((c) => c.key),
		])

	it('heads each run of neighbours that share a group', () => {
		expect(
			runs([
				column('a', 'Передача'),
				column('b', 'Передача'),
				column('c', 'Сбой'),
			])
		).toEqual([
			['Передача', ['a', 'b']],
			['Сбой', ['c']],
		])
	})

	it('keeps a group that comes back apart from its first run', () => {
		expect(
			runs([
				column('a', 'Передача'),
				column('b', 'Сбой'),
				column('c', 'Передача'),
			])
		).toEqual([
			['Передача', ['a']],
			['Сбой', ['b']],
			['Передача', ['c']],
		])
	})

	it('leaves the answers outside any group unheaded, in their place', () => {
		expect(
			runs([
				column('a'),
				column('b', 'Передача'),
				column('c', null),
				column('d', '  '),
				column('e', 'Сбой'),
			])
		).toEqual([
			[null, ['a']],
			['Передача', ['b']],
			[null, ['c', 'd']],
			['Сбой', ['e']],
		])
	})

	it('trims the group’s name, so a stray space starts no new run', () => {
		expect(
			runs([column('a', 'Сбой '), column('b', 'Сбой'), column('c', 'Мера')])
		).toEqual([
			['Сбой', ['a', 'b']],
			['Мера', ['c']],
		])
	})

	it('heads nothing with fewer than two groups', () => {
		expect(runs([column('a', 'Передача'), column('b', 'Передача')])).toEqual([
			[null, ['a', 'b']],
		])
		expect(
			runs([column('a', 'Передача'), column('b'), column('c', 'Передача')])
		).toEqual([[null, ['a', 'b', 'c']]])
		expect(runs([column('a'), column('b')])).toEqual([[null, ['a', 'b']]])
		expect(runs([])).toEqual([])
	})
})

describe('the chain of steps', () => {
	const chained = (
		items: ManyBlock['items'],
		chain: ManyBlock['chain'] = { who: 'handoff_owner' }
	): ManyBlock => ({ ...handoffs(items), chain })

	it('names each record by its role and title, in record order', () => {
		const block = chained([
			{ id: 'h1', handoff_step: 'Замеры менеджеру', handoff_owner: 'Замерщик' },
			{ id: 'h2', handoff_step: 'Счёт бухгалтерии', handoff_owner: ' Ольга ' },
		])
		expect(chainSteps(block)).toEqual([
			{ id: 'h1', number: 1, role: 'Замерщик', title: 'Замеры менеджеру' },
			{ id: 'h2', number: 2, role: 'Ольга', title: 'Счёт бухгалтерии' },
		])
	})

	it('leaves the role out when the record has none, or it is the title', () => {
		const block = chained(
			[
				{ id: 'h1', handoff_step: 'Замеры менеджеру' },
				{ id: 'h2', handoff_step: 'Счёт', handoff_owner: '   ' },
			],
			{ who: 'handoff_owner' }
		)
		expect(chainSteps(block).map((s) => s.role)).toEqual([null, null])
		const self = chained([{ id: 'h1', handoff_step: 'Замеры' }], {
			who: 'handoff_step',
		})
		expect(chainSteps(self)[0]).toMatchObject({ role: null, title: 'Замеры' })
	})

	it('is no chain without the course’s mark, or in a «one»', () => {
		expect(chainSteps(handoffs([doneHandoff]))).toEqual([])
		expect(chainSteps(chained([doneHandoff], null))).toEqual([])
		expect(chainSteps(agreement({}))).toEqual([])
	})
})

// learning-services#963. The sheet's rule (`_коротко_html`): a «one»'s field,
// a «many»'s column in its first record with anything written.
describe('«In short»', () => {
	const item = (section: string, column: string) => ({
		label: 'Что меняем',
		section,
		column,
	})
	const line = (item: { section: string; column: string }, block: DocBlock) =>
		leadLines({
			summary: [{ label: 'Что меняем', ...item }],
			blocks: [block],
		})[0]

	it('reads a «one»’s field, trimmed', () => {
		expect(
			line(item('deal', 'deal_owner'), agreement({ deal_owner: ' Ольга\n' }))
		).toEqual({
			label: 'Что меняем',
			value: 'Ольга',
			place: {
				block: 'deal',
				record: 'one',
				column: 'deal_owner',
				many: false,
				started: true,
				anchor: 'section-deal',
			},
		})
	})

	it('reads a «many»’s column in its first record not blank', () => {
		const found = line(
			item('handoffs', 'handoff_fix'),
			handoffs([{ id: 'h0', handoff_fix: '  ' }, doneHandoff, brokenHandoff])
		)
		expect(found.value).toBe('Шаблон письма')
		expect(found.place).toMatchObject({
			record: 'h2',
			many: true,
			started: true,
			anchor: 'record-handoffs-h2',
		})
	})

	it('is undecided when that record has no answer, whatever the next has', () => {
		const found = line(
			item('handoffs', 'handoff_fix'),
			handoffs([brokenHandoff, doneHandoff])
		)
		expect(found.value).toBe('')
		expect(found.place).toMatchObject({ record: 'h1', started: true })
	})

	it('leads to the section when nothing is written in it', () => {
		for (const block of [handoffs([]), handoffs([{ id: 'h0' }])])
			expect(line(item('handoffs', 'handoff_fix'), block)).toMatchObject({
				value: '',
				place: { started: false, anchor: 'section-handoffs' },
			})
		expect(line(item('deal', 'deal_owner'), agreement({}))).toMatchObject({
			value: '',
			place: { started: false, anchor: 'section-deal' },
		})
	})

	it('keeps an item the document has no place for, leading nowhere', () => {
		const block = agreement({ deal_owner: 'Ольга' })
		for (const gone of [item('gone', 'deal_owner'), item('deal', 'gone')])
			expect(line(gone, block)).toEqual({
				label: 'Что меняем',
				value: '',
				place: null,
			})
	})

	it('has no lines in a document whose course sets none', () => {
		expect(leadLines({ summary: null, blocks: [] })).toEqual([])
		expect(leadLines({ blocks: [] })).toEqual([])
		expect(leadLines(null)).toEqual([])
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
		expect(
			gapCount(documentGaps([handoffs([doneHandoff, { id: 'h3' }])]))
		).toBe(0)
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

	it('reads a «many» section the server sent without items as empty', () => {
		const block = { ...handoffs([]), items: undefined } as unknown as DocBlock
		expect(recordsOf(block)).toEqual([])
		expect(sectionState(block)).toBe('empty')
		expect(documentGaps([block])).toEqual([])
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
// The head's «Done 3 of 6 sections» and its segments; «My documents» and the
// course page's card say the same (design §8, documentList.test.ts).
describe('document progress', () => {
	it('counts the sections the server calls filled, a segment per section', () => {
		const progress = documentProgress([
			agreement({}, true),
			handoffs([brokenHandoff]),
			section('later', false),
		])
		expect(progress).toEqual({
			done: 1,
			total: 3,
			segments: [
				{ key: 'deal', title: 'Договорённость', state: 'done' },
				{ key: 'handoffs', title: 'Передачи и сбои', state: 'draft' },
				{ key: 'later', title: 'later', state: 'empty' },
			],
		})
	})

	it('has nothing done in a document with no sections', () => {
		expect(documentProgress([])).toEqual({ done: 0, total: 0, segments: [] })
	})

	it('says it on an English page with the noun after the total', () => {
		expect(doneText({ done: 1, total: 1, segments: [] })).toBe(
			'Done 1 of 1 section'
		)
		expect(doneText({ done: 2, total: 6, segments: [] })).toBe(
			'Done 2 of 6 sections'
		)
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
				...g,
				missing: g.missing.map((c) => c.key),
				columns: g.columns?.length,
			}))
		).toEqual([
			{
				blockKey: 'handoffs',
				sectionTitle: 'Передачи и сбои',
				recordId: 'h1',
				title: 'Замеры менеджеру',
				many: true,
				missing: [
					'handoff_failure_kind',
					'handoff_fix',
					'handoff_owner',
					'handoff_check',
				],
				columns: blocks()[0].columns.length,
			},
			{
				blockKey: 'deal',
				sectionTitle: 'Договорённость',
				recordId: 'one',
				title: 'Договорённость',
				many: false,
				missing: ['deal_owner', 'deal_with'],
				columns: blocks()[1].columns.length,
			},
		])
	})

	it('lists nothing for a fresh document', () => {
		// A section not started reads as «filled in lesson N», not as debts:
		// an empty «one» would otherwise list every required field.
		expect(documentGaps([handoffs([]), agreement({})])).toEqual([])
		expect(documentGaps([handoffs([{ id: 'h3' }]), agreement({})])).toEqual([])
	})

	it('lists a started «one» section by its empty required fields', () => {
		const [gap] = documentGaps([agreement({ deal_when: 'По пятницам' })])
		expect(gap.missing.map((c) => c.key)).toEqual(['deal_owner', 'deal_with'])
	})

	it('names a row with nothing in its title column as untitled', () => {
		const [gap] = documentGaps([
			handoffs([{ id: 'h4', handoff_fix: 'Чек-лист' }]),
		])
		expect(gap.title).toBe('Untitled')
	})

	it('names a row by its first always-required column, as the table does', () => {
		const block = handoffs([
			{ id: 'h6', handoff_seen: 'Ждал два дня', handoff_step: 'Замеры' },
		])
		// An optional first column does not name the row.
		block.columns = [
			block.columns[1],
			block.columns[0],
			...block.columns.slice(2),
		]
		expect(documentGaps([block])[0].title).toBe('Замеры')
	})

	it('counts all empty required answers for the switch', () => {
		expect(gapCount(documentGaps(blocks()))).toBe(6)
		expect(gapCount(documentGaps([handoffs([doneHandoff])]))).toBe(0)
		expect(gapCount([])).toBe(0)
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

	it('counts a done section as written when looking for the next empty one', () => {
		expect(
			nextEmptySection([
				section('s1', false),
				agreement({}, true),
				section('s3', false),
			])
		).toBe('s3')
		expect(nextEmptySection([section('s1', false), agreement({}, true)])).toBe(
			's1'
		)
	})

	it('counts a «many» holding only a blank row as empty', () => {
		expect(
			nextEmptySection([section('s1', true), handoffs([{ id: 'h3' }])])
		).toBe('handoffs')
	})
})

const lines = (blocks: DocBlock[]) => documentGaps(blocks).map(gapText)

const gap = (missing: Gap['missing']): Gap => ({
	blockKey: 'deal',
	sectionTitle: 'Договорённость',
	recordId: 'one',
	title: 'Договорённость',
	many: false,
	missing,
})

// setup.ts's `__`: the message itself, as on an English page.
describe('gap text on an English page', () => {
	it('names up to two empty answers and counts more', () => {
		expect(
			lines([
				agreement({ deal_when: 'По пятницам' }),
				handoffs([brokenHandoff]),
			])
		).toEqual([
			'Договорённость — “Кто отвечает” and “С кем договорились”',
			'Передачи и сбои → Замеры менеджеру — 4 unanswered questions',
		])
	})

	it('names the place alone when nothing is missing', () => {
		expect(gapText(gap([]))).toBe('Договорённость')
	})

	it('names in full the questions whose short labels the section shares', () => {
		const signals: OneBlock = {
			key: 'signals',
			title: 'Сигналы',
			lesson: null,
			rows: 'one',
			columns: [
				{ key: 'sign', title: 'Признак', required: true },
				{ key: 'red', title: 'Красный: при каком числе', required: true },
				{ key: 'red_do', title: 'Красный: кто что делает', required: true },
			],
			values: { sign: 'Заказы' },
		}
		expect(lines([signals])).toEqual([
			'Сигналы — “Красный: при каком числе” and “Красный: кто что делает”',
		])
	})
})

// The panel's lines as a Russian page shows them, read through ru.po itself:
// the word forms and quotes are the catalogue's, not this file's.
describe('gap text on a Russian page', () => {
	const catalogue = Object.fromEntries(readRuPo())
	const english = globalThis.__

	beforeEach(() => {
		document.documentElement.lang = 'ru'
		vi.stubGlobal('translatedMessages', catalogue)
		// As setup.ts's stub, translated: a string without placeholders, an
		// object with `format` with them.
		vi.stubGlobal('__', (message: string) => {
			const text = catalogue[message] || message
			if (!/{\d+}/.test(text)) return text
			return {
				format: (...args: unknown[]) =>
					text.replace(/{(\d+)}/g, (match, i) =>
						args[Number(i)] === undefined ? match : String(args[Number(i)])
					),
			}
		})
	})
	afterEach(() => {
		document.documentElement.lang = ''
		vi.stubGlobal('translatedMessages', undefined)
		vi.stubGlobal('__', english)
	})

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

	it('says what the agent added since the last visit', () => {
		expect(plural(1, AGENT_NEWS)).toBe(
			'С вашего прошлого визита агент дописал 1 ответ:'
		)
		expect(plural(4, AGENT_NEWS)).toBe(
			'С вашего прошлого визита агент дописал 4 ответа:'
		)
		expect(plural(11, AGENT_NEWS)).toBe(
			'С вашего прошлого визита агент дописал 11 ответов:'
		)
	})

	it('counts the records of the list left out', () => {
		expect(plural(1, NEWS_MORE)).toBe('Ещё 1 запись')
		expect(plural(4, NEWS_MORE)).toBe('Ещё 4 записи')
		expect(plural(11, NEWS_MORE)).toBe('Ещё 11 записей')
	})

	it('counts the records a search found', () => {
		expect(plural(1, RECORDS_FOUND)).toBe('Найдена 1 запись')
		expect(plural(2, RECORDS_FOUND)).toBe('Найдено 2 записи')
		expect(plural(5, RECORDS_FOUND)).toBe('Найдено 5 записей')
		expect(plural(21, RECORDS_FOUND)).toBe('Найдена 21 запись')
	})

	it('says how much is done with the noun after the total', () => {
		expect(doneText({ done: 3, total: 6, segments: [] })).toBe(
			'Готово 3 из 6 разделов'
		)
		expect(doneText({ done: 0, total: 21, segments: [] })).toBe(
			'Готово 0 из 21 раздела'
		)
		expect(doneText({ done: 1, total: 3, segments: [] })).toBe(
			'Готово 1 из 3 разделов'
		)
	})

	it('counts from exactly three', () => {
		expect(
			lines([handoffs([{ id: 'h7', handoff_step: 'Замеры менеджеру' }])])
		).toEqual(['Передачи и сбои → Замеры менеджеру — без ответа 3 вопроса'])
	})
})
