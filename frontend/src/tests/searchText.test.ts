import { describe, expect, it } from 'vitest'
import { searchExcerpt, searchText } from '@/utils/searchText'

const excerpt = (text: string, query: string) =>
	searchExcerpt(text, searchText(query))

describe('searchText', () => {
	it('folds the case, «ё» and the spaces', () => {
		expect(searchText('  Ещё\n\n ОТЧЁТ\t')).toBe('еще отчет')
		// «ё» of two characters, as a Mac writes it.
		expect(searchText('отче\u0308т')).toBe('отчет')
		expect(searchText(' \n ')).toBe('')
	})
})

describe('searchExcerpt', () => {
	it('gives a short text whole, on one line, as it is written', () => {
		expect(excerpt('  Еженедельный\n\nОТЧЁТ ', 'отчет')).toBe(
			'Еженедельный ОТЧЁТ'
		)
	})

	it('is null when the text is not there, or nothing is looked for', () => {
		expect(excerpt('Отчёт', 'смета')).toBeNull()
		expect(excerpt('Отчёт', ' ')).toBeNull()
		expect(excerpt('', 'отчет')).toBeNull()
	})

	it('cuts a long text at words on both sides of the match', () => {
		const words = (n: number) => Array(n).fill('слово').join(' ')
		expect(excerpt(`${words(20)} отчёт ${words(20)}`, 'отчет')).toBe(
			`…${words(5)} отчёт ${words(13)}…`
		)
		expect(excerpt(`отчёт ${words(20)}`, 'отчет')).toBe(`отчёт ${words(13)}…`)
		expect(excerpt(`${words(20)} отчёт`, 'отчет')).toBe(`…${words(5)} отчёт`)
	})

	it('keeps its place past what folding makes shorter or longer', () => {
		// Runs of spaces and two-character «ё» shrink, «İ» grows.
		const before = `${'  \n'.repeat(30)}${'е\u0308 '.repeat(40)}${'İ '.repeat(
			40
		)}`
		const got = excerpt(`${before}годовой отчёт готов`, 'ОТЧЕТ')!
		expect(got).toMatch(/^…(İ )+годовой отчёт готов$/)
		expect(excerpt('İİİ отчёт', 'отчет')).toBe('İİİ отчёт')
		expect(excerpt('a   b', 'a b')).toBe('a b')
	})

	it('cuts a word with no end in reach, and no character in two', () => {
		const link = `https://example.com/${'a'.repeat(200)}`
		const got = excerpt(`${link}отчёт${'b'.repeat(200)}`, 'отчет')!
		expect(got).toBe(`…${'a'.repeat(30)}отчёт${'b'.repeat(80)}…`)
		const faces = excerpt(
			`a${'😀'.repeat(50)}отчёт${'😀'.repeat(50)}b`,
			'отчет'
		)!
		expect(faces.isWellFormed()).toBe(true)
		expect(
			excerpt(`${'😀'.repeat(50)}xотчётx${'😀'.repeat(50)}`, 'отчет')!
		).toMatch(/^…(😀)+xотчётx(😀)+…$/u)
	})
})
