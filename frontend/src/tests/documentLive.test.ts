import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { toast } from 'frappe-ui'

// learning-services#348: the document reads itself again when the agent
// writes to it, even right after or during the page's own write.

const reload = vi.fn()
const call = vi.fn()
// The document on the server: a write by the agent bumps its version, and the
// page's next read brings it.
const server = vi.hoisted(() => ({
	version: 1,
	modified: 'earlier' as string | null,
	blocks: [] as unknown[],
}))
// Signed in unless a test says otherwise.
const session = vi.hoisted(() => ({ isLoggedIn: true }))
vi.mock('@/stores/session', () => ({ sessionStore: () => session }))
// The learner's space (learning-services#347): a personal space, loaded.
vi.mock('@/stores/space', () => ({
	PERSONAL: 'personal',
	useSpace: () => ({
		load: () => Promise.resolve(),
		paramFor: () => 'personal',
	}),
}))

vi.mock('frappe-ui', async () => {
	const { reactive } = await vi.importActual<typeof import('vue')>('vue')
	const read = (params?: { artifact?: string }) => ({
		ok: true,
		data: {
			artifact: params?.artifact,
			// A copy, as over the wire: an edit on screen is not the server's.
			blocks: structuredClone(server.blocks),
			version: server.version,
			modified: server.modified,
		},
	})
	return {
		call: (...args: unknown[]) => call(...args),
		toast: { error: vi.fn() },
		// Like frappe-ui's: the answer lands when the request ends, a failed
		// one leaves the data as it was and goes to `onError`, then rejects.
		// The answer names the document the request was made for.
		createResource: (options: {
			onError?: (e: unknown) => void
			makeParams: () => { artifact: string }
		}) => {
			const resource = reactive({
				data: read(options.makeParams()) as unknown,
				reload: async () => {
					const params = options.makeParams()
					try {
						await reload()
					} catch (error) {
						options.onError?.(error)
						throw error
					}
					resource.data = read(params)
					return resource.data
				},
				setData: (data: unknown) => (resource.data = data),
			})
			return resource
		},
	}
})

import { useDocument } from '@/composables/useDocument'

function socketStub() {
	const handlers: Record<string, ((data: unknown) => void)[]> = {}
	return {
		on: (e: string, fn: (data: unknown) => void) =>
			(handlers[e] = [...(handlers[e] ?? []), fn]),
		off: (e: string, fn: (data: unknown) => void) =>
			(handlers[e] = (handlers[e] ?? []).filter((f) => f !== fn)),
		emit: (e: string, data: unknown) =>
			(handlers[e] ?? []).forEach((f) => f(data)),
		count: (e: string) => (handlers[e] ?? []).length,
	}
}

// Mounted, with the first read done and not counted.
async function host(socket: ReturnType<typeof socketStub>) {
	let api!: ReturnType<typeof useDocument>
	const artifact = ref('risk_register')
	const Host = defineComponent({
		setup() {
			api = useDocument(ref('c1'), artifact)
			return () => h('div')
		},
	})
	const wrapper = mount(Host, { global: { provide: { $socket: socket } } })
	await flushPromises()
	reload.mockClear()
	return { wrapper, artifact, api: () => api }
}

// A page left mounted would still answer the next test's events.
enableAutoUnmount(afterEach)

beforeEach(() => {
	reload.mockReset()
	call.mockReset()
	server.version = 1
	server.modified = 'earlier'
	server.blocks = []
	session.isLoggedIn = true
	vi.mocked(toast.error).mockClear()
	vi.stubGlobal('__', (s: string) => s)
})

