/**
 * A course document as the page shows it (learning-services#331, #515): each
 * section of the course's release is a block of the document — filled once
 * (`one`, its columns are fields) or row by row (`many`). Every value is
 * text. The server owns the data and what counts as filled; this only
 * arranges what `artifact` returned.
 */

/** The longest text a cell or a field takes; the server refuses more. */
export const MAX_TEXT = 4000

/** A cell or a field as the server keeps it: text; blank is not sent at all. */
export type CellValue = string | null | undefined

/**
 * Whether a column must be filled: always, never, or when another column of
 * the same row (of the same section, for `one`) is filled.
 */
export type ColumnRequired = boolean | { if_column: string }

export interface DocColumn {
	key: string
	title: string
	required: ColumnRequired
	/** The course's own label for the answer, when the author set one. */
	short?: string | null
	/** The group the answer is asked under, when the course names one. */
	group?: string | null
}

export interface DocRow {
	id: string
	[key: string]: CellValue
}

export interface EmptyCell {
	row?: string
	column?: string
	field?: string
}

interface SectionBase {
	key: string
	title: string
	/** What the section is for, written for the student. */
	description?: string | null
	lesson: string | null
	columns: DocColumn[]
	/**
	 * A section the student keeps for themselves (learning-services#969): not
	 * on the sheet the PDF and the preview show; in the other files.
	 */
	private?: boolean
	filled?: boolean
	empty_cells?: EmptyCell[]
}

/** A section filled row by row: a table. */
export interface ManyBlock extends SectionBase {
	rows: 'many'
	items: DocRow[]
	/**
	 * The course's mark that the records are a chain of steps, in their
	 * order: `who` is the column that names who acts in each (design §5.4).
	 */
	chain?: { who: string } | null
}

/** A section filled once: its columns are fields. */
export interface OneBlock extends SectionBase {
	rows: 'one'
	values: Record<string, CellValue>
}

export type DocBlock = ManyBlock | OneBlock

export interface DocumentData {
	course: string
	artifact: string
	title: string
	purpose?: string | null
	blocks: DocBlock[]
	/** When the student's document last changed; null before the first write. */
	modified?: string | null
	/** How many times it has been saved. */
	version?: number
	/**
	 * The course's «In short»: answers to show first, each a column of a
	 * section's first record (design §5.3). The page opens with them
	 * (`leadLines`), and so does the sheet.
	 */
	summary?: { label: string; section: string; column: string }[] | null
	/**
	 * The answers the agent wrote since the student last marked the document
	 * seen, in document order (learning-services#953); `row` is null in a
	 * «one». Absent from an older server.
	 */
	new_since_visit?: NewAnswer[]
}

/** An answer new from the agent: its section, its row, its column. */
export interface NewAnswer {
	block: string
	row: string | null
	column: string
}

export const isMany = (block: DocBlock): block is ManyBlock =>
	block.rows === 'many'

/** Blank as the server counts it: nothing or an empty string. */
export const isBlank = (value: CellValue): boolean =>
	value === null || value === undefined || String(value).trim() === ''

/**
 * «уточнить у Марины до пятницы» — filled, by the course's rule and the
 * server's count, but left for the student to come back to: the page marks
 * it. Not `\b`: in a JS regex it knows Latin letters only.
 */
export const isToClarify = (value: CellValue): boolean =>
	typeof value === 'string' && /^\s*уточнить(?:\s|$)/i.test(value)

/**
 * Whether the cell must be filled for this row — or the field for this
 * section: `values` is the row of a `many` section, the fields of a `one`.
 */
export function isRequired(
	column: DocColumn,
	values: Record<string, CellValue>
): boolean {
	if (column.required === true) return true
	if (column.required && typeof column.required === 'object')
		return !isBlank(values[column.required.if_column])
	return false
}

export const isMissing = (
	column: DocColumn,
	values: Record<string, CellValue>
): boolean => isRequired(column, values) && isBlank(values[column.key])

/**
 * The first always-required column, else the first column: what names a row
 * where there is room for one cell. No course's key is special here — a
 * document is the course's data (learning-services#360).
 */
export const titleColumn = (columns: DocColumn[]): DocColumn | undefined =>
	columns.find((c) => c.required === true) ?? columns[0]
