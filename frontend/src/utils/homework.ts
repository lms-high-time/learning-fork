// A lesson's homework (learning-services#439): the author's assignment, and the
// learner's answer to it in one space. Shapes and wording live here so they
// are tested without a server; the lesson block and the «Homework» page only
// draw them.

import { getLmsBasePath } from '@/utils/basePath'
import { plural, type PluralForms } from '@/utils/plural'
import { formatDay } from '@/utils/team'

export type HomeworkStatus = 'Assigned' | 'Submitted' | 'Returned' | 'Accepted'
export type AnswerMode = 'text' | 'files' | 'text_and_files'

export type HomeworkDue = {
	mode: 'none' | 'relative' | 'absolute'
	days: number | null
	date: string | null
}

export type Homework = {
	lesson: string
	title: string
	description: string | null
	answer_mode: AnswerMode
	/**
	 * Owed to the team that assigned the course; `false` — practice, no
	 * deadline (learning-services#627). Once there is a submission, its flag.
	 */
	required: boolean
	/** The deadline in force for this learner; practice's is `none`. */
	due: HomeworkDue
}

export type HomeworkFile = {
	id: string
	name: string
	type: string | null
	size: number | null
	uploaded_at: string | null
	url: string
}

export type HomeworkEvent = {
	event: 'assigned' | 'submitted' | 'returned' | 'accepted' | 'reopened'
	by: string | null
	/** The person's full name; the server falls back to `by`. */
	by_name: string | null
	at: string | null
	version: number | null
	comment: string | null
	due_at: string | null
}

export type HomeworkVersion = {
	version: number
	saved_at: string | null
	answer: string | null
	files: HomeworkFile[]
}

export type Submission = {
	id: string
	status: HomeworkStatus
	/** Set when the submission is made and not recomputed (learning-services#627). */
	required: boolean
	due_at: string | null
	overdue: boolean
	version: number | null
	assigned_at: string | null
	submitted_at: string | null
	answer: string | null
	files: HomeworkFile[]
	history: HomeworkEvent[]
	versions?: HomeworkVersion[]
}

/** `student.homework`: the lesson page asks it always; no homework is `null`. */
export type LessonHomeworkData = {
	space: string | null
	lesson_url: string | null
	homework: Homework | null
	submission: Submission | null
}

/** A row of `student.my_homework`. */
export type HomeworkRow = {
	id: string
	course: string
	course_title: string | null
	lesson: string
	lesson_title: string | null
	lesson_url: string | null
	title: string
	status: HomeworkStatus
	required: boolean
	due_at: string | null
	overdue: boolean
	version: number | null
	last_comment: string | null
}

/**
 * A name the tutor sees: the full name, or the email when there is none;
 * `null` when the server has neither.
 */
export type Student = { name: string | null }

/** A row of `review.queue` (learning-services#452). */
export type QueueRow = {
	id: string
	status: HomeworkStatus
	student: Student
	course: string
	course_title: string | null
	lesson: string
	lesson_title: string | null
	title: string
	/** `personal` — the learner's own space. */
	organization: string
	organization_title: string | null
	submitted_at: string | null
	version: number | null
	reviewed_version: number | null
	required: boolean
	due_at: string | null
	overdue: boolean
}

export type QueueData = {
	items: QueueRow[]
	total: number
	courses: { id: string; title: string | null }[]
	organizations: { id: string; title: string | null }[]
}

export type ReviewAction = 'accept' | 'send_back' | 'reopen'

/** `review.submission`, and the answer of every review action. */
export type ReviewCard = {
	submission: Submission & { versions: HomeworkVersion[] }
	/** `null` — the assignment is gone; the answer is still shown. */
	homework: Homework | null
	student: Student
	course: string
	course_title: string | null
	lesson: string
	lesson_title: string | null
	lesson_url: string | null
	organization: string
	organization_title: string | null
	/** The version of the last return, acceptance or reopening; null — never. */
	reviewed_version: number | null
	/** What the reader may do now; empty — the card is read-only. */
	actions: ReviewAction[]
}

