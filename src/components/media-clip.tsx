import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import { PlayGlyph } from '@/components/gallery/media-marks'
import { MediaBox } from '@/components/media-image'
import { Button } from '@/components/ui/button'
import type { ItemFile } from '@/lib/items/model'
import { whenIdle } from '@/lib/when-idle'

/** How much of a clip must show for it to play. */
const IN_VIEW = 0.1

/** In seconds. Safari shows no frame of a paused clip still at its start. */
const FIRST_FRAME = 0.001

/** In milliseconds, how often a clip in view is checked for new frames. */
const CHECK_EVERY = 1000

/** Checks in a row without a new frame that make a clip frozen. */
const FROZEN_CHECKS = 3

/** Checks a clip has to play through for its past failures to be forgotten. */
const STEADY_CHECKS = 10

/** How many times in a row a clip is made to play again on its own. */
const MAX_RETRIES = 2

/**
 * Plays the clip at `url` in `video` while it is in view and pauses it when it
 * leaves, once the page has loaded. With reduced motion, or where the browser
 * won't let it play, it only shows its first frame; turning reduced motion on
 * takes it back there.
 *
 * Safari often stops drawing a clip told to play during a seek, though it says
 * it plays and its time moves on. So no seek runs when a clip is told to play,
 * and one that still freezes starts over. So does playing after a pause nobody
 * asked for. Both are tried a few times in a row; then the clip waits.
 *
 * `onWaiting` tells whether the clip is waiting for the viewer to play it: it
 * can't play on its own, or they paused it. One that is about to play, or out
 * of view, is not. `toggle` does what the viewer asks for: it plays a clip that
 * waits, also with reduced motion, and any other stays paused until the next
 * `toggle`. `stop` ends all this.
 */
