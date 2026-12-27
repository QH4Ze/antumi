import { expect, it } from 'vitest'
import { commentText } from './pull-request-comment-text'

it('leaves out the HTML a review program dresses its comment in', () => {
  expect(commentText('<a href=""><img alt="P2" src="https://x.test/p2.svg?v=9" align="top"></a> **Two budgets**\n\nIt breaks.')).toBe('**Two budgets**\n\nIt breaks.')
  expect(commentText('<!-- summary -->\n\n<h2>Findings</h2>\n\n\n\n1.&nbsp;One<br/>\n<!-- cut off')).toBe('Findings\n\n1. One')
  expect(commentText('<img src="x">')).toBe('')
})

it('keeps code, and what only looks like a tag', () => {
  expect(commentText('Return `<div>` here, not Array<string> or a < b > c')).toBe('Return `<div>` here, not Array<string> or a < b > c')
  expect(commentText('```html\n<p>hi</p>\n```\n<p>said</p>')).toBe('```html\n<p>hi</p>\n```\nsaid')
})