export const studentName = (student: Student | null | undefined): string =>
	student?.name || __('Unnamed student')

/** The queue's filters; an empty one is no filter. */
export type QueueFilters = {
	status: HomeworkStatus
	course: string
	organization: string
}

export const QUEUE_STATUSES: HomeworkStatus[] = [
	'Submitted',
	'Returned',
	'Accepted',
]

type Query = Record<string, unknown>
const text = (value: unknown): string =>
	typeof value === 'string' ? value : ''

/** The filters the address holds; the queue opens on what awaits review. */
export const queueFilters = (query: Query): QueueFilters => {
	const status = text(query.status) as HomeworkStatus
	return {
		status: QUEUE_STATUSES.includes(status) ? status : 'Submitted',
		course: text(query.course),
		organization: text(query.organization),
	}
}

/**
 * The address of the queue with these filters: a card's link and its way back
 * keep them (learning-services#452). The defaults are left out.
 */
export const queueQuery = (filters: QueueFilters): Record<string, string> => ({
	tab: 'queue',
	...(filters.status !== 'Submitted' ? { status: filters.status } : {}),
	...(filters.course ? { course: filters.course } : {}),
	...(filters.organization ? { organization: filters.organization } : {}),
})

// Not `Assigned`: the catalogue's «Назначено» is Learning's word for other
// things; a homework is «Выдано». Its own message, apart from the no-submission
// «Не сдано», though the English reads alike.
const STATUS: Record<HomeworkStatus, string> = {
	Assigned: 'Not submitted yet',
	Submitted: 'Submitted',
	Returned: 'Needs changes',
	Accepted: 'Accepted',
}

export function statusLabel(status: HomeworkStatus | null | undefined): string {
	return status ? __(STATUS[status]) : __('Not submitted')
}

// The badge colours: a homework's status as a tinted pill.
export const STATUS_CLASSES: Record<HomeworkStatus | 'none', string> = {
	Assigned: 'bg-surface-blue-1 text-ink-blue-7',
	Submitted: 'bg-surface-amber-2 text-ink-amber-8',
	Returned: 'bg-surface-red-2 text-ink-red-7',
	Accepted: 'bg-surface-green-2 text-ink-green-8',
	none: 'bg-surface-gray-2 text-ink-gray-6',
}

/** An accepted homework is the tutor's verdict; the learner no longer edits it. */
export function canEdit(status: HomeworkStatus | null | undefined): boolean {
	return status !== 'Accepted'
}

export const isTextAllowed = (mode: AnswerMode): boolean => mode !== 'files'
export const isFilesAllowed = (mode: AnswerMode): boolean => mode !== 'text'

export const DAYS_AFTER_LESSON: PluralForms = {
	one: '{0} day after the lesson',
	few: '{0} days after the lesson [few]',
	many: '{0} days after the lesson [many]',
	other: '{0} days after the lesson',
}

/**
 * Practice (learning-services#627): homework nobody waits for by a date — the
 * learner's own space, or a course they took from the team's catalogue
 * themselves. Only an explicit `false` is practice.
 */
export const isPractice = (
	item: { required?: boolean } | null | undefined
): boolean => item?.required === false

/**
 * «Overdue» belongs to a required homework only. The server never marks
 * practice overdue; the label does not lean on that.
 */
export const isOverdue = (
	item: { required?: boolean; overdue?: boolean } | null | undefined
): boolean => Boolean(item?.overdue) && !isPractice(item)

/**
 * The deadline in words. Practice has none, whatever the author's rule says.
 * The submission's own `due_at` wins: it is the date the learner was given
 * when the lesson closed, and the author's rule changing later does not move it.
 */
export function dueLabel(
	due: HomeworkDue,
	dueAt?: string | null,
	required: boolean = true
): string {
	if (!required) return __('Practice, no deadline')
	if (dueAt) return __('Due {0}').format(formatDay(dueAt))
	if (due.mode === 'absolute' && due.date)
		return __('Due {0}').format(formatDay(due.date))
	if (due.mode === 'relative' && due.days)
		return plural(due.days, DAYS_AFTER_LESSON)
	return __('No deadline')
}

