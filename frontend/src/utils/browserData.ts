// What the site keeps in this browser, cleared on logout
// (lms-high-time/learning-services#688): localStorage (quiz answers in
// progress, editor state), sessionStorage, IndexedDB (frappe-ui's resource
// cache: courses, progress, notifications) and Cache Storage (the service
// worker's page cache). The same happens when the server ends the session on
// its own and answers SessionExpired (`clearOnSessionExpiry`), and at app start
// when the data belongs to another user (`clearIfOwnerChanged`). The server
// sends no `Clear-Site-Data`: Chrome on Android held such a response
// indefinitely, with "storage" and with "cache" alone, and kept the session
// cookie, so logging out hung (lms-high-time/learning-services#866). Its
// pages and API answer with `no-store`, so the HTTP cache keeps nothing.
//
// IndexedDB stores are emptied rather than the databases deleted: frappe-ui
// keeps its connection open, and `deleteDatabase` would wait on it until the
// page unloads, which is not guaranteed to finish the deletion.

// idb-keyval's default database, the one frappe-ui writes to. Used when the
// browser cannot list its databases (`indexedDB.databases()` is recent).
const FRAPPE_UI_DATABASE = 'keyval-store'

// A stuck open (another tab mid-upgrade) must not hold the logout up.
const TIMEOUT_MS = 1000

const clearStorage = (name: 'localStorage' | 'sessionStorage') => {
	// Both the property and `clear()` throw when site data is blocked.
	try {
		window[name].clear()
	} catch {}
}

const clearDatabase = (factory: IDBFactory, name: string): Promise<void> =>
	new Promise((resolve) => {
		const request = factory.open(name)
		// No such database: abort the upgrade instead of creating an empty
		// one, which would leave frappe-ui's store missing from it.
		request.onupgradeneeded = () => request.transaction?.abort()
		request.onerror = () => resolve()
		request.onblocked = () => resolve()
		request.onsuccess = () => {
			const db = request.result
			const stores = Array.from(db.objectStoreNames)
			if (!stores.length) {
				db.close()
				return resolve()
			}
			const tx = db.transaction(stores, 'readwrite')
			stores.forEach((store) => tx.objectStore(store).clear())
			tx.oncomplete =
				tx.onerror =
				tx.onabort =
					() => {
						db.close()
						resolve()
					}
		}
	})

const databaseNames = async (factory: IDBFactory): Promise<string[]> => {
	try {
		if (typeof factory.databases === 'function') {
			const names = (await factory.databases()).map((db) => db.name)
			return names.filter((name): name is string => !!name)
		}
	} catch {}
	return [FRAPPE_UI_DATABASE]
}

const clearIndexedDB = async () => {
	let factory: IDBFactory | undefined
	try {
		factory = window.indexedDB
	} catch {}
	if (!factory) return
	const names = await databaseNames(factory)
	await Promise.all(names.map((name) => clearDatabase(factory, name)))
}

// Cache Storage: the service worker's runtime caches keep pages fetched
// while signed in (`html-cache` in the PWA config).
const clearCacheStorage = async () => {
	if (typeof caches === 'undefined') return
	await Promise.all((await caches.keys()).map((key) => caches.delete(key)))
}

export const clearBrowserData = async (): Promise<void> => {
	clearStorage('localStorage')
	clearStorage('sessionStorage')
	await Promise.race([
		Promise.all([
			clearIndexedDB().catch(() => {}),
			clearCacheStorage().catch(() => {}),
		]),
		new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS)),
	])
}

// The cleanup running for a SessionExpired answer: the app's requests at
// start fail together, and one cleanup serves them all.
let expiryCleanup: Promise<void> | null = null

// Wraps frappe-ui's resource fetcher: a request the server answers with
// SessionExpired (the session expired or was ended on another device) clears
// the site storage before the error reaches the caller.
export const clearOnSessionExpiry =
	<A extends unknown[], R>(fetcher: (...args: A) => Promise<R>) =>
	async (...args: A): Promise<R> => {
		try {
			return await fetcher(...args)
		} catch (error) {
			if ((error as { exc_type?: string })?.exc_type === 'SessionExpired') {
				expiryCleanup ??= clearBrowserData().finally(
					() => (expiryCleanup = null),
				)
				await expiryCleanup
			}
			throw error
		}
	}

// Who the data in this browser belongs to. More often than SessionExpired the
// session ends on the page load itself: the expired `sid` reaches the server
// with the document request, which answers as a guest and drops the cookies,
// so the app starts as a guest and never sees SessionExpired
// (lms-high-time/learning-services#866). At start the stored owner is
// compared with the current user, and another user's data is cleared.
const OWNER_KEY = 'browserDataOwner'

const currentUser = (): string | null => {
	const user = new URLSearchParams(document.cookie.split('; ').join('&')).get(
		'user_id',
	)
	return user && user !== 'Guest' ? user : null
}

export const clearIfOwnerChanged = async (): Promise<void> => {
	const user = currentUser()
	let owner: string | null = null
	try {
		owner = localStorage.getItem(OWNER_KEY)
	} catch {}
	if (owner && owner !== user) await clearBrowserData()
	if (user && owner !== user) {
		try {
			localStorage.setItem(OWNER_KEY, user)
		} catch {}
	}
}
