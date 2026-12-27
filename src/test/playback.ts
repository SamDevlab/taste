import { act } from '@testing-library/react'
import { onTestFinished, vi } from 'vitest'

/** `HTMLMediaElement.HAVE_ENOUGH_DATA`. */
const LOADED = 4

/** In seconds, the time in a clip between one frame and the next. */
const FRAME = 0.25

type FrameCallback = (now: number, frame: { mediaTime: number }) => void

/**
 * Gives jsdom what it lacks to play clips, until the test ends: a `<video>`
 * that plays, pauses, seeks and draws frames, and an `IntersectionObserver`
 * the test drives. Clips are out of view until `show` brings them in, and have
 * no data until `load` gives it to them.
 *
 * Like Safari, a clip told to play while it seeks, or with a start time in its
 * URL, says it plays but draws nothing until it loads again. Setting the `src`
 * it already has is not enough: only `load()` is sure to do it.
 */
export function stubPlayback() {
  const observed = new Map<Element, (visible: boolean) => void>()
  class FakeIntersectionObserver {
    readonly #callback: IntersectionObserverCallback
    readonly #targets = new Set<Element>()

    constructor(callback: IntersectionObserverCallback) {
      this.#callback = callback
    }

    disconnect() {
      for (const target of this.#targets) {
        observed.delete(target)
      }
    }

    observe(target: Element) {
      this.#targets.add(target)
      observed.set(target, isIntersecting => {
        const entry = { isIntersecting, target }
        Reflect.apply(this.#callback, undefined, [[entry], this])
      })
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  // Idle at once, so clips need no real wait.
  vi.stubGlobal('requestIdleCallback', (task: () => void) => {
    task()
    return 0
  })
  vi.stubGlobal('cancelIdleCallback', () => undefined)

  const playing = new WeakSet<HTMLMediaElement>()
  const loaded = new WeakSet<HTMLMediaElement>()
  const seeking = new WeakSet<HTMLMediaElement>()
  const frozen = new WeakSet<HTMLMediaElement>()
  const times = new WeakMap<HTMLMediaElement, number>()
  const positions = new WeakMap<HTMLMediaElement, number>()
  const frames = new Map<number, [HTMLVideoElement, FrameCallback]>()
  let held = { first: 0, from: 0, length: Number.POSITIVE_INFINITY, until: 0 }
  let frameId = 0
  let freezesLeft = 0
  const media = window.HTMLMediaElement.prototype
  const setSrc = Object.getOwnPropertyDescriptor(media, 'src')?.set
  Object.assign(window.HTMLVideoElement.prototype, {
    cancelVideoFrameCallback: (id: number) => frames.delete(id),
    requestVideoFrameCallback(this: HTMLVideoElement, callback: FrameCallback) {
      frameId += 1
      frames.set(frameId, [this, callback])
      return frameId
    },
  })
  /** Starts a clip over, without a pause event. */
  function reset(clip: HTMLMediaElement) {
    for (const state of [playing, loaded, seeking, frozen]) {
      state.delete(clip)
    }
    times.delete(clip)
    positions.delete(clip)
  }
  const spies = [
    vi.spyOn(media, 'paused', 'get').mockImplementation(function paused(
      this: HTMLMediaElement,
    ) {
      return !playing.has(this)
    }),
    vi.spyOn(media, 'readyState', 'get').mockImplementation(function ready(
      this: HTMLMediaElement,
    ) {
      return loaded.has(this) ? LOADED : 0
    }),
    vi.spyOn(media, 'seeking', 'get').mockImplementation(function isSeeking(
      this: HTMLMediaElement,
    ) {
      return seeking.has(this)
    }),
    vi.spyOn(media, 'duration', 'get').mockImplementation(() => held.length),
    vi.spyOn(media, 'currentTime', 'get').mockImplementation(function time(
      this: HTMLMediaElement,
    ) {
      return times.get(this) ?? 0
    }),
    vi.spyOn(media, 'currentTime', 'set').mockImplementation(function seek(
      this: HTMLMediaElement,
      time: number,
    ) {
      times.set(this, time)
      seeking.add(this)
    }),
    vi.spyOn(media, 'src', 'set').mockImplementation(function changeSrc(
      this: HTMLMediaElement,
      url: string,
    ) {
      if (this.getAttribute('src') !== url) {
        reset(this)
      }
      setSrc?.call(this, url)
    }),
    vi.spyOn(media, 'load').mockImplementation(function reload(
      this: HTMLMediaElement,
    ) {
      reset(this)
    }),
    vi.spyOn(media, 'play').mockImplementation(function play(
      this: HTMLMediaElement,
    ) {
      if (freezesLeft > 0) {
        freezesLeft -= 1
        frozen.add(this)
      }
      if (seeking.has(this) || this.src.includes('#')) {
        frozen.add(this)
      }
      if (!playing.has(this)) {
        playing.add(this)
        this.dispatchEvent(new Event('play'))
      }
      return Promise.resolve()
    }),
    vi.spyOn(media, 'pause').mockImplementation(function pause(
      this: HTMLMediaElement,
    ) {
      if (playing.delete(this)) {
        this.dispatchEvent(new Event('pause'))
      }
    }),
  ]
  onTestFinished(() => {
    vi.unstubAllGlobals()
    for (const spy of spies) {
      spy.mockRestore()
    }
    for (const name of ['cancel', 'request']) {
      Reflect.deleteProperty(
        window.HTMLVideoElement.prototype,
        `${name}VideoFrameCallback`,
      )
    }
  })
  return {
    /** Moves a clip on by a frame, and draws it if there is one to draw. */
    draw: (clip: HTMLVideoElement) => {
      if (clip.paused || !loaded.has(clip) || frozen.has(clip)) {
        return false
      }
      const mediaTime = positions.get(clip) ?? held.first
      positions.set(clip, (mediaTime + FRAME) % held.length)
      if (mediaTime > held.from && mediaTime < held.until) {
        return false
      }
      for (const [id, [video, callback]] of [...frames]) {
        if (video === clip) {
          frames.delete(id)
          callback(0, { mediaTime })
        }
      }
      return true
    },
    /** Freezes clips the next `count` times they are told to play. */
    freeze: (count: number) => {
      freezesLeft = count
    },
    /**
     * Makes clips `length` seconds long, with one picture in part of them.
     * `first` is the time of their first frame.
     */
    hold: (picture: {
      first?: number
      from: number
      length: number
      until: number
    }) => {
      held = { first: 0, ...picture }
    },
    /** Gives a clip its data. */
    load: (clip: HTMLVideoElement) =>
      act(() => {
        loaded.add(clip)
        clip.dispatchEvent(new Event('loadedmetadata'))
      }),
    /** Ends a clip's seek. */
    seeked: (clip: HTMLVideoElement) => seeking.delete(clip),
    /** Brings a clip into view, or takes it out. */
    show: (clip: Element, visible = true) =>
      act(() => observed.get(clip)?.(visible)),
  }
}
