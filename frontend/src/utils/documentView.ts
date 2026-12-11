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
	titleColumn,
	type CellValue,
	type DocBlock,
	type DocColumn,
} from '@/utils/documentTable'
import { plural, pluralMessage, type PluralForms } from '@/utils/plural'

/** One record of a section: a row of a «many», the fields of a «one». */
export interface DocRecord {
	id: string
	values: Record<string, CellValue>
}

/** The id a «one» section's single record goes by. */
export const ONE_RECORD = 'one'

/** The element id of a section on the page: the contents and links go there. */
export const sectionAnchor = (block: string) => `section-${block}`

/** The element id of a «many» section's record card. */
export const recordAnchor = (block: string, record: string) =>
	`record-${block}-${record}`

/** Both kinds of section as records, so gaps and states treat them alike. */
export const recordsOf = (block: DocBlock): DocRecord[] =>
	isMany(block)
		? (block.items ?? []).map((row) => ({ id: row.id, values: row }))
		: [{ id: ONE_RECORD, values: block.values ?? {} }]

/**
 * The label a reader sees for an answer: the course's own, else the question
 * up to its first colon — the courses write «Тема: пояснение», and the
 * explanation is for the one answering, not for the one reading. Only a colon
 * that ends a phrase cuts: «10:00» and «https://…» stay whole.
 */
export const shortLabel = (column: DocColumn): string =>
	column.short?.trim() ||
	column.title.split(/:(?:\s|$)/)[0].trim() ||
	column.title

/** A run of a record's questions under one group, as the card heads them. */
export interface QuestionGroup {
	/** The heading; null for questions the card shows unheaded. */
	group: string | null
	columns: DocColumn[]
}

/**
 * A record's questions in their groups (design §5.1): neighbours under the
 * same group make one run, in column order. The order is the course's — a
 * group that comes back after another is a run of its own, not pulled up to
 * its first: the questions are asked in that order. Questions outside any
 * group run unheaded where they stand. With fewer than two groups there is
 * nothing to tell apart, and one unheaded run holds them all — one named
 * group beside unnamed questions too (the compiler leaves out a derived name
 * over 60 characters): questions after a heading but outside its group would
 * read as its own.
 *
 * Accepted: in a section with two named groups or more, a run the compiler
 * left unnamed (a derived name over 60 characters) shows without a heading,
 * after the runs before it. The compiler warns the author to name it
 * (`document_group_derived`).
 */
export function questionGroups(columns: DocColumn[]): QuestionGroup[] {
	const runs: QuestionGroup[] = []
	for (const column of columns) {
		const group = column.group?.trim() || null
		const last = runs[runs.length - 1]
		if (last && last.group === group) last.columns.push(column)
		else runs.push({ group, columns: [column] })
	}
	const named = new Set(runs.map((run) => run.group).filter(Boolean))
	if (named.size >= 2) return runs
	return columns.length ? [{ group: null, columns: [...columns] }] : []
}

/** A step of a chain section's strip: who acts, and the record it is. */
export interface ChainStep {
	id: string
	/** From 1, in record order: the card's «Step N». */
	number: number
	/** The record's value in the chain's `who` column; null when none. */
	role: string | null
	title: string
}

/**
 * The steps of a section the course marks as a chain (design §5.4), one a
 * record in record order; none for a section not marked. A role that only
 * repeats the title — the course names the record by who acts — is left
 * out.
 */
export function chainSteps(block: DocBlock): ChainStep[] {
	if (!isMany(block) || !block.chain?.who) return []
	const who = block.chain.who
	return recordsOf(block).map((record, i) => {
		const title = recordTitle(block, record)
		const value = record.values[who]
		const role = isBlank(value) ? null : String(value).trim()
		return {
			id: record.id,
			number: i + 1,
			role: role === title ? null : role,
			title,
		}
	})
}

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

/**
 * A record's name: for a row, its title column — the one the table and the
 * row card name it by, so the old and the new view agree; for a «one», the
 * section's title.
 */
export function recordTitle(block: DocBlock, record: DocRecord): string {
	if (!isMany(block)) return block.title
	const column = titleColumn(block.columns)
	const value = column ? record.values[column.key] : null
	return isBlank(value) ? __('Untitled') : String(value).trim()
}

export type SectionState = 'done' | 'draft' | 'empty'

/**
 * Where a section stands. Done is the server's word alone. A row added and
 * left blank is not writing yet, so it leaves a section empty: an empty
 * section reads as «filled in lesson N», not as a draft.
 */
export function sectionState(block: DocBlock): SectionState {
	if (block.filled) return 'done'
	const written = recordsOf(block).some((record) => isWritten(block, record))
	return written ? 'draft' : 'empty'
}

