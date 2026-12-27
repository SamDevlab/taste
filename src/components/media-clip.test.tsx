import { act, fireEvent, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { MediaClip } from '@/components/media-clip'
import type { ItemFile } from '@/lib/items/model'
import { elementOf } from '@/test/dom'
import { stubPlayback } from '@/test/playback'
import { renderWithRouter } from '@/test/router'
import { DESKTOP_WIDTH, setViewport } from '@/test/viewport'

const clip: ItemFile = {
  height: 720,
  kind: 'video',
  url: '/media/k/clip',
  width: 960,
}
const LABELED = { label: 'Walkthrough' }
const theClip = () =>
  elementOf(HTMLVideoElement, document.querySelector('video'))
const toggle = (action: 'Pause' | 'Play') =>
  screen.getByRole('button', { name: `${action} Walkthrough` })
const playIcon = () => document.querySelector('svg')

let draw: ReturnType<typeof stubPlayback>['draw']
let freeze: ReturnType<typeof stubPlayback>['freeze']
let hold: ReturnType<typeof stubPlayback>['hold']
let load: ReturnType<typeof stubPlayback>['load']
let seeked: ReturnType<typeof stubPlayback>['seeked']
let show: ReturnType<typeof stubPlayback>['show']
beforeEach(() => {
  ;({ draw, freeze, hold, load, seeked, show } = stubPlayback())
})

/** Lets time pass for the clip; `loads: false` keeps it without data. */
function pass(seconds: number, { loads = true } = {}) {
  for (let step = 0; step < seconds * 4; step += 1) {
    if (loads && theClip().readyState === 0) {
      load(theClip())
    }
    draw(theClip())
    act(() => vi.advanceTimersByTime(250))
  }
}

/** Renders the clip in view, with time in the test's hands. */
async function renderInView(props: { label?: string } = LABELED) {
  await renderWithRouter(<MediaClip clip={clip} {...props} />)
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  show(theClip())
}

/** Returns what plays the clip until it draws its frame at a given time. */
function followFrames() {
  let drawnAt = -1
  theClip().requestVideoFrameCallback(function follow(_now, { mediaTime }) {
    drawnAt = mediaTime
    theClip().requestVideoFrameCallback(follow)
  })
  return (time: number) => {
    for (let step = 0; step < 60 && drawnAt !== time; step += 1) {
      pass(0.25)
    }
    expect(drawnAt).toBe(time)
  }
}

const starts = () =>
  vi.mocked(window.HTMLMediaElement.prototype.play).mock.calls.length

function hidePage() {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  onTestFinished(() => hidden.mockRestore())
  fireEvent(document, new Event('visibilitychange'))
  return () => {
    hidden.mockRestore()
    fireEvent(document, new Event('visibilitychange'))
  }
}

const reduceMotion = (reducedMotion: boolean) =>
  act(() => setViewport(DESKTOP_WIDTH, { reducedMotion }))

const render = () =>
  renderWithRouter(<MediaClip clip={clip} label='Walkthrough' />)

it('asks for nothing in the HTML, where a hidden layout may repeat it', () => {
  const html = document.createElement('div')
  html.innerHTML = renderToString(<MediaClip clip={clip} label='Walkthrough' />)
  const video = elementOf(HTMLVideoElement, html.querySelector('video'))
  expect(video.preload).toBe('none')
  expect(video.autoplay).toBe(false)
  expect(video.controls).toBe(false)
  expect(video.loop).toBe(true)
  expect(video.hasAttribute('muted')).toBe(true)
  expect(video.hasAttribute('playsinline')).toBe(true)
  expect(video.parentElement?.style.getPropertyValue('--image-ratio')).toBe(
    String(960 / 720),
  )
})

it('waits for the page to load before it plays', async () => {
  const waiting: (() => void)[] = []
  vi.stubGlobal('requestIdleCallback', (task: () => void) => waiting.push(task))
  await render()
  show(theClip())
  expect(theClip().paused).toBe(true)
  act(() => {
    for (const task of waiting) {
      task()
    }
  })
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('plays muted while it is in view only', async () => {
  await render()
  expect(theClip().paused).toBe(true)
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(theClip().muted).toBe(true)
  show(theClip(), false)
  expect(theClip().paused).toBe(true)
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('has nothing over it while it plays, and a play icon once paused', async () => {
  await render()
  expect(playIcon()).toBeNull()
  show(theClip())
  expect(theClip().controls).toBe(false)
  expect(playIcon()).toBeNull()
  fireEvent.click(toggle('Pause'))
  expect(theClip().paused).toBe(true)
  expect(playIcon()?.getAttribute('aria-hidden')).toBe('true')
  // The mark of videos on other sites means something else.
  expect(document.querySelector('[data-play-mark]')).toBeNull()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
  expect(toggle('Pause')).toBeTruthy()
})

it('shows no play icon when it pauses out of view', async () => {
  await render()
  show(theClip())
  show(theClip(), false)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeNull()
})

it('is no control where what is around it names it', async () => {
  await renderWithRouter(<MediaClip clip={clip} />)
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  show(theClip())
  expect(screen.queryByRole('button')).toBeNull()
  expect(playIcon()).toBeNull()
})

it('does not start once the viewer pauses it before it loads', async () => {
  await render()
  fireEvent.click(toggle('Pause'))
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().preload).toBe('metadata')
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
})

it('stays paused once the viewer pauses it, until they play it again', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  show(theClip(), false)
  show(theClip())
  expect(theClip().paused).toBe(true)
  fireEvent.click(toggle('Play'))
  show(theClip(), false)
  show(theClip())
  expect(theClip().paused).toBe(false)
})

it('plays again after the phone pauses it in the background', async () => {
  await render()
  show(theClip())
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  theClip().pause()
  hidden.mockRestore()
  fireEvent(document, new Event('visibilitychange'))
  expect(theClip().paused).toBe(false)
})

it('stays on its first frame with reduced motion', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  expect(theClip().preload).toBe('none')
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().preload).toBe('metadata')
  expect(toggle('Play').contains(playIcon())).toBe(true)
})

it('goes back to its first frame when reduced motion turns on, and plays again when it turns off', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  reduceMotion(true)
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().currentTime).toBeLessThan(0.01)
  expect(playIcon()).toBeTruthy()
  reduceMotion(false)
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('goes back to its first frame out of view too', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  show(theClip(), false)
  reduceMotion(true)
  expect(theClip().currentTime).toBeLessThan(0.01)
})

