/** The app's path on the site, `lms` unless the site says otherwise. */
export function getLmsBasePath(): string

/** A path of the app on the site: `/lms/…`. */
export function getLmsRoute(path?: string): string
