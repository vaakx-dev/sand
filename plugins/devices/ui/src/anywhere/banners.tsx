import { reactView } from '@sand/device-screen/web'
import { Banner, Button } from '@sand/ui'

export const offerView = (open: () => void, dismiss: () => void) =>
  reactView(
    <Banner
      tone="info"
      title="Use this phone from anywhere"
      action={
        <Button size="sm" variant="primary" onClick={open}>
          Set up
        </Button>
      }
      onDismiss={dismiss}
    >
      Right now it only works on your home wifi.
    </Banner>,
  )

export const doneView = (done: () => void) =>
  reactView(
    <Banner tone="success" title="This phone works anywhere now" onDismiss={done}>
      Add this page to your home screen and open sand from there.
    </Banner>,
  )
