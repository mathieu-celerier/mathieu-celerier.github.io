import { DT, HOME, inertiaInWords, LabState, niceCeil, SAMPLES } from './compliance-lab-state.js'
import {
  DOOR,
  doorHandle,
  forwardKinematics,
  fromView,
  inverseKinematics,
  REACH,
  toView,
  VIEW
} from './compliance-sim.js'

type Vec2 = [number, number]
type Mode = 'inertia' | 'directional' | 'estimation' | 'door'
type Direction = 'up' | 'down' | 'left' | 'right'
const KEYS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right'
}
/** The part of the drawing each mode needs, so the arm is as large as it can be. */
const FRAMES = { door: '290 105 696 435', arm: '55 45 840 525' }

const degrees = (r: number) => (r * 180) / Math.PI
const show = (el: Element, on: boolean) => el.toggleAttribute('data-off', !on)
const at = (p: Vec2) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`

/** Draws a LabState and passes the visitor's actions to it. Markup and styles are in ComplianceLab.astro. */
class ComplianceLab extends HTMLElement {
  #state!: LabState
  #frame = 0
  #previous = 0
  #visible = false
  #touched = false
  #reduced = matchMedia('(prefers-reduced-motion: reduce)')
  #listeners?: AbortController
  #observer?: IntersectionObserver

  connectedCallback() {
    const params = Object.fromEntries(
      this.#inputs().map((i) => [i.dataset.param!, Number(i.value)])
    )
    this.#state = new LabState(this.dataset.mode as Mode, params)
    this.#listeners = new AbortController()
    this.#drawFixedParts()
    this.#listen({ signal: this.#listeners.signal })
    this.#all('[data-needs-js]').forEach((el) => show(el, true))
    this.#selectMode(this.#state.mode)

    this.#observer = new IntersectionObserver(
      ([entry]) => {
        this.#visible = entry.isIntersecting
        if (this.#visible) this.#wake()
        // Show once what the demo does; the visitor takes over from there.
        if (entry.intersectionRatio >= 0.6 && !this.#touched && !this.#reduced.matches)
          this.#showPreset()
      },
      { threshold: [0, 0.6] }
    )
    this.#observer.observe(this.#one('[data-scene]'))
  }

  disconnectedCallback() {
    this.#listeners?.abort()
    this.#observer?.disconnect()
    cancelAnimationFrame(this.#frame)
    this.#frame = 0
  }

  #one<T extends Element = SVGElement>(selector: string) {
    return this.querySelector<T>(selector)!
  }
  #all<T extends Element = HTMLElement>(selector: string) {
    return Array.from(this.querySelectorAll<T>(selector))
  }
  #inputs() {
    return this.#all<HTMLInputElement>('input[data-param]')
  }

  // ── Input ────────────────────────────────────────────────────────────────

  #listen(on: AddEventListenerOptions) {
    for (const input of this.#inputs())
      input.addEventListener(
        'input',
        () => {
          this.#touched = true
          this.#setParam(input)
          this.#markPreset()
          this.#wake()
        },
        on
      )

    for (const button of this.#all<HTMLButtonElement>('[data-preset]'))
      button.addEventListener(
        'click',
        () => {
          const values = JSON.parse(button.dataset.preset!) as Record<string, number>
          for (const input of this.#inputs())
            if (input.dataset.param! in values) {
              input.value = String(values[input.dataset.param!])
              this.#setParam(input)
            }
          this.#state.reset()
          this.#markPreset()
          this.#render()
          this.#showPreset()
        },
        on
      )

    for (const button of this.#all<HTMLButtonElement>('[data-push]'))
      button.addEventListener('click', () => this.#push(button.dataset.push as Direction), on)

    this.#one('[data-reset]').addEventListener(
      'click',
      () => {
        this.#touched = true
        this.#state.reset()
        this.#render()
        this.#wake()
      },
      on
    )

    const tabs = this.#all<HTMLButtonElement>('[data-tab]')
    tabs.forEach((tab, i) => {
      const open = (n: number) => {
        this.#touched = true
        this.#selectMode(tabs[n].dataset.tab as Mode)
        tabs[n].focus()
      }
      tab.addEventListener('click', () => open(i), on)
      tab.addEventListener(
        'keydown',
        (event) => {
          const last = tabs.length - 1
          const next = {
            ArrowRight: i === last ? 0 : i + 1,
            ArrowLeft: i === 0 ? last : i - 1,
            Home: 0,
            End: last
          }[event.key]
          if (next === undefined) return
          event.preventDefault()
          open(next)
        },
        on
      )
    })

    this.#listenToHand(on)
    this.#reduced.addEventListener('change', () => this.#wake(), on)
  }

  #listenToHand(on: AddEventListenerOptions) {
    const scene = this.#one<SVGSVGElement>('[data-scene]')
    const handle = this.#one('[data-handle]')
    const pointer = (event: PointerEvent) => {
      const screen = scene.getScreenCTM()
      if (!screen) return this.#state.hand
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(screen.inverse())
      return fromView([p.x, p.y]) as Vec2
    }
    const release = () => {
      if (!this.#state.hand) return
      this.#state.hand = null
      this.classList.remove('is-dragging')
      this.#wake()
    }
    handle.addEventListener(
      'pointerdown',
      (event) => {
        event.preventDefault()
        handle.setPointerCapture(event.pointerId)
        this.#touched = true
        this.#state.hand = pointer(event)
        this.classList.add('is-dragging')
        this.#wake()
      },
      on
    )
    handle.addEventListener(
      'pointermove',
      (event) => {
        if (!this.#state.hand) return
        this.#state.hand = pointer(event)
        this.#wake()
      },
      on
    )
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      handle.addEventListener(end, release, on)
    handle.addEventListener(
      'keydown',
      (event) => {
        const direction = KEYS[event.key]
        if (!direction) return
        event.preventDefault()
        this.#push(direction)
      },
      on
    )
  }

  #setParam(input: HTMLInputElement) {
    const { param, decimals, unit = '' } = input.dataset
    const value = Number(input.value)
    this.#state.params[param!] = value
    const words = param === 'alpha' ? ` · ${inertiaInWords(value)}` : ''
    this.#one<HTMLOutputElement>(`[data-out="${param}"]`).value =
      `${value.toFixed(Number(decimals))}${unit}${words}`
  }

  #markPreset() {
    for (const button of this.#all<HTMLButtonElement>('[data-preset]')) {
      const values = Object.entries(JSON.parse(button.dataset.preset!) as Record<string, number>)
      const active = values.every(([k, v]) => Math.abs(this.#state.params[k] - v) < 1e-9)
      button.setAttribute('aria-pressed', String(active))
    }
  }

  /** The push that shows the current preset best. */
  #showPreset() {
    const active = this.#one<HTMLElement>(
      `[data-for="${this.#state.mode}"] [aria-pressed="true"]`
    ) as HTMLElement | null
    this.#push((active?.dataset.shows as Direction) ?? 'up')
  }

  #push(direction: Direction) {
    this.#touched = true
    this.#state.push(direction)
    this.#wake()
  }

  #selectMode(mode: Mode) {
    this.dataset.mode = mode
    this.#state.setMode(mode)
    for (const tab of this.#all<HTMLButtonElement>('[data-tab]')) {
      const active = tab.dataset.tab === mode
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = active ? 0 : -1
    }
    for (const el of this.#all('[data-for]')) show(el, el.dataset.for!.split(' ').includes(mode))
    this.#one('[data-scene]').setAttribute('viewBox', mode === 'door' ? FRAMES.door : FRAMES.arm)
    for (const input of this.#inputs()) this.#setParam(input)
    this.#markPreset()
    this.#render()
    this.#wake()
  }

  // ── Time ─────────────────────────────────────────────────────────────────

  #wake() {
    if (this.#reduced.matches && !this.#state.hand) {
      // No animation: jump to the outcome and leave its trace in the charts.
      cancelAnimationFrame(this.#frame)
      this.#frame = 0
      for (let t = 0; t < 4 && !this.#state.settled; t += DT) this.#state.step()
      this.#render()
    } else if (!this.#frame && this.#visible) this.#frame = requestAnimationFrame(this.#tick)
  }

  #tick = (now: number) => {
    const elapsed = this.#previous ? Math.min(0.05, (now - this.#previous) / 1000) : DT
    this.#previous = now
    for (let i = Math.max(1, Math.round(elapsed / DT)); i > 0; i--) this.#state.step()
    this.#render()
    if (this.#visible && !this.#state.settled) this.#frame = requestAnimationFrame(this.#tick)
    else this.#frame = this.#previous = 0
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  #drawFixedParts() {
    const [cx, cy] = toView([0, 0])
    const r = REACH.max * VIEW.scale
    this.#one('[data-reach]').setAttribute('d', `M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}`)
    const arc = DOOR.radius * VIEW.scale
    const [from, to] = [DOOR.minAngle, DOOR.maxAngle].map((a) => at(toView(doorHandle(a)) as Vec2))
    this.#one('[data-door-range]').setAttribute('d', `M${from}A${arc} ${arc} 0 0 0 ${to}`)
    this.#one('[data-target]').setAttribute('transform', `translate(${at(toView(HOME) as Vec2)})`)
  }

  #render() {
    const tip = this.#drawArm()
    this.#drawForce(tip)
    if (this.#state.mode === 'door') this.#drawDoor()
    else this.#drawEllipses(tip)
    this.#drawStrips()
    const status = this.#one<HTMLElement>('[data-status]')
    if (status.textContent !== this.#state.status) status.textContent = this.#state.status
  }

  #drawArm() {
    const joints = forwardKinematics(inverseKinematics(this.#state.position))
    const [base, elbow, tip] = [[0, 0] as Vec2, joints.elbow, joints.tip].map(
      (p) => toView(p) as Vec2
    )
    for (const path of this.#all<SVGPathElement>('[data-arm]'))
      path.setAttribute('d', `M${at(base)}L${at(elbow)}L${at(tip)}`)
    this.#one('[data-elbow]').setAttribute('transform', `translate(${at(elbow)})`)
    const angle = degrees(Math.atan2(tip[1] - elbow[1], tip[0] - elbow[0]))
    this.#one('[data-gripper]').setAttribute(
      'transform',
      `translate(${at(tip)}) rotate(${angle.toFixed(1)})`
    )
    this.#one('[data-handle]').setAttribute('transform', `translate(${at(tip)})`)
    return tip
  }

  #drawForce(tip: Vec2) {
    const { force, hand } = this.#state
    const size = Math.hypot(...force)
    let path = ''
    if (hand) {
      // Stop at the ring around the pointer; a very short arrow would only be a blob.
      const [hx, hy] = toView(hand)
      const [dx, dy] = [hx - tip[0], hy - tip[1]]
      const length = Math.hypot(dx, dy)
      const reach = (length - 20) / length
      if (length > 55) path = `M${at(tip)}L${at([tip[0] + dx * reach, tip[1] + dy * reach])}`
    } else if (size > 0.05) {
      const [x, y] = [force[0] / size, -force[1] / size]
      path = `M${at([tip[0] + x * 40, tip[1] + y * 40])}L${at([tip[0] + x * 110, tip[1] + y * 110])}`
    }
    this.#one('[data-force]').setAttribute('d', path)
    const grip = this.#one('[data-hand]')
    show(grip, !!hand)
    if (hand) grip.setAttribute('transform', `translate(${at(toView(hand) as Vec2)})`)
  }

  #drawDoor() {
    const { theta } = this.#state.door
    const along = (r: number) =>
      toView([DOOR.hinge[0] + r * Math.cos(theta), DOOR.hinge[1] + r * Math.sin(theta)]) as Vec2
    for (const panel of this.#all<SVGPathElement>('[data-door-panel]'))
      panel.setAttribute('d', `M${at(along(0))}L${at(along(DOOR.radius))}`)
    const { mass } = this.#state.params
    const [x, y] = along(DOOR.radius / 2)
    this.#one('[data-door-weight]').setAttribute(
      'd',
      mass > 0 ? `M${at([x, y])}v${(28 + mass * 14).toFixed(1)}` : ''
    )
  }

  #drawEllipses(tip: Vec2) {
    for (const [kind, shape] of Object.entries(this.#state.ellipses)) {
      const group = this.#one(`[data-ellipse="${kind}"]`)
      show(group, !!shape)
      if (!shape) continue
      const [rx, ry] = [shape.rx.toFixed(1), shape.ry.toFixed(1)]
      group.setAttribute('transform', `translate(${at(tip)}) rotate(${(-shape.angle).toFixed(1)})`)
      group.querySelector('ellipse')!.setAttribute('rx', rx)
      group.querySelector('ellipse')!.setAttribute('ry', ry)
      group.querySelector('path')!.setAttribute('d', `M-${rx} 0H${rx}M0 -${ry}V${ry}`)
    }
  }

  /** Newest value at the right edge. Each strip states its own range, since the units differ. */
  #drawStrips() {
    const { history } = this.#state
    const group = this.#one<HTMLElement>(`[data-strips][data-for="${this.#state.mode}"]`)
    const strips = Array.from(group.querySelectorAll<HTMLElement>('[data-strip]'))
    const now = this.#state.measure()
    const peaks = strips.map((strip, i) =>
      history.reduce((max, v) => Math.max(max, Math.abs(v[i])), Number(strip.dataset.floor))
    )
    const shared = 'sameRange' in group.dataset ? Math.max(...peaks) : 0
    strips.forEach((strip, i) => {
      const range = niceCeil(shared || peaks[i])
      const signed = 'signed' in strip.dataset
      const y = (v: number) => (signed ? 30 - (v / range) * 28 : 58 - (v / range) * 56)
      const points = history.map(
        (v, n) =>
          `${(((SAMPLES - history.length + n) / (SAMPLES - 1)) * 600).toFixed(1)},${y(v[i]).toFixed(1)}`
      )
      strip.querySelector('polyline')!.setAttribute('points', points.join(' '))
      // A true minus sign, and no minus on a value that rounds to zero.
      const text = now[i]
        .toFixed(Number(strip.dataset.decimals))
        .replace(/^-(?=0(\.0*)?$)/, '')
        .replace('-', '−')
      strip.querySelector('[data-value]')!.textContent = text + strip.dataset.unit
      strip.querySelector('[data-range]')!.textContent =
        `range ${signed ? '±' : '0–'}${range}${strip.dataset.unit}`
    })
  }
}

if (!customElements.get('compliance-lab')) customElements.define('compliance-lab', ComplianceLab)