it('lets the viewer play it with reduced motion', async () => {
  await render()
  show(theClip())
  reduceMotion(true)
  fireEvent.click(toggle('Play'))
  theClip().currentTime = 1
  fireEvent(document, new Event('visibilitychange'))
  show(theClip())
  expect(theClip().paused).toBe(false)
  expect(theClip().currentTime).toBe(1)
  expect(playIcon()).toBeNull()
})

it('leaves a clip the viewer paused where it is when reduced motion changes', async () => {
  await render()
  show(theClip())
  theClip().currentTime = 1
  fireEvent.click(toggle('Pause'))
  reduceMotion(true)
  show(theClip())
  reduceMotion(false)
  show(theClip())
  expect(theClip().paused).toBe(true)
  expect(theClip().currentTime).toBe(1)
})

it('shows its first frame where the browser refuses to play it, until a tap', async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException('Low power mode', 'NotAllowedError'),
  )
  await render()
  show(theClip())
  await act(() => Promise.resolve())
  expect(theClip().preload).toBe('metadata')
  load(theClip())
  expect(theClip().currentTime).toBe(0.001)
  expect(playIcon()).toBeTruthy()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('starts on its own with no start time to seek to', async () => {
  await render()
  show(theClip())
  load(theClip())
  expect(theClip().getAttribute('src')).toBe('/media/k/clip')
  expect(theClip().seeking).toBe(false)
  expect(draw(theClip())).toBe(true)
})

