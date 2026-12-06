import { beforeEach, describe, expect, it } from 'vitest'

// The server ends a session on its own (expiry, logout on another device) and
// answers the next request with SessionExpired. Its Clear-Site-Data clears only
// the HTTP cache — with "storage" Chrome held the response indefinitely and
// kept the session cookie (lms-high-time/learning-services#866) — so the
// storage of this browser is cleared here.

import { clearIfOwnerChanged, clearOnSessionExpiry } from '@/utils/browserData'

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

// More often the session ends on the page load itself: the expired `sid`
// reaches the server with the document request, which answers as a guest and
// drops the cookies, so the app starts as a guest and never sees
// SessionExpired. At start the app compares who the stored data belongs to
// with the current user.
describe('clearIfOwnerChanged', () => {
	const signedInAs = (user: string) => {
		document.cookie = `user_id=${encodeURIComponent(user)}`
	}

	it('clears the data of a user whose session has ended', async () => {
		localStorage.setItem('browserDataOwner', 'learner@example.com')
		localStorage.setItem('Quiz title', '[]')
		sessionStorage.setItem('note', '1')
		signedInAs('Guest')

		await clearIfOwnerChanged()

		expect(localStorage.length + sessionStorage.length).toBe(0)
	})

	it('clears the previous user and remembers the new one', async () => {
		localStorage.setItem('browserDataOwner', 'learner@example.com')
		localStorage.setItem('Quiz title', '[]')
		signedInAs('teacher@example.com')

		await clearIfOwnerChanged()

		expect(localStorage.getItem('Quiz title')).toBeNull()
		expect(localStorage.getItem('browserDataOwner')).toBe('teacher@example.com')
	})

	it('keeps the data of the same user and remembers an unknown owner', async () => {
		localStorage.setItem('Quiz title', '[]')
		signedInAs('learner@example.com')

		await clearIfOwnerChanged()
		await clearIfOwnerChanged()

		expect(localStorage.getItem('Quiz title')).toBe('[]')
		expect(localStorage.getItem('browserDataOwner')).toBe('learner@example.com')
	})

	it('leaves a guest without an owner alone', async () => {
		localStorage.setItem('theme', 'dark')
		signedInAs('Guest')

		await clearIfOwnerChanged()

		expect(localStorage.getItem('theme')).toBe('dark')
		expect(localStorage.getItem('browserDataOwner')).toBeNull()
	})
})
