import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
  clipState,
  loop,
  seedGallery,
  verifyPlayback,
} from './support/item-gallery'
import { ownedTest } from './support/owned'

const pageVideo = 'main video'

// Withhold the watchdog's frame notifications while the real media clock
// keeps running. For a transient freeze, deliver frames again after a reload.
function freezeFrames(browser: Browser, recoverOnReload: boolean) {
  return browser.evaluate(
    ([selector, transient]) => {
      const clip = document.querySelector<HTMLVideoElement>(selector)
      if (!clip) {
        throw new Error('Missing clip')
      }
      const requestFrame = clip.requestVideoFrameCallback.bind(clip)
      let frozen = true
      clip.requestVideoFrameCallback = callback =>
        requestFrame((now, frame) => {
          if (frozen) {
            clip.requestVideoFrameCallback(callback)
          } else {
            callback(now, frame)
          }
        })
      clip.addEventListener(
        'emptied',
        () => {
          clip.dataset.reloaded = 'true'
          if (transient) {
            frozen = false
          }
        },
        { once: true },
      )
      clip.parentElement?.addEventListener(
        'click',
        () => {
          frozen = false
        },
        { capture: true, once: true },
      )
      return null
    },
    [pageVideo, recoverOnReload] as const,
  )
}

async function expectDrawingFrames(browser: Browser) {
  const frames = () =>
    browser.evaluate(
      selector =>
        document
          .querySelector<HTMLVideoElement>(selector)
          ?.getVideoPlaybackQuality().totalVideoFrames ?? 0,
      pageVideo,
    )
  const before = await frames()
  await expect.poll(frames).toBeGreaterThan(before)
}

describe('Clip freeze recovery', { session: 'owner' }, () => {
  ownedTest(
    'A clip resumes after a browser pause',
    async ({ app, browser, ownedPaths }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Browser pause', [
        loop,
      ])
      await app.open(path)
      await verifyPlayback(browser, pageVideo)

      const paused = await browser.evaluate(selector => {
        const clip = document.querySelector<HTMLVideoElement>(selector)
        if (!clip) {
          throw new Error('Missing clip')
        }
        clip.pause()
        return clip.paused
      }, pageVideo)

      expect(paused).toBe(true)
      await verifyPlayback(browser, pageVideo)
      await expectDrawingFrames(browser)
    },
  )

  ownedTest(
    'An autoplaying clip starts without a fragment or an active seek',
    async ({ app, browser, ownedPaths }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Autoplay start',
        [loop],
      )
      await browser.addInitScript(() => {
        const { play } = HTMLMediaElement.prototype
        HTMLMediaElement.prototype.play = function () {
          this.dataset.startedWhileSeeking ??= String(this.seeking)
          this.dataset.startFragment ??= new URL(this.src).hash
          return play.call(this)
        }
      })

      await app.open(path)

      await verifyPlayback(browser, pageVideo)
      const clip = browser.locator(pageVideo)
      await expect(clip).toHaveAttribute('data-started-while-seeking', 'false')
      await expect(clip).toHaveAttribute('data-start-fragment', '')
    },
  )

  ownedTest(
    'A clip with no new frames reloads and resumes on its own',
    async ({ app, browser, ownedPaths }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Transient freeze',
        [loop],
      )
      await app.open(path)
      await verifyPlayback(browser, pageVideo)

      await freezeFrames(browser, true)

      await expect(browser.locator(pageVideo)).toHaveAttribute(
        'data-reloaded',
        'true',
        { timeout: 8000 },
      )
      await verifyPlayback(browser, pageVideo)
      await expectDrawingFrames(browser)
    },
  )

  ownedTest(
    'A clip that keeps freezing shows a play icon and plays after one tap',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Persistent freeze',
        [loop],
      )
      await app.open(path)
      await verifyPlayback(browser, pageVideo)
      await freezeFrames(browser, false)
      const play = screen.getByRole('button', 'Play Persistent freeze')

      await expect(play).toBeVisible({ timeout: 20_000 })
      await expect
        .poll(() => clipState(browser, pageVideo))
        .toMatchObject({
          paused: true,
          playIcon: true,
        })
      await play.tap()

      await verifyPlayback(browser, pageVideo)
      await expectDrawingFrames(browser)
    },
  )
})
