// @ts-check
// State of the interactive demo, without any DOM: what the visitor does goes in,
// what the page has to draw comes out. The physics lives in compliance-sim.js.
import {
  DOOR,
  doorHandle,
  eigenSym,
  errorSpread,
  gammaDirectional,
  gammaIsotropic,
  handForce,
  inverseKinematics,
  mul,
  stepCompliant,
  stepDoor,
  taskInverseInertia,
  torqueErrorSource
} from './compliance-sim.js'

/** @typedef {import('./compliance-sim.js').Vec2} Vec2 */
/** @typedef {import('./compliance-sim.js').Mat2} Mat2 */
/** @typedef {'inertia' | 'directional' | 'estimation' | 'door'} Mode */
/** @typedef {'up' | 'down' | 'left' | 'right'} Direction */

export const HOME = /** @type {Vec2} */ ([1.25, 0.75])
export const DT = 0.001
export const WINDOW = 4
export const SAMPLES = 240
const KP = 10
const KD = 6
/** Every push button applies the same push, so that only the chosen behavior changes the response. */
const PUSH = { compliant: { force: 8, seconds: 0.3 }, door: { force: 2.4, seconds: 0.3 } }
/** @type {Record<Direction, Vec2>} */
const DIRECTIONS = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] }

const deg = (/** @type {number} */ r) => (r * 180) / Math.PI
const rad = (/** @type {number} */ d) => (d * Math.PI) / 180

/** Smallest of 1, 2, 5 × 10ⁿ that is at least `value`. @param {number} value */
export function niceCeil(value) {
  const base = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 5, 10].find((s) => s * base >= value * (1 - 1e-9)) ?? 10
  return step * base
}

export class LabState {
  /** @type {Vec2 | null} where the visitor holds the arm, in model units */
  hand = null
  compliant = { x: /** @type {Vec2} */ ([...HOME]), v: /** @type {Vec2} */ ([0, 0]) }
  door = { theta: DOOR.rest, omega: 0 }
  noise = torqueErrorSource(7)
  /** @type {{ direction: Direction, remaining: number } | null} */
  pushing = null
  /** @type {Vec2} */
  force = [0, 0]
  /** @type {Vec2} */
  error = [0, 0]
  limited = false
  clock = 0
  /** @type {[number, number][]} */
  history = []

  /** @param {Mode} mode @param {Record<string, number>} params */
  constructor(mode, params) {
    this.mode = mode
    this.params = params
  }

  reset() {
    this.compliant = { x: [...HOME], v: [0, 0] }
    this.door = { theta: DOOR.rest, omega: 0 }
    this.noise = torqueErrorSource(7)
    this.pushing = null
    this.force = [0, 0]
    this.error = [0, 0]
    this.limited = false
    this.clock = 0
    this.history = []
  }

  /** @param {Mode} mode */
  setMode(mode) {
    this.mode = mode
    this.hand = null
    this.reset()
  }

  /** A short, fixed push. @param {Direction} direction */
  push(direction) {
    this.pushing = {
      direction,
      remaining: PUSH[this.mode === 'door' ? 'door' : 'compliant'].seconds
    }
  }

  /** @returns {Mat2} */
  get gamma() {
    const p = this.params
    if (this.mode === 'inertia') return gammaIsotropic(p.alpha)
    return this.mode === 'estimation'
      ? gammaDirectional(rad(p.estimationAngle), p.estimationG1, p.estimationG2)
      : gammaDirectional(rad(p.directionalAngle), p.directionalG1, p.directionalG2)
  }

  /** @returns {Vec2} */
  get position() {
    return this.mode === 'door'
      ? /** @type {Vec2} */ (doorHandle(this.door.theta))
      : this.compliant.x
  }

  /** @returns {Vec2} */
  get velocity() {
    if (this.mode !== 'door') return this.compliant.v
    const speed = DOOR.radius * this.door.omega
    /** @type {Vec2} */
    const v = [-speed * Math.sin(this.door.theta), speed * Math.cos(this.door.theta)]
    return v
  }

  /** @returns {Vec2} */
  appliedForce() {
    if (this.hand) return handForce(this.hand, this.position, this.velocity)
    if (!this.pushing) return [0, 0]
    const { direction } = this.pushing
    if (this.mode !== 'door') {
      const [x, y] = DIRECTIONS[direction]
      return [x * PUSH.compliant.force, y * PUSH.compliant.force]
    }
    // Follow the handle, as a hand would. The angle decreases on the way up.
    const along = (direction === 'up' || direction === 'right' ? -1 : 1) * PUSH.door.force
    return [-along * Math.sin(this.door.theta), along * Math.cos(this.door.theta)]
  }

  get doorParams() {
    const { inertia, mass, viscous, coulomb } = this.params
    return { inertia, mass, viscous, coulomb }
  }