/**
 * One save carries at most this much in new files. `Why:` the server refuses
 * more with `answer_too_large` — the stand's nginx would answer 413 first — so
 * the form says it before sending.
 */
export const SAVE_LIMIT_MB = 30

export const newFilesTooLarge = (files: { size: number }[]): boolean =>
	files.reduce((sum, file) => sum + file.size, 0) > SAVE_LIMIT_MB * 1024 * 1024

export const lastEvent = (
	history: readonly HomeworkEvent[],
	event: HomeworkEvent['event']
): HomeworkEvent | null =>
	[...history].reverse().find((row) => row.event === event) ?? null

/**
 * The tutor's last word: the comment of the last return or cancelled
 * acceptance — both send the homework back (learning-services#452), and the
 * server's `last_comment` reads them the same way.
 */
export const lastComment = (history: readonly HomeworkEvent[]): string | null =>
	[...history]
		.reverse()
		.find((row) => row.event === 'returned' || row.event === 'reopened')
		?.comment ?? null

const EVENTS: Record<HomeworkEvent['event'], string> = {
	assigned: 'Issued',
	submitted: 'Submitted',
	returned: 'Changes requested',
	accepted: 'Accepted',
	reopened: 'Reopened',
}

export const eventLabel = (event: HomeworkEvent['event']): string =>
	__(EVENTS[event] ?? event)

/** Who did it: «You» for the reader, otherwise the name. */
export const whoLabel = (
	row: Pick<HomeworkEvent, 'by' | 'by_name'>,
	me?: string | null
): string => {
	if (row.by && me && row.by === me) return __('You')
	return row.by_name || row.by || '—'
}

/** A moment of the journal, in the reader's words. */
export const formatMoment = (iso: string | null): string => {
	if (!iso) return '—'
	const time = iso.slice(11, 16)
	return time ? `${formatDay(iso)}, ${time}` : formatDay(iso)
}

export const formatSize = (bytes: number | null): string => {
	if (!bytes) return ''
	if (bytes < 1024 * 1024)
		return __('{0} KB').format(Math.max(1, Math.round(bytes / 1024)))
	return __('{0} MB').format((bytes / 1024 / 1024).toFixed(1))
}

/**
 * The SPA route of a lesson's homework block, from the lesson's address the
 * server gives. The base is the site's (`/lms` by default, router.js), not
 * written in here.
 */
export function lessonPath(
	url: string | null | undefined,
	base: string = getLmsBasePath()
): string | null {
	if (!url) return null
	let path: string
	try {
		path = new URL(url, 'http://host').pathname
	} catch {
		return null
	}
	const prefix = `/${base}`
	if (path === prefix || path.startsWith(`${prefix}/`))
		path = path.slice(prefix.length) || '/'
	return `${path}#homework`
}

/** `get_user_info`: the flags come as 1/0. */
export type CuratorFlags = {
	roles?: readonly string[]
	is_instructor?: boolean | number
	is_moderator?: boolean | number
	is_system_manager?: boolean | number
}

/**
 * Who gets the «Awaiting review» tab and the count by the menu item
 * (learning-services#452): a manager, a course creator, a moderator. The
 * server decides which submissions each of them may review.
 */
export const isCurator = (user: CuratorFlags | null | undefined): boolean =>
	Boolean(
		user &&
			(user.roles?.includes('Organization Manager') ||
				user.is_instructor ||
				user.is_moderator ||
				user.is_system_manager)
	)

// How the course compiler opens the part an author wrote for a learner without
// a case of their own (course-design, `ДОМАШКА_БЕЗ_ДЕЛА`). It replaces the
// common line under the assignment (learning-services#1008).
const NO_CASE_PART = 'Просто знакомитесь с методикой?'

export const hasOwnNoCasePart = (description?: string | null): boolean =>
	Boolean(description?.includes(NO_CASE_PART))
