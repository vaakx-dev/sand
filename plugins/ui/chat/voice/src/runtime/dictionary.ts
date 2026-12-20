import type { Ledger } from '@sand/ledger/contract'
import type { DictionaryAction, DictionaryEntry } from '../contract'
import { correction } from '../words'

function dictionary(ledger: Ledger) {
  ledger.migrate('voice', [[
    'create table voice_words (source text primary key collate nocase, term text not null, count integer not null)',
  ]])
  const list = ledger.db.query<DictionaryEntry, []>('select source, term, count from voice_words order by count desc, rowid desc')
  const remove = ledger.db.query('delete from voice_words where source = ?')
  const save = ledger.db.query('insert or replace into voice_words values (?, ?, 0)')
  const learn = ledger.db.query(`insert into voice_words values (?, ?, 1) on conflict(source) do update set
    count = case when term = excluded.term then count + 1 else 1 end, term = excluded.term where count > 0`)
  let entries = list.all()
  function change(input: DictionaryAction) {
    if (input.action === 'list') return entries
    ledger.tx(() => {
      switch (input.action) {
        case 'delete':
          return remove.run(input.source)
        case 'save':
          if (input.previous) remove.run(input.previous)
          return save.run(input.source, input.term)
        case 'learn': {
          const edit = correction(input.source, input.term)
          if (edit) learn.run(edit.source, edit.term)
        }
      }
    })
    entries = list.all()
    return entries
  }
  const active = () => entries.filter(entry => entry.count === 0 || entry.count >= 2)
  return { change, active }
}

export { dictionary }
