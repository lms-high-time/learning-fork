import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'

// learning-services#348: the document reads itself again when the agent
// writes to it, even right after or during the page's own write.

const reload = vi.fn()
const call = vi.fn()
// The document on the server: a write by the agent bumps its version, and the
// page's next read brings it.
const server = vi.hoisted(() => ({
	version: 1,
	modified: 'earlier' as string | null,
}))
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
	const read = () => ({
		ok: true,
		data: { blocks: [], version: server.version, modified: server.modified },
	})
	return {
		call: (...args: unknown[]) => call(...args),
		toast: { error: vi.fn() },
		createResource: () => {
			const resource = reactive({
				data: read(),
				reload: () => {
					resource.data = read()
					return Promise.resolve(reload())
				},
				fetch: vi.fn(),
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

beforeEach(() => {
	reload.mockReset()
	call.mockReset()
	server.version = 1
	server.modified = 'earlier'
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
