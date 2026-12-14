import { EmptyState } from '@sand/ui'

export function OfficeNote({ text }: { text: string }) {
  return (
    <div style={{ padding: 16 }}>
      <EmptyState title={text} />
    </div>
  )
}
