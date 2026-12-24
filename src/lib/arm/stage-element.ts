// <arm-stage>: runs the simulated arm behind the homepage chapters, lets visitors push it, and draws
// the forces and paths as flat graphics over the 3D view.
import { Behaviour, DT, type Mode } from './behaviour.js'
import { add, norm, rotate, rotateBack, scale, sub } from './dynamics.js'
import type { Vec3 } from './gen3-model'
import { handForce } from './hand.js'
import { sample } from './min-jerk.js'
import type { ArmScene, View } from './scene'

const SVG = 'http://www.w3.org/2000/svg'
const METRES_PER_NEWTON = 0.009

const WIDE: Record<Mode, View> = {
  hero: {
    target: [0.28, 0, 0.44],
    yaw: Math.PI - 0.55,
    pitch: 0.12,
    distance: 2,
    screen: [0.71, 0.54]
  },
  move: { target: [0.3, 0, 0.42], yaw: 0.95, pitch: 0.16, distance: 2.35, screen: [0.32, 0.52] },
  yield: { target: [0.3, 0.02, 0.4], yaw: 1.02, pitch: 0.28, distance: 2, screen: [0.7, 0.52] },
  partner: { target: [0.36, 0, 0.36], yaw: 0.42, pitch: 0.2, distance: 2.1, screen: [0.66, 0.52] }
}
// Phones and narrow tablets: the arm takes the top of the screen and the text the bottom.
const NARROW: Record<Mode, View> = {
  hero: { ...WIDE.hero, distance: 3.2, screen: [0.52, 0.81] },
  move: { ...WIDE.move, distance: 3.1, screen: [0.5, 0.25] },
  yield: { ...WIDE.yield, distance: 3.1, screen: [0.5, 0.25] },
  partner: { ...WIDE.partner, distance: 3, screen: [0.5, 0.25] }
}
const BOUNCE = '#d5dcd9'

interface Grab {
  link: number
  /** Contact point in the link's own frame. */
  local: Vec3
  pointer: [number, number]
  id: number
  /** Seconds since the grab. */
  held: number
}
interface Shove {
  direction: Vec3
  elapsed: number
  length: number
  byVisitor: boolean
}

class ArmStage extends HTMLElement {
  private arm = new Behaviour()
  private scene?: ArmScene
  private canvas!: HTMLCanvasElement
  private chapters: HTMLElement[] = []
  private view: View = { ...WIDE.hero }
  private narrow = false
  private still = false
  private visible = false
  private frame = 0
  private last = 0
  private debt = 0
  private grab?: Grab
  private shove?: Shove
  private hand: Vec3 = [0, 0, 0]
  private grabbed: Vec3 = [0, 0, 0]
  private nextDemo = 2.2
  private demoSide = 1
  private touched = new Set<Mode>()
  private trail: Vec3[] = []
  private speeds: [number, number][] = []
  private planStart = -1
  private peg = 0
  private doorShown = 0
  private listeners = new AbortController()
  private marks = new Map<string, SVGElement>()