function playInView(
  video: HTMLVideoElement,
  url: string,
  onWaiting: (waiting: boolean) => void,
) {
  // Followed here and not in React: a change must not forget who paused it.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  // Older browsers can't tell, so there no clip counts as frozen.
  const tellsFrames = typeof video.requestVideoFrameCallback === 'function'
  let inView = false
  let waiting = false
  /** What the viewer last asked for. To play lasts until it leaves the view. */
  let asked: 'pause' | 'play' | null = null
  let retries = 0
  let steadyChecks = 0
  let stillChecks = 0
  let frameRequest = 0
  let timer = 0

  function setWaiting(next: boolean) {
    waiting = next
    onWaiting(next)
  }

  function shouldPlay() {
    return (
      inView &&
      !document.hidden &&
      asked !== 'pause' &&
      (asked === 'play' || !reducedMotion.matches)
    )
  }

  function showFirstFrame() {
    // Without metadata it would be a start time, and so a seek while it loads.
    if (
      waiting &&
      video.paused &&
      video.currentTime === 0 &&
      video.readyState >= HTMLMediaElement.HAVE_METADATA
    ) {
      video.currentTime = FIRST_FRAME
    }
  }

  function waitForViewer() {
    // Enough to show its first frame.
    video.preload = 'metadata'
    setWaiting(true)
    showFirstFrame()
  }

  /** Takes the clip back to its start as new: no seek, no freeze, paused. */
  function startOver() {
    video.src = url
    // It has that `src` already, so setting it may not load the clip again.
    video.load()
    // Loading should pause it, but `play` and `waitForViewer` count on it.
    video.pause()
  }

  async function play() {
    if (video.seeking) {
      // Waiting for the seek to end would lose the viewer's tap, without which
      // the browser may refuse to play.
      startOver()
    }
    try {
      await video.play()
    } catch (error) {
      // Phones refuse in low power mode. Leaving mid-load aborts it too, but
      // then there is nothing to show.
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        waitForViewer()
      }
    }
  }

  function retry() {
    steadyChecks = 0
    stillChecks = 0
    if (retries < MAX_RETRIES) {
      retries += 1
      play()
    } else {
      waitForViewer()
    }
  }

  /** Brings the clip to what it should be doing, with its retries back. */
  function update() {
    retries = 0
    stillChecks = 0
    if (!inView) {
      video.pause()
    } else if (video.paused && !document.hidden) {
      if (shouldPlay()) {
        play()
      } else {
        waitForViewer()
      }
    }
  }

  function check() {
    if (
      document.hidden ||
      video.paused ||
      video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
    ) {
      stillChecks = 0
      return
    }
    steadyChecks += 1
    stillChecks += tellsFrames ? 1 : 0
    if (stillChecks >= FROZEN_CHECKS) {
      // Pausing and playing again would leave it frozen.
      startOver()
      retry()
    } else if (steadyChecks >= STEADY_CHECKS) {
      retries = 0
    }
  }

  function onFrame() {
    stillChecks = 0
    frameRequest = video.requestVideoFrameCallback(onFrame)
  }

  function onMotionChange() {
    if (reducedMotion.matches && asked !== 'pause') {
      asked = null
      video.pause()
      if (video.currentTime > FIRST_FRAME) {
        video.currentTime = FIRST_FRAME
      }
    }
    update()
  }

  function onPause() {
    // Nobody asked for this one: browsers pause clips on their own too.
    if (video.paused && shouldPlay()) {
      retry()
    }
  }

  function onPlay() {
    // It comes late: the viewer may have paused the clip meanwhile.
    if (!video.paused) {
      setWaiting(false)
    }
  }

  function toggle() {
    if (waiting) {
      asked = 'play'
      retries = 0
      play()
    } else {
      asked = 'pause'
      video.pause()
      waitForViewer()
    }
  }

  const observer = new IntersectionObserver(
    entries => {
      inView = entries.at(-1)?.isIntersecting ?? false
      window.clearInterval(timer)
      if (inView) {
        timer = window.setInterval(check, CHECK_EVERY)
      } else if (asked === 'play') {
        asked = null
      }
      update()
    },
    { threshold: IN_VIEW },
  )
  const cancelStart = whenIdle(() => observer.observe(video))
  if (tellsFrames) {
    frameRequest = video.requestVideoFrameCallback(onFrame)
  }
  video.addEventListener('loadedmetadata', showFirstFrame)
  video.addEventListener('pause', onPause)
  video.addEventListener('play', onPlay)
  document.addEventListener('visibilitychange', update)
  reducedMotion.addEventListener('change', onMotionChange)
  function stop() {
    cancelStart()
    observer.disconnect()
    window.clearInterval(timer)
    if (tellsFrames) {
      video.cancelVideoFrameCallback(frameRequest)
    }
    video.removeEventListener('loadedmetadata', showFirstFrame)
    video.removeEventListener('pause', onPause)
    video.removeEventListener('play', onPlay)
    document.removeEventListener('visibilitychange', update)
    reducedMotion.removeEventListener('change', onMotionChange)
  }
  return { stop, toggle }
}

/**
 * One of an item's clips: muted, looped, and playing only while it is in view.
 * People who prefer reduced motion get its first frame. With a `label`, a tap
 * pauses it and another plays it, and a play icon shows while it waits for one.
 *
 * Nothing of it downloads until the page has loaded, so clips never compete
 * with the images of the first screen. Until then its box is plain grey, with
 * the size of the clip in the same variables as `MediaImage`.
 */
export function MediaClip({
  boxClassName,
  className,
  clip,
  label,
}: {
  /** The box around the clip. */
  boxClassName?: string
  className?: string
  clip: ItemFile
  /** Names the clip and its control. Without it, what is around it does both. */
  label?: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  const playback = useRef<ReturnType<typeof playInView> | null>(null)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (!video.current) {
      return
    }
    const current = playInView(video.current, clip.url, setWaiting)
    playback.current = current
    return () => {
      current.stop()
      setWaiting(false)
    }
  }, [clip.url])
  return (
    <MediaBox className={boxClassName} file={clip}>
      <video
        // Its control, or what is around it, speaks for it.
        aria-hidden
        className={cn('block', className)}
        height={clip.height ?? undefined}
        loop
        muted
        playsInline
        preload='none'
        ref={video}
        src={clip.url}
        width={clip.width ?? undefined}
      />
      {label === undefined ? null : (
        <Button
          aria-label={`${waiting ? 'Play' : 'Pause'} ${label}`}
          className='absolute inset-0 size-full'
          onClick={() => playback.current?.toggle()}
          variant='overlay'
        >
          {waiting ? <PlayGlyph /> : null}
        </Button>
      )}
    </MediaBox>
  )
}
