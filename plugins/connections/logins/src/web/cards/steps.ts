import type { ToolRenderer, ToolView, ToolViews } from '@sand/transcript/contract'

function renderer(label: (tool: ToolView) => string): ToolRenderer {
  return {
    icon: 'key',
    verb: 'Login',
    activeVerb: 'Login',
    label,
  }
}

function loginSteps({ field }: ToolViews, nameOf: (login: string) => string | undefined) {
  const loginOf = (tool: ToolView) => nameOf(field(tool.call.input, 'login')) ?? 'a saved login'
  return {
    login_fill: renderer(tool => `sign in with ${loginOf(tool)}`),
    login_code: renderer(tool => `sign-in code for ${loginOf(tool)}`),
    login_request_secret: renderer(tool => ['ask for', field(tool.call.input, 'title')].filter(Boolean).join(' ')),
  }
}

export { loginSteps }
