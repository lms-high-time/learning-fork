/**
 * The course document read as one page (learning-services#920): each section
 * in order, each answer under its question, the gaps listed on demand. These
 * helpers only arrange what `artifact` returned. What counts as filled is the
 * server's (`filled`); what is still required is counted with the same
 * `isMissing` everywhere, so the switch's number, the record chips and the
 * gaps panel never disagree.
 */

import {
	isBlank,
	isMany,
	isMissing,
	type CellValue,
	type DocBlock,
	type DocColumn,
} from '@/utils/documentTable'
import { plural, type PluralForms } from '@/utils/plural'

/** One record of a section: a row of a «many», the fields of a «one». */
export interface DocRecord {
	id: string
	values: Record<string, CellValue>
}

/** The id a «one» section's single record goes by. */
export const ONE_RECORD = 'one'

/** Both kinds of section as records, so gaps and states treat them alike. */
export const recordsOf = (block: DocBlock): DocRecord[] =>
	isMany(block)
		? (block.items ?? []).map((row) => ({ id: row.id, values: row }))
		: [{ id: ONE_RECORD, values: block.values ?? {} }]

/**
 * The label a reader sees for an answer: the course's own, else the question
 * up to its first colon — the courses write «Тема: пояснение», and the
 * explanation is for the one answering, not for the one reading.
 */
export const shortLabel = (column: DocColumn): string =>
	column.short?.trim() || column.title.split(':')[0].trim() || column.title

/** Whether anything is written in the record. */
const isWritten = (block: DocBlock, record: DocRecord): boolean =>
	block.columns.some((column) => !isBlank(record.values[column.key]))

/**
 * The required answers of a record still empty, in column order. A row added
 * and left blank misses nothing: the page adds a row, then fills it cell by
 * cell, and the server counts neither its gaps nor its filling until something
 * is written (`fill._непустые_строки`). A «one» section's fields are there
 * from the start, so an empty one misses all its required fields.
 */
export function missingOf(block: DocBlock, record: DocRecord): DocColumn[] {
	if (isMany(block) && !isWritten(block, record)) return []
	return block.columns.filter((column) => isMissing(column, record.values))
}

/** A «many» record's name: its first column, as the record card heads it. */
export function recordTitle(block: DocBlock, record: DocRecord): string {
	if (!isMany(block)) return block.title
	const first = block.columns[0]
	const value = first ? record.values[first.key] : null
	return isBlank(value) ? __('Untitled') : String(value).trim()
}

export type SectionState = 'done' | 'draft' | 'empty'

/**
 * Where a section stands. Done is the server's word alone. A row added and
 * left blank is not writing yet, so unlike `blockState` it leaves a section
 * empty: an empty section reads as «filled in lesson N», not as a draft.
 */
export function sectionState(block: DocBlock): SectionState {
	if (block.filled) return 'done'
	const written = recordsOf(block).some((record) => isWritten(block, record))
	return written ? 'draft' : 'empty'
}

/** A record with required answers still empty: one line of the gaps panel. */
export interface Gap {
	/** The section's key. */
	block: string
	/** The section's title. */
	section: string
	/** The record's id: a row's id, `ONE_RECORD` for a «one». */
	record: string
	/** The record's name: its first column for a row, the section's title for a «one». */
	title: string
	/** Whether the record is a row of a «many», named after its section. */
	many: boolean
	missing: DocColumn[]
}

/** Every record with a gap, in document order. */
export function documentGaps(blocks: DocBlock[]): Gap[] {
	return blocks.flatMap((block) =>
		recordsOf(block).flatMap((record): Gap[] => {
			const missing = missingOf(block, record)
			if (!missing.length) return []
			return [
				{
					block: block.key,
					section: block.title,
					record: record.id,
					title: recordTitle(block, record),
					many: isMany(block),
					missing,
				},
			]
		})
	)
}

/** The number on the «Show unfilled» switch: empty required answers in all. */
export const gapCount = (blocks: DocBlock[]): number =>
	documentGaps(blocks).reduce((n, gap) => n + gap.missing.length, 0)

/**
 * The section that gets the «fill» buttons: the first empty one after the
 * last the student wrote in. With nothing empty after it, the first one
 * skipped on the way; null when no section is empty. Only one section offers
 * them — five empty sections with two buttons each read as a list of debts.
 */
export function nextEmptySection(blocks: DocBlock[]): string | null {
	const states = blocks.map(sectionState)
	// Not `findLastIndex`: nothing else here needs ES2023 of the browser.
	let last = -1
	states.forEach((state, i) => {
		if (state !== 'empty') last = i
	})
	const after = states.findIndex((state, i) => i > last && state === 'empty')
	const next = after >= 0 ? after : states.indexOf('empty')
	return next >= 0 ? blocks[next].key : null
}

/** «без ответа 4 вопроса»: the gap counted when naming it would be too long. */
export const UNANSWERED: PluralForms = {
	one: '{0} unanswered question',
	few: '{0} unanswered questions [few]',
	many: '{0} unanswered questions [many]',
	other: '{0} unanswered questions',
}

/** Answers named in a gap's line; more are counted instead. */
const NAMED = 2

/**
 * A gap as the panel's line: «Договорённость — «Кто отвечает» и «С кем
 * договорились»», «Передачи и сбои → Замеры менеджеру — без ответа 4 вопроса».
 */
export function gapText(gap: Gap): string {
	const place = gap.many ? `${gap.section} → ${gap.title}` : gap.section
	const names = gap.missing.map(shortLabel)
	const detail =
		names.length > NAMED
			? plural(names.length, UNANSWERED)
			: names.length === 2
			? __('“{0}” and “{1}”').format(names[0], names[1])
			: __('“{0}”').format(names[0])
	return `${place} — ${detail}`
}
