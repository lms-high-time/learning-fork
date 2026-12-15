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
	type DocumentData,
} from '@/utils/documentTable'
import { plural, pluralMessage, type PluralForms } from '@/utils/plural'
import { searchText } from '@/utils/searchText'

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

/** The course's short label, else the question up to its first colon. */
const cutLabel = (column: DocColumn): string =>
	column.short?.trim() ||
	column.title.split(/:(?:\s|$)/)[0].trim() ||
	column.title

/**
 * The label a reader sees for an answer: the course's own, else the question
 * up to its first colon — the courses write «Тема: пояснение», and the
 * explanation is for the one answering, not for the one reading. Only a colon
 * that ends a phrase cuts: «10:00» and «https://…» stay whole.
 *
 * Given the section's questions, a label that two of them would share gives
 * way to the question in full.
 * Why: a course may ask two things of one topic — «Красный: при каком числе
 * действовать сразу» and «Красный: кто получает, что делает», in
 * no-surprises — and two answers both labelled «Красный» could not be told
 * apart without opening them.
 */
export function shortLabel(column: DocColumn, section?: DocColumn[]): string {
	const label = cutLabel(column)
	const shared = section?.some(
		(other) => other.key !== column.key && cutLabel(other) === label
	)
	return shared ? column.title : label
}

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

/**
 * The longest answer that still sits in half a record card: a name, a date,
 * a few words. In half a card such a line still reads whole; a sentence
 * broken into a column of six-word lines does not.
 */
export const SHORT_ANSWER = 60

/**
 * An answer of one line and no longer than `SHORT_ANSWER` characters. A
 * pasted Unicode line or paragraph separator breaks the line as a newline
 * does.
 */
export const isShortAnswer = (text: string): boolean => {
	const line = text.trim()
	return !/[\n\r\u2028\u2029]/.test(line) && [...line].length <= SHORT_ANSWER
}

/**
 * How a record card lays out its answers, in order: true for an answer set
 * beside its neighbour, false for one that takes the card's width. Two short
 * answers in a row pair up («Кто» beside «Срок»); any other answer stands
 * alone, the short one before a long one too, so a line never holds half an
 * answer and an empty half. Pairs are taken from the start: of three short
 * answers, the first two pair and the third stands alone.
 * Why: a card of auto-filled columns set every answer in half the card, and
 * a paragraph broke into lines of some forty characters (#960).
 */
