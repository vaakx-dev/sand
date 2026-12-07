import { runCommand } from '@sand/process-tree'

const exec = async (command: string[]) => {
  const { code, stdout, stderr } = await runCommand(command)
  return { ok: code === 0, output: `${stdout}${stderr}`.trim() }
}

export const succeeds = async (command: string[]) => (await exec(command)).ok

export const mustRun = async (command: string[]) => {
  const { ok, output } = await exec(command)
  if (!ok) throw new Error(`${command.join(' ')} failed${output ? `: ${output}` : ''}`)
}
