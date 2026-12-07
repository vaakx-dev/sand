import { forwardImages } from './images'
import { forwardKeys } from './keys'
import { forwardLinks } from './links'
import { relayScroll } from './scroll'
import { reportSize } from './size'
import { relaySwipes } from './swipe'
import { followTheme } from './theme'
import { relayZoom } from './zoom'

if (window.parent !== window) {
  followTheme()
  forwardImages()
  forwardKeys()
  forwardLinks()
  relayScroll()
  reportSize()
  relaySwipes()
  relayZoom()
}