/** A section's mark in the head's bar and the contents: by its state. */
export const STATE_DOT: Record<SectionState, string> = {
	done: 'bg-surface-teal-7',
	draft: 'bg-surface-amber-5',
	empty: 'bg-surface-gray-4',
}

/** How far the document is: the head's line and its bar, a segment a section. */
export interface DocumentProgress {
	done: number
	total: number
	segments: { key: string; title: string; state: SectionState }[]
}

/**
 * «Done 3 of 6 sections» with a segment per section in document order. Done
 * is the server's word, as everywhere; a draft is counted only in its
 * segment's colour. The list of documents says the same in the same words
 * (design §8).
 */
export function documentProgress(blocks: DocBlock[]): DocumentProgress {
	const segments = blocks.map((block) => ({
		key: block.key,
		title: block.title,
		state: sectionState(block),
	}))
	return {
		done: segments.filter((s) => s.state === 'done').length,
		total: segments.length,
		segments,
	}
}

/** «Готово 3 из 6 разделов»: the noun goes with the total. */
export const DONE_OF: PluralForms = {
	one: 'Done {0} of {1} section',
	few: 'Done {0} of {1} sections [few]',
	many: 'Done {0} of {1} sections [many]',
	other: 'Done {0} of {1} sections',
}

export const doneText = (progress: DocumentProgress): string =>
	__(pluralMessage(progress.total, DONE_OF)).format(
		String(progress.done),
		String(progress.total)
	)

/** A record with required answers still empty: one line of the gaps panel. */
export interface Gap {
	blockKey: string
	sectionTitle: string
	/** A row's id, `ONE_RECORD` for a «one». */
	recordId: string
	/** The record's name, as `recordTitle` gives it. */
	title: string
	/** Whether the record is a row of a «many», named after its section. */
	many: boolean
	missing: DocColumn[]
}

/**
 * Every record with a gap, in document order. A section not started has
 * none: it reads as «filled in lesson N» in its own quiet block. Counted, an
 * empty «one» would list every required field while an empty «many» lists
 * nothing, and a new document would open as a list of debts.
 */
export function documentGaps(blocks: DocBlock[]): Gap[] {
	return blocks.flatMap((block) => {
		if (sectionState(block) === 'empty') return []
		return recordsOf(block).flatMap((record): Gap[] => {
			const missing = missingOf(block, record)
			if (!missing.length) return []
			return [
				{
					blockKey: block.key,
					sectionTitle: block.title,
					recordId: record.id,
					title: recordTitle(block, record),
					many: isMany(block),
					missing,
				},
			]
		})
	})
}

/**
 * The number on the «Show unfilled» switch: empty required answers in all.
 * Takes the gaps, so the page lists them once for both the panel and this.
 */
export const gapCount = (gaps: Gap[]): number =>
	gaps.reduce((n, gap) => n + gap.missing.length, 0)

/**
 * The section that gets the «fill» buttons: the first empty one after the
 * last the student wrote in. With nothing empty after it, the first one
 * skipped on the way; null when no section is empty. Only one section offers
 * them — five empty sections with two buttons each read as a list of debts.
 */
export function nextEmptySection(blocks: DocBlock[]): string | null {
	const states = blocks.map(sectionState)
	const last = Math.max(states.lastIndexOf('draft'), states.lastIndexOf('done'))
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

/**
 * A gap as the panel's line: «Договорённость — «Кто отвечает» и «С кем
 * договорились»», «Передачи и сбои → Замеры менеджеру — без ответа 4 вопроса».
 * Up to two answers are named; more would not fit a line, so they are
 * counted. The shapes are messages too: a language may order them its way.
 */
export function gapText(gap: Gap): string {
	const place = gap.many
		? __('{0} → {1}').format(gap.sectionTitle, gap.title)
		: gap.sectionTitle
	const names = gap.missing.map(shortLabel)
	if (!names.length) return place
	const detail =
		names.length > 2
			? plural(names.length, UNANSWERED)
			: names.length === 2
			? __('“{0}” and “{1}”').format(names[0], names[1])
			: __('“{0}”').format(names[0])
	return __('{0} — {1}').format(place, detail)
}

/** The formats the document downloads in (`lms_frappe_app.www.artifacts.download`). */
export type DownloadFormat = 'pdf' | 'xlsx' | 'md'

/**
 * The document as a file. The space goes along when the page knows it: the
 * file is the document the page showed, not the default space's.
 */
export const documentDownloadUrl = (
	course: string,
	artifact: string,
	format: DownloadFormat,
	space?: string | null
): string =>
	`/api/method/lms_frappe_app.www.artifacts.download?course=${encodeURIComponent(
		course
	)}&artifact=${encodeURIComponent(artifact)}&format=${format}${
		space ? `&space=${encodeURIComponent(space)}` : ''
	}`
