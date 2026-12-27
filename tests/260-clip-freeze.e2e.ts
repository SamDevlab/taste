import type { Browser } from '@e2e-dev/web'
import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
  clipState,
  seedGallery,
  selected,
  verifyPlayback,
  wideClip,
} from './support/item-gallery'
import { ownedTest } from './support/owned'

const pageVideo = 'main video'
const loop = { ...wideClip, height: 180, width: 320 }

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
    'A clip the viewer paused stays paused when it comes back into view',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery({ app, ownedPaths }, 'Viewer pause', [
        wideClip,
        wideClip,
      ])
      await app.open(path)
      const files = screen.getByRole('region', 'Files')
      const firstSlide = files.getByRole('group', '1 of 2')
      const firstVideo = 'main [aria-label="1 of 2"] video'
      await verifyPlayback(browser, firstVideo)

      await firstSlide.getByRole('button', 'Pause Viewer pause').tap()
      await files.getByRole('button', 'Next slide').tap()
      await selected(files, 2)
      await verifyPlayback(browser, 'main [aria-label="2 of 2"] video')
      await files.getByRole('button', 'Previous slide').tap()

      await selected(files, 1)
      await expect(
        firstSlide.getByRole('button', 'Play Viewer pause'),
      ).toBeVisible()
      await expect
        .poll(() => clipState(browser, firstVideo))
        .toMatchObject({
          paused: true,
          playIcon: true,
        })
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

  ownedTest(
    'A waiting clip shows its first frame and plays after one tap',
    async ({ app, browser, ownedPaths, screen }) => {
      const { path } = await seedGallery(
        { app, ownedPaths },
        'Reduced motion',
        [loop],
      )
      await browser.emulateMedia({ reducedMotion: 'reduce' })
      await app.open(path)
      await expect
        .poll(() => clipState(browser, pageVideo))
        .toMatchObject({
          firstFrame: true,
          paused: true,
          playIcon: true,
          reducedMotion: true,
        })

      await screen.getByRole('button', 'Play Reduced motion').tap()

      await verifyPlayback(browser, pageVideo)
    },
  )
})
