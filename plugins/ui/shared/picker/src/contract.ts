import { service } from 'drydock'

export interface Picker {
  input(title: string, value?: string): Promise<string | undefined>
}

export const picker = service<Picker>('picker')
