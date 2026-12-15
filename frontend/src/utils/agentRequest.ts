import { h } from 'vue'
import { toast } from 'frappe-ui'
import { getLmsRoute } from '@/utils/basePath'
import { recordAnchor, sectionAnchor } from '@/utils/documentView'

// «Ask the agent» about a section or a record of the course document
// (learning-services#961): a request the student copies, pastes into the
// chat with their agent and finishes with what to do. The place is named
// twice — in words for the student, and as the agent's tools take it
// (`artifact`, `edit_artifact`: `course`, `artifact`, `space`, the
// section's `key`, a row's `id`) — so the agent reads the right copy without
// asking, and it sends back the link to the place, where the student sees
// what it did. The server and the tools are as they were: the whole address
// is in the request.

/** The document the request is about. */
export interface DocumentPlace {
	course: string
	courseTitle: string
	artifact: string
	documentTitle: string
	/**
	 * The space the page read the document in, as the tools take it: an
	 * organization's id or `personal`. Unknown, the request names none.
	 */
	space?: string | null
}

/** A section, or a record of a «many» section. */
export interface AgentTarget {
	section: { key: string; title: string }
	/** A row of a «many»; none for a «one» or a section as a whole. */
	record?: { id: string; title: string } | null
}

/** The address of the place on the page, whole, for the agent to send back. */
export function placeUrl(
	doc: DocumentPlace,
	target: AgentTarget,
	origin: string = window.location.origin
): string {
	const path = getLmsRoute(
		`documents/${encodeURIComponent(doc.course)}/${encodeURIComponent(
			doc.artifact
		)}`
	)
	const query = doc.space ? `?space=${encodeURIComponent(doc.space)}` : ''
	const anchor = target.record
		? recordAnchor(target.section.key, target.record.id)
		: sectionAnchor(target.section.key)
	return `${origin}${path}${query}#${encodeURIComponent(anchor)}`
}

/**
 * The place in words and for the tools: «запись «…» раздела «…» в документе
 * «…» курса «…» (адрес для инструментов: course=…, …)». Both requests open
 * with it, so it reads as the object of either.
 */
function placeText(doc: DocumentPlace, target: AgentTarget): string {
	const { section, record } = target
	const words = record
		? __(
				'the record “{0}” in the section “{1}” of the document “{2}”, course “{3}”'
		  ).format(record.title, section.title, doc.documentTitle, doc.courseTitle)
		: __('the section “{0}” of the document “{1}”, course “{2}”').format(
				section.title,
				doc.documentTitle,
				doc.courseTitle
		  )
	// As the tools name their parameters: not words to translate.
	const tools = [
		`course=${doc.course}`,
		`artifact=${doc.artifact}`,
		...(doc.space ? [`space=${doc.space}`] : []),
		`key=${section.key}`,
		...(record ? [`row=${record.id}`] : []),
	].join(', ')
	return __('{0} (for the tools: {1})').format(words, tools)
}

/**
 * «Ask the agent»: the place, and what the agent does with it — read it, do
 * what the student writes after the request, send the link back. Ends with
 * «What to do: » on a line of its own, for the student to finish.
 */
export function askRequest(
	doc: DocumentPlace,
	target: AgentTarget,
	origin?: string
): string {
	const request = __(
		'This is {0}. Read it, do what I ask below, and send me the link to this place: {1}'
	).format(placeText(doc, target), placeUrl(doc, target, origin))
	return `${request}\n${__('What to do:')} `
}

/** «Fill in with the agent» for a section not started: one question at a time. */
export function fillRequest(
	doc: DocumentPlace,
	target: AgentTarget,
	origin?: string
): string {
	return __(
		'Let’s fill in {0}. Ask me one question at a time, write the answers into the document, and when we are done, send me the link to this place: {1}'
	).format(placeText(doc, target), placeUrl(doc, target, origin))
}

/**
 * Copies the request and says so. With no clipboard (an insecure origin, a
 * denied permission) the request is in the toast to say in the chat, long
 * enough to read it. As a node, not a string: a string toast is read as
 * HTML, and a title like «<Черновик>» would vanish from the request.
 * True when it was copied.
 */
export async function copyForAgent(request: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(request)
		toast.success(__('Request copied. Paste it into the chat with your agent.'))
		return true
	} catch {
		const told = __('Could not copy. Tell your agent: “{0}”').format(request)
		toast.error(h('span', told), { duration: 20000 })
		return false
	}
}