describe('a live document', () => {
	it('reads itself again when its own document changes elsewhere', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		socket.emit('artifact_updated', { course: 'c1', artifact: 'other' })
		expect(reload).not.toHaveBeenCalled()
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(1)
		expect(api().updatedAt.value).toBeInstanceOf(Date)
	})

	// learning-services#953: the event says who wrote. The student's own
	// write from another tab is read, not told as the agent's.
	it('reads a site write without saying the agent wrote', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'risk_register',
			source: 'site',
		})
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(1)
		expect(api().updatedAt.value).toBeNull()
		server.version++
		socket.emit('artifact_updated', {
			course: 'c1',
			artifact: 'risk_register',
			source: 'agent',
		})
		await flushPromises()
		expect(api().updatedAt.value).toBeInstanceOf(Date)
	})

	it('refreshes without saying the agent wrote', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		server.version++
		await api().refresh()
		expect(reload).toHaveBeenCalledTimes(1)
		expect(api().updatedAt.value).toBeNull()
	})

	it('tells the agent only if an event noted during a write was its', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		const during = async (source: string) => {
			let finish!: (v: unknown) => void
			call.mockReturnValue(new Promise((r) => (finish = r)))
			// The write's own read comes before the other write lands: only
			// the read after the write finds it.
			reload
				.mockImplementationOnce(async () => {})
				.mockImplementationOnce(async () => {
					server.version++
				})
			const writing = api().write('risks', { fields: { owner: 'x' } })
			socket.emit('artifact_updated', {
				course: 'c1',
				artifact: 'risk_register',
				source,
			})
			finish({ ok: true, data: { created: [] } })
			await writing
			await flushPromises()
		}
		await during('site')
		expect(api().updatedAt.value).toBeNull()
		await during('agent')
		expect(api().updatedAt.value).toBeInstanceOf(Date)
	})

	it('reads the document again when the agent writes right after the page', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		call.mockResolvedValue({ ok: true, data: { created: [] } })
		await api().write('risks', { fields: { owner: 'x' } })
		reload.mockReset()
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(1)
		expect(api().updatedAt.value).toBeInstanceOf(Date)
	})

	it('reads once more after a write when the agent wrote during it', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		let finish!: (v: unknown) => void
		call.mockReturnValue(new Promise((r) => (finish = r)))
		const writing = api().write('risks', { fields: { owner: 'x' } })
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		finish({ ok: true, data: { created: [] } })
		await writing
		await flushPromises()
		// One read after the write itself, one for what the agent wrote meanwhile.
		expect(reload).toHaveBeenCalledTimes(2)
	})

	it('keeps «saved» when the event was only the echo of its own write', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		let finish!: (v: unknown) => void
		call.mockReturnValue(new Promise((r) => (finish = r)))
		const writing = api().write('risks', { fields: { owner: 'x' } })
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		finish({ ok: true, data: { created: [] } })
		await writing
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		// Both reads find the version the write's own read brought.
		expect(reload).toHaveBeenCalledTimes(3)
		expect(api().updatedAt.value).toBeNull()
	})

	it('does not fail a saved write when the extra read fails', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		let finish!: (v: unknown) => void
		call.mockReturnValue(new Promise((r) => (finish = r)))
		reload
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error('offline'))
		const adding = api().addRow('agreements')
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		finish({ ok: true, data: { created: ['A3'] } })
		expect(await adding).toBe('A3')
	})

	it('reads an event during the extra read after it, not alongside', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		let finish!: (v: unknown) => void
		let readDone!: (v: unknown) => void
		call.mockReturnValue(new Promise((r) => (finish = r)))
		reload
			.mockResolvedValueOnce(undefined)
			.mockReturnValueOnce(new Promise((r) => (readDone = r)))
		const writing = api().write('risks', { fields: { owner: 'x' } })
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		finish({ ok: true, data: { created: [] } })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
		readDone(undefined)
		await writing
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(3)
	})

	it('reads an event during a live read after it, not alongside', async () => {
		const socket = socketStub()
		await host(socket)
		let readDone!: (v: unknown) => void
		reload.mockReturnValueOnce(new Promise((r) => (readDone = r)))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(1)
		readDone(undefined)
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
	})

	it('still reads an event noted during a live read that failed', async () => {
		const socket = socketStub()
		await host(socket)
		let readFail!: (e: unknown) => void
		reload.mockReturnValueOnce(new Promise((_, f) => (readFail = f)))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		readFail(new Error('offline'))
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
	})

	it('reads the next write back only after the extra read ends', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		let finish!: (v: unknown) => void
		let readDone!: (v: unknown) => void
		call.mockReturnValueOnce(new Promise((r) => (finish = r)))
		reload
			.mockResolvedValueOnce(undefined)
			.mockReturnValueOnce(new Promise((r) => (readDone = r)))
		const first = api().write('risks', { fields: { owner: 'x' } })
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		finish({ ok: true, data: { created: [] } })
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
		call.mockResolvedValueOnce({ ok: true, data: { created: [] } })
		const second = api().write('risks', { fields: { owner: 'y' } })
		await flushPromises()
		// The second write's read waits: landing out of order, the extra read's
		// older answer would hide the second edit.
		expect(reload).toHaveBeenCalledTimes(2)
		readDone(undefined)
		await Promise.all([first, second])
		expect(reload).toHaveBeenCalledTimes(3)
	})

	it('reads another document only after the read in flight ends', async () => {
		const socket = socketStub()
		const { artifact } = await host(socket)
		let readDone!: (v: unknown) => void
		reload.mockReturnValueOnce(new Promise((r) => (readDone = r)))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		artifact.value = 'other'
		await flushPromises()
		// Landing after the other document's, this answer would show it on the
		// other document's page.
		expect(reload).toHaveBeenCalledTimes(1)
		readDone(undefined)
		await flushPromises()
		expect(reload).toHaveBeenCalledTimes(2)
	})

	it('says «updated» when the agent first fills an empty document', async () => {
		server.version = 0
		server.modified = null
		const socket = socketStub()
		const { api } = await host(socket)
		// The first save adds no entry to the change log: the version stays 0.
		server.modified = 'now'
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(api().updatedAt.value).toBeInstanceOf(Date)
	})

	it('says so when the document could not be read', async () => {
		const socket = socketStub()
		await host(socket)
		reload.mockRejectedValueOnce(new Error('offline'))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(toast.error).toHaveBeenCalledWith('Could not load the document')
	})

	it('does not say «updated» on a document from a read of the last one', async () => {
		const socket = socketStub()
		const { api, artifact } = await host(socket)
		let readDone!: (v: unknown) => void
		reload.mockReturnValueOnce(new Promise((r) => (readDone = r)))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		artifact.value = 'other'
		server.version++
		readDone(undefined)
		await flushPromises()
		expect(api().updatedAt.value).toBeNull()
	})

	it('does not read for a visitor who is not signed in', async () => {
		session.isLoggedIn = false
		// The read is for students only: a guest's ends in a refusal.
		reload.mockRejectedValue(new Error('403'))
		const socket = socketStub()
		await host(socket)
		window.document.dispatchEvent(new Event('visibilitychange'))
		await flushPromises()
		expect(reload).not.toHaveBeenCalled()
		expect(toast.error).not.toHaveBeenCalled()
	})

	it('opens another document with no news from the last one', async () => {
		const socket = socketStub()
		const { api, artifact } = await host(socket)
		server.version++
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(api().updatedAt.value).toBeInstanceOf(Date)
		let finish!: (v: unknown) => void
		call.mockReturnValueOnce(new Promise((r) => (finish = r)))
		const writing = api().write('risks', { fields: { owner: 'x' } })
		// Noted for the read after the write.
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		artifact.value = 'other'
		// At once, with the route: nothing in between sees the last one's news.
		expect(api().updatedAt.value).toBeNull()
		await flushPromises()
		reload.mockClear()
		finish({ ok: true, data: { created: [] } })
		await writing
		await flushPromises()
		// Only the write's own read back: the event noted on the last document
		// is not this one's.
		expect(reload).toHaveBeenCalledTimes(1)
	})

	it('hides the last document until the opened one is read', async () => {
		const socket = socketStub()
		const { api, artifact } = await host(socket)
		expect(api().showsOpened.value).toBe(true)
		let lastDone!: (v: unknown) => void
		let openedDone!: (v: unknown) => void
		reload
			.mockReturnValueOnce(new Promise((r) => (lastDone = r)))
			.mockReturnValueOnce(new Promise((r) => (openedDone = r)))
		// A read of the last document in flight.
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		artifact.value = 'other'
		expect(api().showsOpened.value).toBe(false)
		expect(api().document.value).toBeNull()
		lastDone(undefined)
		await flushPromises()
		// The last document's answer lands: still not the opened one.
		expect(api().showsOpened.value).toBe(false)
		expect(api().document.value).toBeNull()
		openedDone(undefined)
		await flushPromises()
		expect(api().showsOpened.value).toBe(true)
		expect(api().document.value?.artifact).toBe('other')
	})

	it('does not send an edit from the last document to the opened one', async () => {
		const { api, artifact } = await host(socketStub())
		reload.mockReturnValueOnce(new Promise(() => {}))
		artifact.value = 'other'
		// The last document's editor, going away, saves the cell it held.
		expect(await api().setCell('agreements', { id: 'A1' }, 'topic', 'x')).toBe(
			null
		)
		expect(call).not.toHaveBeenCalled()
		expect(api().lastWrite.value).toBeNull()
	})

	it('keeps the document on screen while it reads it again', async () => {
		const socket = socketStub()
		const { api } = await host(socket)
		reload.mockReturnValueOnce(new Promise(() => {}))
		socket.emit('artifact_updated', { course: 'c1', artifact: 'risk_register' })
		await flushPromises()
		expect(api().showsOpened.value).toBe(true)
		expect(api().document.value?.artifact).toBe('risk_register')
	})

	it('shows the opened document as missing when it could not be read', async () => {
		const { api, artifact } = await host(socketStub())
		reload.mockRejectedValueOnce(new Error('offline'))
		artifact.value = 'other'
		await flushPromises()
		// Not the last document in its place.
		expect(api().showsOpened.value).toBe(true)
		expect(api().document.value).toBeNull()
	})

	it('stops listening when the page goes', async () => {
		const socket = socketStub()
		const { wrapper } = await host(socket)
		expect(socket.count('artifact_updated')).toBe(1)
		wrapper.unmount()
		expect(socket.count('artifact_updated')).toBe(0)
	})
})

