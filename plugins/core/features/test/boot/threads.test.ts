import { combinations } from './boot'

combinations([
  ['the kernel alone', [], [], []],
  ['Threads alone', ['threads'], [], ['sessions', 'turns', 'llm', 'tools', 'schedules', 'htmlPages']],
  ['Threads with coding', ['threads', 'git'], [], ['sessions', 'turns', 'llm', 'tools', 'schedules', 'gitRepo', 'gitRunner', 'htmlPages']],
])