  step() {
    this.force = this.appliedForce()
    if (this.mode === 'door') {
      const r = stepDoor(this.door, { ...this.doorParams, force: this.force }, DT)
      this.door = { theta: r.theta, omega: r.omega }
      this.limited = r.stop
    } else {
      const torqueError =
        this.mode === 'estimation'
          ? this.noise(DT, this.params.errorMagnitude)
          : /** @type {Vec2} */ ([0, 0])
      const r = stepCompliant(
        this.compliant,
        { reference: HOME, gamma: this.gamma, force: this.force, torqueError, kp: KP, kd: KD },
        DT
      )
      this.compliant = { x: r.x, v: r.v }
      this.error = r.parts.error
      this.limited = r.limited
    }
    if (this.pushing && (this.pushing.remaining -= DT) <= 0) this.pushing = null
    this.clock += DT
    if (this.clock >= WINDOW / SAMPLES) {
      this.clock -= WINDOW / SAMPLES
      this.history.push(this.measure())
      if (this.history.length > SAMPLES) this.history.shift()
    }
  }

  /** Values of the two strip charts, in the order and units of `strips` in the lab's data file. @returns {[number, number]} */
  measure() {
    if (this.mode === 'door') {
      const [tx, ty] = [-Math.sin(this.door.theta), Math.cos(this.door.theta)]
      return [
        deg(DOOR.rest - this.door.theta),
        -DOOR.radius * (this.force[0] * tx + this.force[1] * ty)
      ]
    }
    const [dx, dy] = [this.compliant.x[0] - HOME[0], this.compliant.x[1] - HOME[1]]
    if (this.mode === 'inertia') return [Math.hypot(dx, dy) * 100, Math.hypot(...this.force)]
    if (this.mode === 'estimation') return [Math.hypot(dx, dy) * 100, Math.hypot(...this.error)]
    const a = rad(this.params.directionalAngle)
    return [
      (dx * Math.cos(a) + dy * Math.sin(a)) * 100,
      (-dx * Math.sin(a) + dy * Math.cos(a)) * 100
    ]
  }

  /** Nothing left to animate. */
  get settled() {
    if (this.hand || this.pushing) return false
    if (this.mode === 'estimation' && this.params.errorMagnitude > 0) return false
    if (this.mode === 'door') {
      const next = stepDoor(this.door, { ...this.doorParams, force: [0, 0] }, DT)
      const acceleration = Math.abs(next.omega - this.door.omega) / DT
      return Math.abs(this.door.omega) < 1e-3 && (acceleration < 5e-2 || this.limited)
    }
    const { x, v } = this.compliant
    return Math.hypot(...v) < 1e-4 && Math.hypot(x[0] - HOME[0], x[1] - HOME[1]) < 1e-4
  }

  /** Plain words for what the arm is doing. */
  get status() {
    if (this.limited) return this.mode === 'door' ? 'At the door stop' : 'At the limit of its reach'
    if (Math.hypot(...this.force) > 0.05) return 'Being pushed'
    return Math.hypot(...this.velocity) > 5e-3 ? 'Moving' : 'At rest'
  }

  /** Response to a push in each direction, and where estimation error lands. Null when not shown. */
  get ellipses() {
    if (this.mode === 'door') return { gamma: null, arm: null, error: null }
    const q = inverseKinematics(this.position)
    const arm = taskInverseInertia(q)
    if (this.mode === 'inertia')
      return { gamma: ellipse(mul(this.gamma, arm), 75, Math.sqrt), arm: null, error: null }
    const gamma = ellipse(this.gamma, 95)
    if (this.mode === 'directional') return { gamma, arm: ellipse(arm, 75, Math.sqrt), error: null }
    const scale = 140 * Math.max(this.params.errorMagnitude, 0.05)
    return { gamma, arm: null, error: ellipse(errorSpread(this.gamma, q), scale, Math.sqrt) }
  }
}

/**
 * Axes to draw for a symmetric matrix: length = scale · f(eigenvalue), kept visible and on screen.
 * @param {Mat2} A @param {number} scale @param {(l: number) => number} [f]
 */
function ellipse(A, scale, f = (l) => l) {
  const { major, minor, angle } = eigenSym(A)
  const size = (/** @type {number} */ l) => Math.min(180, Math.max(2.5, scale * f(Math.max(l, 0))))
  return { rx: size(major), ry: size(minor), angle: deg(angle) }
}

/** What the inertia slider means in words. @param {number} alpha */
export function inertiaInWords(alpha) {
  if (alpha < 0.005) return 'cannot be pushed away'
  const ratio = 1 / alpha
  if (Math.abs(ratio - 1) < 0.03) return 'the arm’s own inertia'
  return `${ratio < 10 ? ratio.toFixed(1) : ratio.toFixed(0)}× the arm’s own inertia`
}
