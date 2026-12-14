import { reactView, Watch } from '@sand/web-client/web/contract'
import { row, type RowMaker } from './row'

export const noticeRow: RowMaker<'notice'> = (item, { kit: { errorText, markerLine } }) =>
  row(`notice:${item.key}`, item, data => {
    const text = () => data.get().text
    if (item.tone === 'error') return markerLine({ icon: 'alert', tone: 'danger' }, errorText(text))
    return markerLine(
      {},
      reactView(
        <Watch source={text}>
          {value => (
            <span className="min-w-0 truncate" title={value}>
              {value}
            </span>
          )}
        </Watch>,
      ),
    )
  })
