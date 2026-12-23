import { expect, test } from 'vitest'
import { replyChoices } from './reply-choices'

test('recognizes a closing choice list, ignoring fenced examples', () => {
  expect(replyChoices('~~~\n1. code\n~~~\n请选择：\n**A.** 快速\nB、完整')).toEqual({ question: '请选择：', options: ['快速', '完整'] })
  expect(replyChoices('Which?\n(1) Red\n(2) Blue')?.options).toEqual(['Red', 'Blue'])
})

test.each(['Steps:\n1. a\n2. b', 'Which?\n1. a', 'Which?\n1. a\n3. b', 'Which?\n1. a\nB. b',
  'Which?\n~~~\n1. a\n2. b\n~~~', 'Which?\n1. a\n2. b\nDone',
  'Which?\n1.a\n2.b\n3.c\n4.d\n5.e\n6.f\n7.g\n8.h\n9.i'])('ignores %s', text => {
  expect(replyChoices(text)).toBeNull()
})
