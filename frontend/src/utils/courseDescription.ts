import { markdownLinks } from '@/utils/markdownLinks'

// Longer than this, a description would push the programme off the screen:
// it stays under it, as it was (learning-services#1007).
export const SHORT_DESCRIPTION = 600

const BLOCK = /<(p|div|ul|ol|li|h[1-6]|br|table|blockquote|pre)\b/i

export const plainText = (html: string): string =>
	html
		.replace(/<[^>]*>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()

/**
 * A course description as HTML. A release sends plain text with blank lines
 * between paragraphs, and shown as HTML it ran together into one
 * (learning-services#1007); a description with markup of its own is left as is.
 * The result still goes through the page's sanitizer.
 */
export function descriptionHtml(description: string): string {
	const html = BLOCK.test(description)
		? description
		: description
				.split(/\n\s*\n/)
				.map((paragraph) => paragraph.trim())
				.filter(Boolean)
				.map((paragraph) => `<p>${paragraph}</p>`)
				.join('')
	return markdownLinks(html)
}

export const isShortDescription = (description: string): boolean =>
	plainText(description).length <= SHORT_DESCRIPTION