// learning-services#515: a block is written with `rows` and `delete_rows`
// (many), `fields` (one) or `clear` — text only, an empty one clears.
describe('writing a block', () => {
	const params = () => call.mock.calls[0][1]

	beforeEach(() => {
		call.mockResolvedValue({ ok: true, data: { created: ['A3'] } })
	})

	it('tells a refused write from a saved one', async () => {
		const { api } = await host(socketStub())
		call.mockResolvedValue({ ok: false, error: { message: 'Нет связи' } })
		await api().write('risks', { fields: { owner: 'x' } })
		expect(api().lastWrite.value?.ok).toBe(false)
		call.mockResolvedValue({ ok: true, data: { created: [] } })
		await api().write('risks', { fields: { owner: 'y' } })
		expect(api().lastWrite.value?.ok).toBe(true)
		call.mockRejectedValue(new Error('offline'))
		await api().write('risks', { fields: { owner: 'z' } })
		expect(api().lastWrite.value?.ok).toBe(false)
	})

	it('keeps a refused write in sight when an overlapping one is saved', async () => {
		const { api } = await host(socketStub())
		let refuse!: (v: unknown) => void
		let accept!: (v: unknown) => void
		call
			.mockReturnValueOnce(new Promise((r) => (refuse = r)))
			.mockReturnValueOnce(new Promise((r) => (accept = r)))
		// Tab from one field to the next: two writes in flight.
		const first = api().setField('how_we_decide', 'method', 'x')
		const second = api().setField('how_we_decide', 'owner', 'y')
		refuse({ ok: false, error: { message: 'Нет связи' } })
		await flushPromises()
		accept({ ok: true, data: { created: [] } })
		await Promise.all([first, second])
		expect(api().lastWrite.value?.ok).toBe(false)
		// The next save starts clean.
		call.mockResolvedValueOnce({ ok: true, data: { created: [] } })
		await api().setField('how_we_decide', 'method', 'x')
		expect(api().lastWrite.value?.ok).toBe(true)
	})

	it('does not count a refusal on the document left against the open one', async () => {
		const { api, artifact } = await host(socketStub())
		let refuse!: (v: unknown) => void
		let accept!: (v: unknown) => void
		call
			.mockReturnValueOnce(new Promise((r) => (refuse = r)))
			.mockReturnValueOnce(new Promise((r) => (accept = r)))
		const left = api().write('risks', { fields: { owner: 'x' } })
		artifact.value = 'other'
		await flushPromises()
		const here = api().write('risks', { fields: { owner: 'y' } })
		refuse({ ok: false, error: { message: 'Нет связи' } })
		await flushPromises()
		accept({ ok: true, data: { created: [] } })
		await Promise.all([left, here])
		expect(api().lastWrite.value?.ok).toBe(true)
	})

	it('does not report a write to the document the page has left', async () => {
		const { api, artifact } = await host(socketStub())
		let finish!: (v: unknown) => void
		call.mockReturnValueOnce(new Promise((r) => (finish = r)))
		const writing = api().write('risks', { fields: { owner: 'x' } })
		artifact.value = 'other'
		finish({ ok: false, error: { message: 'Нет связи' } })
		await writing
		expect(api().lastWrite.value).toBeNull()
	})

	it('does not report a write to the document left, even when back on it', async () => {
		const { api, artifact } = await host(socketStub())
		let finish!: (v: unknown) => void
		call.mockReturnValueOnce(new Promise((r) => (finish = r)))
		const left = api().write('risks', { fields: { owner: 'x' } })
		artifact.value = 'other'
		await flushPromises()
		artifact.value = 'risk_register'
		await flushPromises()
		finish({ ok: false, error: { message: 'Нет связи' } })
		await left
		expect(api().lastWrite.value).toBeNull()
	})

	it('reads a refused write back once more when the first read fails', async () => {
		server.blocks = [
			{ key: 'how_we_decide', rows: 'one', values: { method: 'Согласие' } },
		]
		const { api } = await host(socketStub())
		const method = () =>
			(api().document.value?.blocks[0] as { values: Record<string, string> })
				.values.method
		call.mockResolvedValueOnce({ ok: false, error: { message: 'Нет связи' } })
		reload.mockRejectedValueOnce(new Error('offline'))
		const writing = api().setField('how_we_decide', 'method', 'x')
		expect(method()).toBe('x')
		await writing
		// The second read takes the refused text off the screen.
		expect(reload).toHaveBeenCalledTimes(2)
		expect(method()).toBe('Согласие')
	})

	it('reads an unanswered write back once more when the first read fails', async () => {
		const { api } = await host(socketStub())
		call.mockRejectedValueOnce(new Error('offline'))
		reload.mockRejectedValueOnce(new Error('offline'))
		await api().setField('how_we_decide', 'method', 'x')
		expect(reload).toHaveBeenCalledTimes(2)
	})

	it('reads a saved write back only once, even when the read fails', async () => {
		const { api } = await host(socketStub())
		call.mockResolvedValueOnce({ ok: true, data: { created: [] } })
		reload.mockRejectedValueOnce(new Error('offline'))
		await api().setField('how_we_decide', 'method', 'x')
		expect(reload).toHaveBeenCalledTimes(1)
	})

	it('counts a write saved when only the read after it fails', async () => {
		const { api } = await host(socketStub())
		reload.mockRejectedValueOnce(new Error('offline'))
		expect(await api().addRow('agreements')).toBe('A3')
		expect(api().lastWrite.value?.ok).toBe(true)
		expect(toast.error).not.toHaveBeenCalledWith('Could not save')
	})

	it('counts the reads it puts on screen, not a read back that failed', async () => {
		const { api } = await host(socketStub())
		const before = api().reads.value
		await api().addRow('agreements')
		expect(api().reads.value).toBe(before + 1)
		reload.mockRejectedValueOnce(new Error('offline'))
		await api().addRow('agreements')
		expect(api().reads.value).toBe(before + 1)
	})

	it('writes a cell as a row by its ID', async () => {
		const { api } = await host(socketStub())
		await api().setCell('agreements', { id: 'A1' }, 'topic', '')
		expect(call.mock.calls[0][0]).toBe(
			'lms_frappe_app.api.student.update_artifact'
		)
		expect(params()).toEqual({
			course: 'c1',
			artifact: 'risk_register',
			key: 'agreements',
			space: undefined,
			rows: [{ id: 'A1', topic: '' }],
		})
	})

	it('adds a row without an ID and answers the one the server gave', async () => {
		const { api } = await host(socketStub())
		expect(await api().addRow('agreements')).toBe('A3')
		expect(params().rows).toEqual([{}])
	})

	it('writes a field, deletes a row, clears a block', async () => {
		const { api } = await host(socketStub())
		await api().setField('how_we_decide', 'method', 'Согласие')
		expect(params().fields).toEqual({ method: 'Согласие' })
		call.mockClear()
		await api().deleteRow('agreements', 'A2')
		expect(params().delete_rows).toEqual(['A2'])
		call.mockClear()
		await api().clear('agreements')
		expect(params().clear).toBe(true)
	})
})
