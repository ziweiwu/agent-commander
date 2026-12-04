import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * When the Attach tab's terminal is opened into the DOM.
 *
 * The wrap shrink-wraps its content, so before xterm is in it it is 0 wide
 * however much room its container has. `openWhenSized` asked the wrap, so
 * every Attach tab waited out all its attempts with the pane 0 high and then
 * dropped it in at full height, pushing the composer below it down the panel —
 * a phone that had focused the box saw it, and its ring, leave the screen.
 *
 * jsdom lays nothing out, so the widths are set by hand and animation frames
 * are counted rather than run.
 */

let frames: FrameRequestCallback[] = []

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function width(element: HTMLElement, value: number): void {
  Object.defineProperty(element, 'clientWidth', { value, configurable: true })
}

/** The Attach tab's shape: a container with width, and an empty wrap in it. */
function attachLayout(containerWidth: number) {
  const container = document.createElement('div')
  const wrap = document.createElement('div')
  const scale = document.createElement('div')
  wrap.append(scale)
  container.append(wrap)
  document.body.append(container)
  width(container, containerWidth)
  width(wrap, 0)
  return { container, wrap, scale }
}

async function paneTerm() {
  const { PaneTerm } = await import('../../src/web/lib/term.ts')
  return new PaneTerm(
    () => {},
    () => {},
    () => {},
  )
}

describe('openWhenSized', () => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
  vi.stubGlobal('cancelAnimationFrame', () => {})

  beforeEach(() => {
    frames = []
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('opens at once into an empty wrap whose container already has a width', async () => {
    const { openWhenSized } = await import('../../src/web/components/Terminal.tsx')
    const term = await paneTerm()
    const { wrap, scale } = attachLayout(412)
    const onOpen = vi.fn()

    openWhenSized(term, wrap, scale, onOpen)

    // Before any frame has run, let alone thirty: the room is already there.
    expect(onOpen).toHaveBeenCalledWith(term)
    term.dispose()
  })

  it('still waits while the container itself has no width', async () => {
    const { openWhenSized } = await import('../../src/web/components/Terminal.tsx')
    const term = await paneTerm()
    const { container, wrap, scale } = attachLayout(0)
    const onOpen = vi.fn()

    openWhenSized(term, wrap, scale, onOpen)
    expect(onOpen).not.toHaveBeenCalled()

    // The freshly portalled full-screen subtree gains its width a frame later.
    width(container, 800)
    const pending = frames
    frames = []
    for (const frame of pending) frame(0)
    expect(onOpen).toHaveBeenCalledWith(term)
    term.dispose()
  })
})