it('seeks to its first frame while it waits, which Safari needs to show it', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  // Asked for earlier, it would become a start time.
  expect(theClip().currentTime).toBe(0)
  load(theClip())
  expect(theClip().currentTime).toBe(0.001)
  expect(theClip().paused).toBe(true)
})

it('shows its first frame when it had its data before it had to wait', async () => {
  await render()
  show(theClip())
  show(theClip(), false)
  load(theClip())
  expect(theClip().currentTime).toBe(0)
  reduceMotion(true)
  show(theClip())
  expect(theClip().currentTime).toBe(0.001)
})

it('plays at once on a tap, also in the middle of that seek', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  load(theClip())
  expect(theClip().seeking).toBe(true)
  // No wait in between: the browser may refuse to play after one.
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  load(theClip())
  expect(draw(theClip())).toBe(true)
})

it('keeps the frame on screen when a tap comes after that seek', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await render()
  show(theClip())
  load(theClip())
  seeked(theClip())
  fireEvent.click(toggle('Play'))
  expect(theClip().readyState).toBeGreaterThan(0)
  expect(draw(theClip())).toBe(true)
})

it('plays without a freeze when reduced motion turns off during that seek', async () => {
  await render()
  show(theClip())
  load(theClip())
  theClip().currentTime = 1
  seeked(theClip())
  reduceMotion(true)
  expect(theClip().seeking).toBe(true)
  reduceMotion(false)
  load(theClip())
  expect(theClip().paused).toBe(false)
  expect(draw(theClip())).toBe(true)
})

it('recovers on its own when it says it plays but draws nothing', async () => {
  freeze(1)
  await renderInView()
  pass(5)
  expect(draw(theClip())).toBe(true)
  expect(theClip().paused).toBe(false)
  expect(theClip().getAttribute('src')).toBe('/media/k/clip')
  expect(playIcon()).toBeNull()
})

it('takes no pause event of its own fresh start for one of the browser', async () => {
  freeze(Number.POSITIVE_INFINITY)
  await renderInView()
  pass(3.5)
  expect(starts()).toBe(2)
  // Browsers tell about a pause a moment later, when it plays again.
  fireEvent.pause(theClip())
  expect(starts()).toBe(2)
  expect(theClip().paused).toBe(false)
  pass(20)
  const tries = starts()
  // The first start and two retries: that event used up none of them.
  expect(tries).toBe(3)
  fireEvent.pause(theClip())
  pass(20)
  expect(starts()).toBe(tries)
  expect(playIcon()).toBeTruthy()
})

it('recovers from a freeze in the middle too, without a label', async () => {
  await renderInView({})
  pass(3)
  freeze(1)
  // As if the browser had stopped drawing: it still says it plays.
  theClip().play()
  pass(5)
  expect(draw(theClip())).toBe(true)
})

