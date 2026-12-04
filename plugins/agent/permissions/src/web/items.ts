const ITEMS = {
  deadline: { id: 'question-deadline', label: 'Question deadline', keywords: ['timeout', 'deny', 'unanswered', 'minutes'] },
  bots: { id: 'bot-permissions', label: 'Bot permissions', keywords: ['bots', 'mode', 'ask', 'auto'] },
  rules: { id: 'saved-rules', label: 'Saved rules', keywords: ['always allow', 'rules'] },
  decisions: { id: 'recent-decisions', label: 'Recent decisions', keywords: ['log', 'history', 'allowed', 'denied'] },
}

const permissionItems = Object.values(ITEMS)

export { ITEMS, permissionItems }
