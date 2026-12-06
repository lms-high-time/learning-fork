import { beforeEach, describe, expect, it } from 'vitest'

// The server ends a session on its own (expiry, logout on another device) and
// answers the next request with SessionExpired. Its Clear-Site-Data clears only
// the HTTP cache — with "storage" Chrome held the response indefinitely and
// kept the session cookie (lms-high-time/learning-services#866) — so the
// storage of this browser is cleared here.

import { clearOnSessionExpiry } from '@/utils/browserData'

const failing = (exc_type: string) => async () => {
	throw Object.assign(new Error(exc_type), { exc_type, status: 401 })
}

beforeEach(() => {
	localStorage.clear()
	sessionStorage.clear()
})

describe('clearOnSessionExpiry', () => {
	it('clears the site storage when the server reports SessionExpired', async () => {
		localStorage.setItem('Quiz title', '[]')
		sessionStorage.setItem('note', '1')

		await expect(
			clearOnSessionExpiry(failing('SessionExpired'))(),
		).rejects.toThrow('SessionExpired')

		expect(localStorage.length + sessionStorage.length).toBe(0)
	})

	it('leaves the storage alone on other errors and on success', async () => {
		localStorage.setItem('Quiz title', '[]')

		await expect(
			clearOnSessionExpiry(failing('PermissionError'))(),
		).rejects.toThrow()
		expect(await clearOnSessionExpiry(async (x: number) => x + 1)(1)).toBe(2)

		expect(localStorage.getItem('Quiz title')).toBe('[]')
	})
})