it('plays through a picture its file holds, after one fresh start', async () => {
  hold({ from: 3, length: 12, until: 9 })
  await renderInView()
  pass(60)
  expect(starts()).toBe(2)
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('does not start over forever when it moves for long before the picture it holds', async () => {
  hold({ from: 12, length: 20, until: 18 })
  await renderInView()
  pass(120)
  expect(starts()).toBe(2)
  expect(theClip().paused).toBe(false)
})

it.each([
  { length: 9, until: 5.5 },
  { length: 10.25, until: 5.5 },
  { length: 11.5, until: 5.5 },
  { length: 12.75, until: 5.5 },
  // Its last picture: the next frame comes after a loop.
  { length: 9, until: 9 },
])(
  'starts over once at most in 10 minutes for a picture held from 3 to $until s of $length',
  async ({ length, until }) => {
    hold({ from: 3, length, until })
    await renderInView()
    pass(600)
    expect(starts()).toBeLessThanOrEqual(2)
    expect(theClip().paused).toBe(false)
    expect(playIcon()).toBeNull()
  },
)

it.each([
  { first: 0.067, time: 0.067 },
  { first: 0, time: 3 },
  // Plays for long enough each time to forget its failures.
  { first: 0, time: 12 },
])(
  'shows the play icon when it starts at $first s and always freezes at $time',
  async ({ first, time }) => {
    const never = Number.POSITIVE_INFINITY
    hold({ first, from: time, length: never, until: never })
    await renderInView()
    pass(90)
    expect(starts()).toBe(3)
    expect(theClip().paused).toBe(true)
    expect(playIcon()).toBeTruthy()
  },
)

it('still recovers from a freeze elsewhere in a clip that holds a picture', async () => {
  hold({ from: 3, length: 12, until: 9 })
  await renderInView()
  pass(60)
  expect(starts()).toBe(2)
  followFrames()(1)
  freeze(1)
  theClip().play()
  pass(5)
  expect(starts()).toBe(4)
  expect(draw(theClip())).toBe(true)
  freeze(Number.POSITIVE_INFINITY)
  theClip().play()
  pass(30)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
})

it('does not start over when it comes back into view at a picture it holds', async () => {
  hold({ from: 3, length: 12, until: 9 })
  await renderInView()
  pass(60)
  followFrames()(3)
  show(theClip(), false)
  show(theClip())
  const before = starts()
  pass(20)
  expect(starts()).toBe(before)
})

it('takes no jump while the page was hidden for a held picture', async () => {
  await renderInView()
  pass(3)
  const showPage = hidePage()
  // The clip moves on, but browsers tell of no frames.
  hold({ from: 2.75, length: Number.POSITIVE_INFINITY, until: 6 })
  pass(3.25)
  showPage()
  hold({ from: 2.75, length: 12, until: Number.POSITIVE_INFINITY })
  pass(60)
  expect(playIcon()).toBeTruthy()
})

it('recovers again from a freeze at the same time, once it played past it', async () => {
  hold({ from: 0, length: 6, until: 0 })
  await renderInView()
  const playTo = followFrames()
  for (const freezes of [1, 2]) {
    playTo(3)
    freeze(1)
    theClip().play()
    const before = starts()
    pass(5)
    expect(starts(), `freeze ${freezes}`).toBe(before + 1)
    expect(draw(theClip())).toBe(true)
    // Past the freeze, so the next round comes after a loop.
    playTo(5)
  }
  expect(playIcon()).toBeNull()
})

it('shows the play icon when it freezes at a different time after each fresh start', async () => {
  await renderInView()
  for (const seconds of [1, 2, 3]) {
    expect(playIcon()).toBeNull()
    pass(seconds)
    freeze(1)
    theClip().play()
    pass(2)
  }
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
})

it('shows the play icon when it cannot recover, and plays on a tap', async () => {
  freeze(Number.POSITIVE_INFINITY)
  await renderInView()
  pass(20)
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
  const tries = starts()
  pass(60)
  expect(starts()).toBe(tries)
  freeze(0)
  fireEvent.click(toggle('Play'))
  pass(5)
  expect(draw(theClip())).toBe(true)
  expect(playIcon()).toBeNull()
  // The tap was enough.
  expect(starts()).toBe(tries + 1)
})

it('tries again when it comes back into view after it could not recover', async () => {
  freeze(Number.POSITIVE_INFINITY)
  await renderInView({})
  pass(20)
  expect(theClip().paused).toBe(true)
  freeze(0)
  show(theClip(), false)
  show(theClip())
  pass(1)
  expect(draw(theClip())).toBe(true)
})

it('takes no clip that plays, loads, or is out of sight for a frozen one', async () => {
  await renderInView()
  pass(30, { loads: false })
  expect(starts()).toBe(1)
  pass(30)
  expect(starts()).toBe(1)
  const showPage = hidePage()
  // Browsers draw nothing for a page nobody sees.
  act(() => vi.advanceTimersByTime(60_000))
  showPage()
  pass(5)
  expect(starts()).toBe(1)
  show(theClip(), false)
  pass(30)
  expect(theClip().paused).toBe(true)
  expect(starts()).toBe(1)
})

it('plays on where the browser cannot tell which frames it draws', async () => {
  Reflect.deleteProperty(
    window.HTMLVideoElement.prototype,
    'requestVideoFrameCallback',
  )
  await renderInView()
  pass(30)
  expect(theClip().paused).toBe(false)
  expect(starts()).toBe(1)
})

it('plays again when the browser pauses it', async () => {
  await renderInView()
  for (let time = 0; time < 5; time += 1) {
    pass(15)
    act(() => theClip().pause())
    expect(theClip().paused).toBe(false)
    expect(playIcon()).toBeNull()
  }
})

it('plays again after the browser pauses it, also with reduced motion once the viewer started it', async () => {
  setViewport(DESKTOP_WIDTH, { reducedMotion: true })
  await renderInView()
  fireEvent.click(toggle('Play'))
  act(() => theClip().pause())
  expect(theClip().paused).toBe(false)
  const showPage = hidePage()
  act(() => theClip().pause())
  expect(theClip().paused).toBe(true)
  showPage()
  expect(theClip().paused).toBe(false)
})

it('does not fight a browser that keeps pausing it, and plays on a tap', async () => {
  await renderInView()
  for (let time = 0; time < 10; time += 1) {
    act(() => theClip().pause())
  }
  expect(theClip().paused).toBe(true)
  expect(starts()).toBeLessThan(5)
  expect(playIcon()).toBeTruthy()
  fireEvent.click(toggle('Play'))
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
})

it('plays again on its own once a browser that kept pausing it stops', async () => {
  await renderInView({})
  const interrupt = () => act(() => theClip().pause())
  theClip().addEventListener('play', interrupt)
  interrupt()
  expect(theClip().paused).toBe(true)
  const tries = starts()
  pass(30)
  expect(theClip().paused).toBe(true)
  // Every few seconds, not in a fight.
  expect(starts() - tries).toBeLessThanOrEqual(10)
  theClip().removeEventListener('play', interrupt)
  pass(5)
  expect(theClip().paused).toBe(false)
  expect(draw(theClip())).toBe(true)
})

it('still recovers from a freeze right after the browser kept pausing it', async () => {
  await renderInView({})
  for (let time = 0; time < 5; time += 1) {
    act(() => theClip().pause())
  }
  freeze(1)
  pass(10)
  expect(theClip().paused).toBe(false)
  expect(draw(theClip())).toBe(true)
})

it('does not insist where the browser refuses to play it', async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValueOnce(
    new DOMException('Low power mode', 'NotAllowedError'),
  )
  await renderInView()
  await act(() => Promise.resolve())
  pass(30)
  expect(starts()).toBe(1)
  expect(playIcon()).toBeTruthy()
})

it('plays on when an earlier start is refused after the viewer started it', async () => {
  let refuse: (reason: DOMException) => void = () => undefined
  const refused = new Promise<void>((_resolve, reject) => {
    refuse = reject
  })
  vi.mocked(window.HTMLMediaElement.prototype.play).mockReturnValueOnce(refused)
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  fireEvent.click(toggle('Play'))
  await act(async () => {
    refuse(new DOMException('Low power mode', 'NotAllowedError'))
    await refused.catch(() => undefined)
  })
  expect(theClip().paused).toBe(false)
  expect(playIcon()).toBeNull()
  // Nor does it count as refused when the browser pauses it later.
  act(() => theClip().pause())
  expect(theClip().paused).toBe(false)
})

it('stays paused in the background once the viewer pauses it', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  hidePage()()
  expect(theClip().paused).toBe(true)
  expect(playIcon()).toBeTruthy()
})

it('keeps its play icon when the viewer pauses it as it starts', async () => {
  await render()
  show(theClip())
  fireEvent.click(toggle('Pause'))
  // Browsers tell that it started a moment later.
  fireEvent.play(theClip())
  expect(playIcon()).toBeTruthy()
})

it('shows its play icon as soon as the viewer pauses it, before it is in view', async () => {
  await render()
  fireEvent.click(toggle('Pause'))
  expect(playIcon()).toBeTruthy()
})