export function pairedAnswers(texts: string[]): boolean[] {
	const paired = texts.map(() => false)
	for (let i = 0; i + 1 < texts.length; i++) {
		if (isShortAnswer(texts[i]) && isShortAnswer(texts[i + 1])) {
			paired[i] = paired[i + 1] = true
			i++
		}
	}
	return paired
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
export const isWritten = (block: DocBlock, record: DocRecord): boolean =>
	block.columns.some((column) => !isBlank(record.values[column.key]))

/** Whether one of the record's answers has the text, as `searchText` gave it. */
export const recordMatches = (
	block: DocBlock,
	record: DocRecord,
	needle: string
): boolean =>
	block.columns.some((column) =>
		searchText(String(record.values[column.key] ?? '')).includes(needle)
	)

/** The records a long section's search found. */
export const RECORDS_FOUND: PluralForms = {
	one: '{0} record found',
	few: '{0} records found [few]',
	many: '{0} records found [many]',
	other: '{0} records found',
}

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

/** Where an answer of «In short» is in the document. */
export interface LeadPlace {
	block: string
	/** A row's id, `ONE_RECORD` for a «one» or a section with no record yet. */
	record: string
	column: string
	/** Whether the record is a row of a «many»: the page opens its card. */
	many: boolean
	/**
	 * Something is written in the record, so its empty answer can be opened
	 * there. One not started is left to the lesson that fills it.
	 */
	started: boolean
	/** The element its link names: the record's card, or the section. */
	anchor: string
}

/** A line of «In short»: what the course asks first, and the answer to it. */
export interface LeadLine {
	label: string
	/** The answer, trimmed; empty when there is none yet. */
	value: string
	/** Null when the document has no such section or column. */
	place: LeadPlace | null
}

/**
 * The course's «In short» (learning-services#963) read off the document as it
 * stands: a «one»'s field, a «many»'s column in its first record that has
 * anything written. The printed sheet opens with the same lines, worked out
 * on the server by the same rule (`_коротко_html` in lms_frappe_app's
 * agent_learning/artifacts/export.py): change one, change the other. An
 * answer empty there is empty here, though a later record may have one; an
 * item whose section or column the document does not have stays, undecided.
 */
export function leadLines(
	doc: Pick<DocumentData, 'summary' | 'blocks'> | null
): LeadLine[] {
	return (doc?.summary ?? []).map(({ label, section, column }) => {
		const block = doc?.blocks.find((b) => b.key === section)
		if (!block?.columns.some((c) => c.key === column))
			return { label, value: '', place: null }
		const record = recordsOf(block).find((r) => isWritten(block, r))
		const many = isMany(block)
		return {
			label,
			value: String(record?.values[column] ?? '').trim(),
			place: {
				block: block.key,
				record: record?.id ?? ONE_RECORD,
				column,
				many,
				started: !!record,
				anchor:
					many && record
						? recordAnchor(block.key, record.id)
						: sectionAnchor(block.key),
			},
		}
	})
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

/** One section's segment in the bar; `title` is empty when unknown. */
export interface ProgressSegment {
	key: string
	title: string
	state: SectionState
}

/** How far the document is: the head's line and its bar, a segment a section. */
export interface DocumentProgress {
	done: number
	total: number
	segments: ProgressSegment[]
}

/** The count is the done segments: the line and the bar can't disagree. */
const progressOf = (segments: ProgressSegment[]): DocumentProgress => ({
	done: segments.filter((s) => s.state === 'done').length,
	total: segments.length,
	segments,
})

/**
 * «Done 3 of 6 sections» with a segment per section in document order. Done
 * is the server's word, as everywhere; a draft is counted only in its
 * segment's colour. The list of documents and the course page's card say the
 * same in the same words (design §8).
 */
export function documentProgress(blocks: DocBlock[]): DocumentProgress {
	return progressOf(
		blocks.map((block) => ({
			key: block.key,
			title: block.title,
			state: sectionState(block),
		}))
	)
}

/** A section as a list of documents sends it: its state, or only `filled`. */
export interface ListedSection {
	key: string
	title: string
	state?: string
	filled?: boolean
}

const STATES: readonly string[] = ['done', 'draft', 'empty']
const isState = (state: unknown): state is SectionState =>
	typeof state === 'string' && STATES.includes(state)

/**
 * Where a section a list sent stands: the server's `state`, the head's rule
 * worked out on its side; with only `filled`, done or not started. Null when
 * the server said neither — to a visitor, or before it counts the viewer
 * enrolled.
 * Why: a server from before `state` (on the way out) says which sections are
 * done, not whether the rest hold a draft.
 */
export function listedState(
	section: Pick<ListedSection, 'state' | 'filled'>
): SectionState | null {
	if (isState(section.state)) return section.state
	if (section.filled === undefined) return null
	return section.filled ? 'done' : 'empty'
}

/**
 * The same line and bar from the sections a list sent, in order: «My
 * documents» and the course page (learning-services#953), each section by
 * `listedState`.
 */
export function sectionsProgress(sections: ListedSection[]): DocumentProgress {
	return progressOf(
		sections.map((section) => ({
			key: section.key,
			title: section.title,
			state: listedState(section) ?? 'empty',
		}))
	)
}

/**
 * The same line and bar from two numbers.
 * Why: a server from before the sections' states (on the way out) sends how
 * many sections are done, not which ones nor whether the rest hold a draft
 * (learning-services#953). The done segments go first and the rest read as
 * not started: the count agrees with the document's head, the colours can't
 * show a draft.
 */
export function countsProgress(done: number, total: number): DocumentProgress {
	const all = Math.max(0, Math.floor(total))
	const finished = Math.min(all, Math.max(0, Math.floor(done)))
	return progressOf(
		Array.from({ length: all }, (_, index) => ({
			key: String(index),
			title: '',
			state: index < finished ? 'done' : 'empty',
		}))
	)
}

/**
 * How far a listed document is: by its sections where each says where it
 * stands, by the counts otherwise.
 */
export function summaryProgress(doc: {
	blocks_filled?: number
	blocks_total?: number
	blocks?: ListedSection[]
}): DocumentProgress {
	const sections = doc.blocks ?? []
	const told = (section: ListedSection) =>
		isState(section.state) || typeof section.filled === 'boolean'
	return sections.length && sections.every(told)
		? sectionsProgress(sections)
		: countsProgress(doc.blocks_filled ?? 0, doc.blocks_total ?? 0)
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

/**
 * The document's banner: what the agent wrote since the student last looked
 * (learning-services#953, design §1), over the list of the records it is in
 * (learning-services#961). Answers, as «My documents» and the course page
 * count them (`AGENT_ADDED`): the list names each by its label.
 */
export const AGENT_NEWS: PluralForms = {
	one: 'Since your last visit, the agent added {0} answer:',
	few: 'Since your last visit, the agent added {0} answers: [few]',
	many: 'Since your last visit, the agent added {0} answers: [many]',
	other: 'Since your last visit, the agent added {0} answers:',
}

/** The banner's list cut short: the records left out, shown on demand. */
export const NEWS_MORE: PluralForms = {
	one: '{0} more record',
	few: '{0} more records [few]',
	many: '{0} more records [many]',
	other: '{0} more records',
}

/** The same in «My documents» and on the course page (design §8). */
export const AGENT_ADDED: PluralForms = {
	one: 'The agent added {0} answer',
	few: 'The agent added {0} answers [few]',
	many: 'The agent added {0} answers [many]',
	other: 'The agent added {0} answers',
}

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
	/** The section's questions, so the line labels them as the record does. */
	columns?: DocColumn[]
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
					columns: block.columns,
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
	const names = gap.missing.map((column) => shortLabel(column, gap.columns))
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
