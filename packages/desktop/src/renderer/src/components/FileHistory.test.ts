import { historyField, redo, undo } from '@codemirror/commands'
import { Compartment, EditorState, type Transaction } from '@codemirror/state'
import { expect, it } from 'vitest'
import { fileHistory } from './FileSource'

it('restores undo on a fresh editor without retaining the old view', () => {
  const base = 'original'
  const edited = EditorState.create({ doc: base, extensions: fileHistory() })
    .update({ changes: { from: 0, insert: 'new ' } }).state
  const draft = { text: edited.sliceDoc(), base, mtimeMs: null, history: edited.field(historyField) }
  let state = EditorState.create({ doc: draft.text, extensions: fileHistory(draft) })
  const dispatch = (tr: Transaction) => { state = tr.state }
  expect(undo({ state, dispatch })).toBe(true)
  expect(state.sliceDoc()).toBe(base)
  expect(redo({ state, dispatch })).toBe(true)
  expect(state.sliceDoc()).toBe(draft.text)
})

it('keeps later edits undoable when an editor setting changes', () => {
  const base = 'original'
  const edited = EditorState.create({ doc: base, extensions: fileHistory() })
    .update({ changes: { from: 0, insert: 'new ' } }).state
  const setting = new Compartment()
  let state = EditorState.create({
    doc: edited.sliceDoc(),
    extensions: [fileHistory({ text: edited.sliceDoc(), base, mtimeMs: null, history: edited.field(historyField) }), setting.of([])]
  })
  const dispatch = (tr: Transaction) => { state = tr.state }
  dispatch(state.update({ changes: { from: 0, insert: 'very ' } }))
  dispatch(state.update({ effects: setting.reconfigure(EditorState.tabSize.of(8)) }))
  while (undo({ state, dispatch }));
  expect(state.sliceDoc()).toBe(base)
})
