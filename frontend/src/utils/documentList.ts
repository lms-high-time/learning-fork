// «Мои документы» as a list (learning-services#462): each document says why
// it is there, how far it is and when it last changed. How far is the
// document head's count (`summaryProgress`, design §8). Kept apart from the
// page so the wording and the order are tested without a server.

import { pageLang } from '@/utils/lang'

export type DocumentSummary = {
	artifact: string
	title: string
	purpose?: string | null
	modified?: string | null
	blocks_total: number
	blocks_filled: number
	/** The sections in order with where each stands (learning-services#953);
	 * absent from a server that does not send them yet. */
	blocks?: { key: string; title: string; state?: string }[]
	/** How many answers the agent wrote since the student last looked
	 * (learning-services#953); absent from an older server. */
	new_since_visit?: number
}

export type CourseDocuments = {
	id: string
	title: string
	completion?: number
	documents: DocumentSummary[]
}

const sameDay = (a: Date, b: Date) =>
	a.getFullYear() === b.getFullYear() &&
	a.getMonth() === b.getMonth() &&
	a.getDate() === b.getDate()

/**
 * When a document changed, short for the row and in full for the hint: the
 * time today, the day this year, the date before. The row keeps it short —
 * the date beside every document took the room of its purpose.
 */
export function changedAt(
	modified: string | null | undefined,
	now: Date = new Date(),
	lang: string = pageLang()
): { short: string; full: string } | null {
	if (!modified) return null
	const at = new Date(modified)
	if (Number.isNaN(at.getTime())) return null
	const time = at.toLocaleTimeString(lang, { timeStyle: 'short' })
	const short = sameDay(at, now)
		? time
		: at.getFullYear() === now.getFullYear()
		? at.toLocaleDateString(lang, { day: 'numeric', month: 'short' })
		: at.toLocaleDateString(lang)
	const day = dateInSentence(at, lang)
	return { short, full: __('Changed {0}, {1}').format(day, time) }
}

// The Russian «г.» after the year; the sentence goes on after the date.
const YEAR_WORD = /^\s*г\.?$/

/**
 * The full date as it goes inside a sentence: «28 сентября 2026», «September
 * 28, 2026». Only the Russian «г.» after the year is cut: the 日 that ends a
 * Japanese date is the day's own mark and stays.
 */
function dateInSentence(at: Date, lang: string): string {
	const parts = new Intl.DateTimeFormat(lang, {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
	}).formatToParts(at)
	const last = parts[parts.length - 1]
	const cut =
		parts.length > 1 &&
		parts[parts.length - 2].type === 'year' &&
		last.type === 'literal' &&
		YEAR_WORD.test(last.value)
	return (cut ? parts.slice(0, -1) : parts).map((part) => part.value).join('')
}

const latest = (course: CourseDocuments) =>
	course.documents.reduce(
		(last, doc) => (doc.modified && doc.modified > last ? doc.modified : last),
		''
	)

/**
 * Courses whose documents changed most recently come first; untouched ones
 * keep the order they came in, after them.
 */
export function byRecent(courses: CourseDocuments[]): CourseDocuments[] {
	return courses
		.map((course, index) => ({ course, index, last: latest(course) }))
		.sort((a, b) =>
			a.last === b.last ? a.index - b.index : a.last > b.last ? -1 : 1
		)
		.map(({ course }) => course)
}