  async connectedCallback() {
    this.canvas = this.querySelector('canvas')!
    this.chapters = [...this.querySelectorAll<HTMLElement>('[data-mode]')]
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.arm.autonomous = !this.still
    this.bindControls()
    try {
      const { ArmScene } = await import('./scene')
      const scene = await ArmScene.create(this.canvas, this.dataset.model!)
      if (!this.isConnected) return scene.dispose()
      this.scene = scene
    } catch (error) {
      // Without WebGL the poster and the text remain.
      console.warn('The 3D arm could not start.', error)
      this.dataset.state = 'static'
      return
    }
    const { signal } = this.listeners
    this.arm.enter(this.currentMode())
    if (this.arm.mode === 'hero') this.arm.depart([0.5, 0.16, 0.5], 1.8)
    this.settle()
    new ResizeObserver(() => this.resize()).observe(this.canvas)
    this.resize()
    this.view = { ...this.framing() }

    const seen = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting
      this.wake()
    })
    seen.observe(this.canvas)
    signal.addEventListener('abort', () => seen.disconnect())
    document.addEventListener('visibilitychange', () => this.wake(), { signal })
    addEventListener('scroll', () => this.follow(), { passive: true, signal })
    this.bindPointer()
    this.visible = true
    this.draw(0)
    this.dataset.state = 'live'
    this.wake()
  }

  disconnectedCallback() {
    this.listeners.abort()
    cancelAnimationFrame(this.frame)
    this.scene?.dispose()
    this.scene = undefined
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas
    if (!width || !height || !this.scene) return
    this.narrow = width < 900
    this.scene.resize(width, height)
    this.querySelector('.marks')!.setAttribute('viewBox', `0 0 ${width} ${height}`)
    if (!this.frame) this.draw(0)
  }

  private framing(): View {
    const view = (this.narrow ? NARROW : WIDE)[this.arm.mode]
    // Short, wide windows would otherwise crop the arm.
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight)
    if (this.narrow) {
      const tablet = this.arm.mode === 'hero' && this.canvas.clientWidth >= 640
      return {
        ...view,
        screen: tablet ? [0.52, 0.68] : view.screen,
        distance: view.distance * Math.max(1, 0.62 / aspect)
      }
    }
    return { ...view, distance: view.distance * Math.max(1, 1.5 / aspect) }
  }

  private currentMode(): Mode {
    const middle = innerHeight * 0.55
    const current = this.chapters.filter((c) => c.getBoundingClientRect().top < middle).at(-1)
    return (current?.dataset.mode ?? 'hero') as Mode
  }

  private follow() {
    const mode = this.currentMode()
    if (mode === this.arm.mode) return
    this.release()
    this.shove = undefined
    this.arm.enter(mode)
    this.trail = []
    this.nextDemo = this.arm.time + 2.4
    if (this.still) {
      this.settle()
      this.view = { ...this.framing() }
      this.draw(0)
    }
  }

  /** Reduced motion: arrive without showing the way there. */
  private settle() {
    for (let i = 0; i < 700; i++) this.arm.tick([])
    this.trail = []
  }

  private wake() {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    if (!this.visible || document.hidden || !this.scene) return
    this.last = performance.now()
    const loop = (now: number) => {
      const elapsed = Math.min(0.05, (now - this.last) / 1000)
      this.last = now
      this.advance(elapsed)
      this.draw(elapsed)
      this.frame = requestAnimationFrame(loop)
    }
    this.frame = requestAnimationFrame(loop)
  }

  /* Forces */

  private contact(link: number, local: Vec3): Vec3 {
    const frame = this.arm.frames[link]
    return add(frame.p, rotate(frame.R, local))
  }

  private pushes() {
    if (this.grab && this.scene) {
      const { link, local, pointer } = this.grab
      const point = this.contact(link, local)
      const goal = this.scene.onPlane(pointer[0], pointer[1], point)
      this.grab.held += DT
      this.hand = handForce(this.arm.frames, this.arm.dq, {
        point,
        link,
        goal,
        held: this.grab.held
      })
      this.grabbed = point
      return [{ point, link, force: this.hand }]
    }
    if (this.shove) {
      const { direction, elapsed, length } = this.shove
      this.shove.elapsed += DT
      if (elapsed >= length) {
        this.shove = undefined
        this.hand = [0, 0, 0]
        return []
      }
      this.hand = scale(direction, Math.sin((Math.PI * elapsed) / length) ** 2)
      this.grabbed = this.arm.x
      return [{ point: this.arm.x, link: 6, force: this.hand }]
    }
    this.hand = [0, 0, 0]
    return []
  }

  /** A push in the direction that shows the most in this chapter. */
  private push(byVisitor: boolean) {
    const side = (this.demoSide = -this.demoSide)
    const { mode, compliance } = this.arm
    const strength = byVisitor ? 1.25 : 1
    let direction: Vec3 = [0, 12 * side, 16]
    if (mode === 'move') direction = [6 * side, 0, 27]
    if (mode === 'yield') direction = compliance === 'door' ? [15 * side, 0, 0] : [0, 17 * side, 11]
    if (mode === 'partner') direction = [0, 10 * side, 0]
    this.shove = {
      direction: scale(direction, strength),
      elapsed: 0,
      length: mode === 'yield' && compliance === 'door' ? 1.5 : 1,
      byVisitor
    }
  }

  private demonstrate() {
    const { arm } = this
    if (this.still || this.grab || this.shove || this.touched.has(arm.mode)) return
    if (arm.mode === 'partner' || arm.time < this.nextDemo) return
    if (arm.mode === 'move') {
      // Push while it is moving, once in each direction.
      const t = arm.time - arm.plan.started
      if (t < 0.7 || t > 1.1) return
      this.nextDemo = arm.time + 3
    } else this.nextDemo = arm.time + (arm.mode === 'hero' ? 5.5 : 3.4)
    this.push(false)
  }

  private advance(elapsed: number) {
    this.debt += elapsed
    while (this.debt >= DT) {
      this.debt -= DT
      this.demonstrate()
      this.arm.tick(this.pushes(), !!this.grab)
    }
    if (this.arm.plan.started !== this.planStart) {
      this.planStart = this.arm.plan.started
      this.speeds = []
      this.trail = []
    }
    this.trail.push(this.arm.x)
    if (this.trail.length > 400) this.trail.shift()
    const t = this.arm.time - this.arm.plan.started
    if (t < 6) this.speeds.push([t, norm(this.arm.velocity)])
  }

  /* Drawing */

  private mark(name: string, tag = 'path') {
    let element = this.marks.get(name)
    if (!element) {
      element = document.createElementNS(SVG, tag)
      element.setAttribute('class', name)
      this.querySelector('.marks')!.append(element)
      this.marks.set(name, element)
    }
    return element
  }

  private line(name: string, points: Vec3[] | null) {
    const path = this.mark(name)
    const d = points?.length
      ? 'M' +
        points
          .map((p) =>
            this.scene!.project(p)
              .map((v) => v.toFixed(1))
              .join(' ')
          )
          .join('L')
      : ''
    path.setAttribute('d', d)
  }

  private arrow(name: string, at: Vec3, vector: Vec3, label: string, size = 1) {
    const path = this.mark(`arrow ${name}`)
    const text = this.mark(`label ${name}`, 'text')
    const [x0, y0] = this.scene!.project(at)
    const [x1, y1] = this.scene!.project(add(at, scale(vector, METRES_PER_NEWTON * size)))
    const length = Math.hypot(x1 - x0, y1 - y0)
    if (length < 9 || norm(vector) < 0.6) {
      path.setAttribute('d', '')
      text.textContent = ''
      return
    }
    const [ux, uy] = [(x1 - x0) / length, (y1 - y0) / length]
    const head = Math.min(24, length * 0.62)
    const at2 = (along: number, across: number) =>
      `${(x0 + ux * along - uy * across).toFixed(1)} ${(y0 + uy * along + ux * across).toFixed(1)}`
    const neck = length - head
    path.setAttribute(
      'd',
      `M${at2(0, 4)}L${at2(neck, 4)}L${at2(neck, 12)}L${at2(length, 0)}L${at2(neck, -12)}L${at2(neck, -4)}L${at2(0, -4)}Z`
    )
    text.textContent = label
    const width = this.canvas.clientWidth
    const left = ux < -0.2 || x1 > width - 110
    text.setAttribute('x', String(Math.min(width - 12, Math.max(12, x1 + (left ? -10 : 10)))))
    text.setAttribute('y', String(y1 + (uy > 0.4 ? 22 : -6)))
    text.setAttribute('text-anchor', left ? 'end' : 'start')
  }

  private draw(elapsed: number) {
    const { arm, scene } = this
    if (!scene) return
    const ease = (rate: number) => (this.still ? 1 : 1 - Math.exp(-elapsed * rate))
    const goal = this.framing()
    const k = ease(3.2)
    const mix = (a: number, b: number) => a + (b - a) * k
    this.view = {
      target: this.view.target.map((v, i) => mix(v, goal.target[i])) as Vec3,
      yaw: mix(this.view.yaw, goal.yaw),
      pitch: mix(this.view.pitch, goal.pitch),
      distance: mix(this.view.distance, goal.distance),
      screen: [mix(this.view.screen[0], goal.screen[0]), mix(this.view.screen[1], goal.screen[1])]
    }
    const door = arm.mode === 'yield' && arm.compliance === 'door'
    this.peg += (Number(arm.mode === 'partner') - this.peg) * ease(6)
    this.doorShown += (Number(door && arm.door.engaged > 0) - this.doorShown) * ease(7)

    scene.look(this.view, BOUNCE)
    scene.pose(arm.frames)
    scene.props({ peg: this.peg, door: this.doorShown, angle: arm.door.theta - Math.PI / 2 })
    scene.render()

    const touring = arm.mode === 'move'
    const planned = touring ? [arm.plan.from, arm.plan.target] : null
    this.line('plan', planned)
    this.line('ahead', touring && norm(sub(arm.target, arm.x)) > 0.02 ? arm.ahead(28) : null)
    this.line('trail', touring || arm.mode === 'hero' ? this.trail : null)
    const home: Vec3 = [0.46, 0, 0.45]
    const giving =
      arm.mode === 'yield' &&
      arm.compliance !== 'door' &&
      arm.time - arm.plan.started > arm.plan.time
    const gap = giving ? norm(sub(arm.x, home)) : 0
    this.target(touring ? arm.plan.target : giving ? home : null)
    this.line('gave', gap > 0.012 ? [home, arm.x] : null)
    const free = arm.mode === 'yield' && arm.compliance === 'line'
    this.line(
      'axis',
      free ? [-0.24, 0.24].map((s) => add([0.46, 0, 0.45], scale(arm.line, s))) : null
    )

    const active = this.grab || this.shove
    const byVisitor = this.grab || this.shove?.byVisitor
    this.arrow(
      'push',
      this.grabbed,
      active ? this.hand : [0, 0, 0],
      byVisitor ? 'your push' : 'a push'
    )
    const pair = arm.mode === 'partner'
    const forearm = this.contact(4, [0, 0, -0.05])
    this.arrow('helper', forearm, pair && arm.solo ? arm.helper : [0, 0, 0], 'the arm’s help', 1.8)
    this.arrow('partner-a', forearm, pair && !arm.solo ? arm.helper : [0, 0, 0], 'Partner A', 1.8)
    this.arrow(
      'partner-b',
      add(arm.x, [0, 0, -0.06]),
      pair && !arm.solo ? arm.partner : [0, 0, 0],
      'Partner B',
      1.8
    )
    this.hint()
    if (touring) this.chart()
  }

  private target(at: Vec3 | null) {
    const ring = this.mark('target', 'circle')
    if (!at) return ring.setAttribute('r', '0')
    const [x, y] = this.scene!.project(at)
    ring.setAttribute('cx', x.toFixed(1))
    ring.setAttribute('cy', y.toFixed(1))
    ring.setAttribute('r', '13')
  }

  /** Points at the tool until someone has pulled on the arm. */
  private hint() {
    const hint = this.querySelector<HTMLElement>('.hint')
    if (!hint) return
    const show = this.touched.size === 0 && this.arm.mode === 'hero' && !this.shove
    hint.classList.toggle('shown', show)
    const [x, y] = this.scene!.project(this.arm.x)
    hint.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
  }

  /** Speed of the tool: as planned, so far, and in the path being followed now. */
  private chart() {
    const { arm } = this
    const { from, target, time } = arm.plan
    const span = 5
    const peak = (1.875 * norm(sub(target, from))) / time
    const point = ([t, v]: [number, number]) =>
      `${((t / span) * 320).toFixed(1)} ${(92 - Math.min(1.12, v / (peak * 1.35)) * 80).toFixed(1)}`
    const draw = (name: string, points: [number, number][]) =>
      this.querySelector(`.chart .${name}`)?.setAttribute(
        'd',
        points.length > 1 ? 'M' + points.map(point).join('L') : ''
      )
    const steps = Array.from({ length: 41 }, (_, i) => i / 40)
    const rest = { x: from, v: [0, 0, 0] as Vec3, a: [0, 0, 0] as Vec3 }
    draw(
      'chart-plan',
      steps.map((s) => [s * time, norm(sample(rest, target, time, s * time).v)])
    )
    draw(
      'chart-actual',
      this.speeds.filter(([t], i) => t < span && i % 2 === 0)
    )
    const now = arm.time - arm.plan.started
    const state = { x: arm.x, v: arm.velocity, a: arm.a }
    const moving = norm(sub(arm.target, arm.x)) > 0.02 && now < span
    draw(
      'chart-ahead',
      moving
        ? steps
            .map((s): [number, number] => [
              now + s * arm.toGo,
              norm(sample(state, arm.target, arm.toGo, s * arm.toGo).v)
            ])
            .filter(([t]) => t < span)
        : []
    )
  }

  /* Input */

  private local(event: { clientX: number; clientY: number }): [number, number] {
    const box = this.canvas.getBoundingClientRect()
    return [event.clientX - box.left, event.clientY - box.top]
  }

  /** The arm under the pointer; near the tool a small miss still counts. */
  private reach(at: [number, number], slack: number) {
    const hit = this.scene?.pick(...at)
    if (hit) return hit
    const [x, y] = this.scene!.project(this.arm.x)
    return Math.hypot(x - at[0], y - at[1]) < slack ? { link: 6, point: this.arm.x } : null
  }

  private bindPointer() {
    const { canvas } = this
    const { signal } = this.listeners
    canvas.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0) return
        const pointer = this.local(event)
        const hit = this.reach(pointer, event.pointerType === 'touch' ? 44 : 26)
        if (!hit) return
        const frame = this.arm.frames[hit.link]
        this.grab = {
          link: hit.link,
          local: rotateBack(frame.R, sub(hit.point, frame.p)),
          pointer,
          id: event.pointerId,
          held: 0
        }
        this.shove = undefined
        this.touched.add(this.arm.mode)
        canvas.setPointerCapture(event.pointerId)
        canvas.style.cursor = 'grabbing'
        event.preventDefault()
      },
      { signal }
    )
    canvas.addEventListener(
      'pointermove',
      (event) => {
        const pointer = this.local(event)
        if (this.grab?.id === event.pointerId) this.grab.pointer = pointer
        else if (!this.grab && event.pointerType === 'mouse')
          canvas.style.cursor = this.reach(pointer, 26) ? 'grab' : ''
      },
      { signal }
    )
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      canvas.addEventListener(type, () => this.release(), { signal })
    // Touches on the arm pull it; anywhere else they scroll the page.
    canvas.addEventListener(
      'touchstart',
      (event) => {
        if (event.touches.length === 1 && this.reach(this.local(event.touches[0]), 44))
          event.preventDefault()
      },
      { passive: false, signal }
    )
  }

  private release() {
    if (!this.grab) return
    this.grab = undefined
    this.canvas.style.cursor = ''
  }

  private bindControls() {
    const { signal } = this.listeners
    this.addEventListener(
      'click',
      (event) => {
        const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
        const chapter = link && this.querySelector<HTMLElement>(link.hash)
        if (chapter && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          // Travel there, so that the visitor sees where the demos are.
          event.preventDefault()
          const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
          chapter.scrollIntoView({ behavior: calm ? 'instant' : 'smooth' })
          const title = chapter.querySelector<HTMLElement>('h2')!
          title.tabIndex = -1
          title.focus({ preventScroll: true })
          return
        }
        const button = (event.target as Element).closest<HTMLElement>('button')
        if (!button) return
        if (button.matches('[data-push]')) {
          this.touched.add(this.arm.mode)
          if (this.arm.mode === 'move' && norm(sub(this.arm.target, this.arm.x)) < 0.05)
            this.arm.next()
          this.push(true)
        }
        if (button.matches('[data-turn]')) this.arm.lineAngle += Math.PI / 4
      },
      { signal }
    )
    this.addEventListener(
      'input',
      (event) => {
        const input = event.target as HTMLInputElement
        if (input.name === 'compliance') {
          this.arm.setCompliance(input.value as Behaviour['compliance'])
          this.nextDemo = this.arm.time + 1.5
          this.querySelector<HTMLElement>('.yield-controls')!.dataset.kind = input.value
        }
        if (input.name === 'amount') {
          this.arm.amount = Number(input.value)
          this.nextDemo = Math.min(this.nextDemo, this.arm.time + 0.6)
        }
        if (input.name === 'pair') this.arm.setSolo(input.value === 'solo')
      },
      { signal }
    )
  }
}

if (!customElements.get('arm-stage')) customElements.define('arm-stage', ArmStage)
