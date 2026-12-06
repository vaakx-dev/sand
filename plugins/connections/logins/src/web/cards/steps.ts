import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'

function loginStep({ field }: ToolViews, nameOf: (login: string) => string | undefined): ToolRenderer {
  const loginOf = (tool: ToolView) => nameOf(field(tool.call.input, 'login')) ?? 'a saved login'

  const label = (tool: ToolView) => {
    const action = field(tool.call.input, 'action')
    switch (action) {
      case 'fill':
        return `sign in with ${loginOf(tool)}`
      case 'code':
        return `sign-in code for ${loginOf(tool)}`
      case 'request_secret':
        return ['ask for', field(tool.call.input, 'title')].filter(Boolean).join(' ')
      case 'list':
        return 'list saved logins'
      default: {
        const target = field(tool.call.input, 'title') || nameOf(field(tool.call.input, 'login')) || field(tool.call.input, 'login')
        return [action, target].filter(Boolean).join(' ')
      }
    }
  }

  return {
    icon: 'key',
    verb: 'Login',
    activeVerb: 'Login',
    label,
  }
}

export { loginStep }
