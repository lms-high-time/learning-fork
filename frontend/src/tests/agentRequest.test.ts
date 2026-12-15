import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// learning-services#961: «Ask the agent» about a section or a record — a
// request the student pastes into the chat, with the place named for the
// student and for the agent's tools, and a link back to it.

const { toast } = vi.hoisted(() => ({
	toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('frappe-ui', () => ({ toast }))

import {
	askRequest,
	copyForAgent,
	fillRequest,
	placeUrl,
	type DocumentPlace,
} from '@/utils/agentRequest'

const DOC: DocumentPlace = {
	course: 'handoffs-course',
	courseTitle: 'Передача работы',
	artifact: 'handoff_doc',
	documentTitle: 'Регламент передачи',
	space: 'acme',
}
const SECTION = { key: 'agreements', title: 'Договорённости' }
const RECORD = { id: 'A3', title: 'Счёт бухгалтерии' }
const ORIGIN = 'https://cenda.example'

beforeEach(() => {
	toast.success.mockReset()
	toast.error.mockReset()
})

// The setup's `__` is a stubbed global too: it goes back after the rest.
const translate = globalThis.__
afterEach(() => {
	vi.unstubAllGlobals()
	vi.stubGlobal('__', translate)
})

describe('the link to a place in the document', () => {
	it('leads to a record of a «many» in the space it is in', () => {
		expect(placeUrl(DOC, { section: SECTION, record: RECORD }, ORIGIN)).toBe(
			'https://cenda.example/lms/documents/handoffs-course/handoff_doc?space=acme#record-agreements-A3'
		)
	})

	it('leads to the section without a record', () => {
		expect(placeUrl(DOC, { section: SECTION }, ORIGIN)).toBe(
			'https://cenda.example/lms/documents/handoffs-course/handoff_doc?space=acme#section-agreements'
		)
	})

	it('names no space the page does not know', () => {
		expect(
			placeUrl({ ...DOC, space: null }, { section: SECTION }, ORIGIN)
		).toBe(
			'https://cenda.example/lms/documents/handoffs-course/handoff_doc#section-agreements'
		)
	})

	it('keeps an odd key in one piece', () => {
		expect(
			placeUrl(
				{ ...DOC, course: 'a b', space: 'x&y' },
				{ section: { key: 's', title: 'S' }, record: { id: 'r/1', title: '' } },
				ORIGIN
			)
		).toBe(
			'https://cenda.example/lms/documents/a%20b/handoff_doc?space=x%26y#record-s-r%2F1'
		)
	})
})

describe('the request to the agent', () => {
	it('names the record for the student and for the tools, and asks for the link back', () => {
		expect(askRequest(DOC, { section: SECTION, record: RECORD }, ORIGIN)).toBe(
			'This is the record “Счёт бухгалтерии” in the section “Договорённости” of the document “Регламент передачи”, course “Передача работы” (for the tools: course=handoffs-course, artifact=handoff_doc, space=acme, key=agreements, row=A3). ' +
				'Read it, do what I ask below, and send me the link to this place: https://cenda.example/lms/documents/handoffs-course/handoff_doc?space=acme#record-agreements-A3' +
				'\nWhat to do: '
		)
	})

	it('names a section without a record', () => {
		expect(askRequest(DOC, { section: SECTION }, ORIGIN)).toBe(
			'This is the section “Договорённости” of the document “Регламент передачи”, course “Передача работы” (for the tools: course=handoffs-course, artifact=handoff_doc, space=acme, key=agreements). ' +
				'Read it, do what I ask below, and send me the link to this place: https://cenda.example/lms/documents/handoffs-course/handoff_doc?space=acme#section-agreements' +
				'\nWhat to do: '
		)
	})

	it('asks to fill an empty section one question at a time, at the same address', () => {
		expect(fillRequest(DOC, { section: SECTION }, ORIGIN)).toBe(
			'Let’s fill in the section “Договорённости” of the document “Регламент передачи”, course “Передача работы” (for the tools: course=handoffs-course, artifact=handoff_doc, space=acme, key=agreements). ' +
				'Ask me one question at a time, write the answers into the document, and when we are done, send me the link to this place: https://cenda.example/lms/documents/handoffs-course/handoff_doc?space=acme#section-agreements'
		)
	})

	it('leaves out a space the page does not know', () => {
		expect(
			askRequest({ ...DOC, space: undefined }, { section: SECTION }, ORIGIN)
		).toContain(
			'(for the tools: course=handoffs-course, artifact=handoff_doc, key=agreements)'
		)
	})
})

describe('copying the request', () => {
	it('copies it and says so', async () => {
		const writeText = vi.fn(async () => {})
		vi.stubGlobal('navigator', { clipboard: { writeText } })
		await expect(copyForAgent('Просьба')).resolves.toBe(true)
		expect(writeText).toHaveBeenCalledWith('Просьба')
		expect(toast.success).toHaveBeenCalledWith(
			'Request copied. Paste it into the chat with your agent.'
		)
	})

	it('gives the request to read when it cannot copy, as text', async () => {
		vi.stubGlobal('navigator', {
			clipboard: { writeText: vi.fn(async () => Promise.reject()) },
		})
		await expect(copyForAgent('<Черновик>')).resolves.toBe(false)
		const [message, options] = toast.error.mock.calls[0]
		expect(message.children).toBe(
			'Could not copy. Tell your agent: “<Черновик>”'
		)
		expect(options).toEqual({ duration: 20000 })
	})

	it('gives the request to read with no clipboard at all', async () => {
		vi.stubGlobal('navigator', {})
		await expect(copyForAgent('Просьба')).resolves.toBe(false)
		expect(toast.error).toHaveBeenCalledTimes(1)
	})
})
