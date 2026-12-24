// @ts-check
// What the simulated arm is asked to do in each part of the homepage. Pure state and maths: the page
// feeds in forces and draws the result, and the tests run it without a browser.
import {
  add,
  apply,
  clampNorm,
  directionalCompliance,
  dot,
  forwardKinematics,
  jacobian,
  norm,
  rotationError,
  scale,
  step,
  sub
} from './dynamics.js'
import { HOME } from './gen3-model.js'
import { jerk, sample } from './min-jerk.js'

/** @typedef {import('./gen3-model.js').Vec3} Vec3 */
/** @typedef {import('./dynamics.js').Push} Push */
/** @typedef {'hero' | 'move' | 'yield' | 'partner'} Mode */
/** @typedef {'all' | 'line' | 'door'} Compliance */

export const DT = 1 / 240
const BASE = /** @type {Vec3} */ ([0, 0, 0])
/** Tool pointing forward, camera up. */
const FORWARD = forwardKinematics(HOME)[7].R
/** Tool pointing at the floor. */
const DOWN = [0, 1, 0, 1, 0, 0, 0, 0, -1]

/** @type {Record<'hero' | 'move', { points: Vec3[], time: number, rest: number }>} */
export const TOURS = {
  hero: {
    points: [
      [0.5, 0.16, 0.5],
      [0.42, -0.2, 0.34],
      [0.58, -0.04, 0.62]
    ],
    time: 3.4,
    rest: 0.5
  },
  move: {
    points: [
      [0.5, 0.3, 0.32],
      [0.5, -0.3, 0.56]
    ],
    time: 2.8,
    rest: 1
  }
}
const YIELD_AT = /** @type {Vec3} */ ([0.46, 0, 0.45])
export const HOLE = { x: 0.5, y: 0, top: 0.14, clearance: 0.007 }
export const PEG_LENGTH = 0.15
const HOVER = 0.42
const VIRTUAL_MASS = 3
const RIGID = directionalCompliance([1, 0, 0], 0, 0)
const SEATED = 0.19
/** Shoulder to wrist, in metres: the arm is straight at 0.735 and is held back from there on. */
const REACH = 0.67
const FLOOR = 0.07
/** Seconds allowed per radian the tool has to turn between chapters. */
const TURNING = 1.9
const DOOR_ARC = {
  hinge: /** @type {[number, number]} */ ([0.46, 0.36]),
  radius: 0.36,
  limit: 0.85
}

/** @param {number} theta @returns {Vec3} */
const doorHandle = (theta) => [
  DOOR_ARC.hinge[0] + DOOR_ARC.radius * Math.sin(theta),
  DOOR_ARC.hinge[1] - DOOR_ARC.radius * Math.cos(theta),
  YIELD_AT[2]
]
/** @param {number[]} R @param {number} a turn about the vertical @returns {number[]} */
const turned = (R, a) => {
  const c = Math.cos(a),
    s = Math.sin(a)
  return [
    c * R[0] - s * R[3],
    c * R[1] - s * R[4],
    c * R[2] - s * R[5],
    s * R[0] + c * R[3],
    s * R[1] + c * R[4],
    s * R[2] + c * R[5],
    R[6],
    R[7],
    R[8]
  ]
}

export class Behaviour {
  constructor() {
    this.q = [...HOME]
    this.dq = new Array(7).fill(0)
    this.frames = forwardKinematics(this.q)
    /** @type {Vec3} */
    this.velocity = [0, 0, 0]
    /** @type {Vec3} */
    this.response = [0, 0, 0]
    this.time = 0

    /** @type {Mode} */
    this.mode = 'hero'
    /** Seconds left of the move into this chapter. */
    this.arriving = 0
    /** Let the arm start new movements on its own. Off when reduced motion is requested. */
    this.autonomous = true

    // Minimum-jerk reference: target, time to go, and the acceleration it currently commands.
    this.leg = 0
    /** @type {Vec3} */
    this.target = this.x
    this.toGo = 0
    this.waited = 0
    /** @type {Vec3} */
    this.a = [0, 0, 0]
    /** The movement as first planned, to compare with what happens. */
    this.plan = { from: this.x, target: this.x, time: 1, started: 0 }

    /** @type {Compliance} */
    this.compliance = 'all'
    this.amount = 1
    this.lineAngle = 0
    this.door = { theta: 0, omega: 0, engaged: 0 }

    this.solo = false
    this.phase = 0
    this.inserted = 0
    this.attempts = 0
    /** @type {Vec3} */
    this.helper = [0, 0, 0]
    /** @type {Vec3} */
    this.partner = [0, 0, 0]
  }

  /** @returns {Vec3} */
  get x() {
    return this.frames[7].p
  }

  /** Which way the tool lies from the base, about the vertical. */
  get heading() {
    const [x, y] = this.x
    // Close to the base the direction means little and changes fast.
    return Math.atan2(y, Math.max(x, 0.25))
  }

  /** Direction the arm may yield in when only one is allowed. @returns {Vec3} */
  get line() {
    return [0, Math.cos(this.lineAngle), Math.sin(this.lineAngle)]
  }

  /** How far down the tool may go: in the last chapter it carries the part. */
  get lowest() {
    return this.mode === 'partner' ? PEG_LENGTH + 0.01 : FLOOR
  }

  /** @param {Mode} mode */
  enter(mode) {
    if (mode === this.mode) return
    this.mode = mode
    this.a = [0, 0, 0]
    this.waited = 0
    this.leg = 0
    this.door = { theta: 0, omega: 0, engaged: 0 }
    this.phase = 0
    this.inserted = 0
    // Turning the tool takes the wrist time: up to three seconds from facing forward to pointing down.
    const turn = norm(rotationError(this.frames[7].R, mode === 'partner' ? DOWN : FORWARD))
    const time = Math.max(1.8, TURNING * turn)
    if (mode === 'hero' || mode === 'move') this.depart(TOURS[mode].points[0], time)
    if (mode === 'yield') this.depart(YIELD_AT, time)
    if (mode === 'partner') this.approach(time)
    this.arriving = time
  }

  /** @param {Vec3} target @param {number} time */
  depart(target, time) {
    this.target = target
    this.toGo = time
    this.waited = 0
    this.plan = { from: this.x, target, time, started: this.time }
  }

  /** Start from a new offset above the hole. */
  approach(time = 1.8) {
    const side = this.attempts % 2 ? 1 : -1
    this.phase = 0
    this.inserted = 0
    this.depart([HOLE.x - 0.05 * side, HOLE.y + 0.17 * side, HOVER], time)
  }

  /** @param {boolean} solo the visitor plays one partner */
  setSolo(solo) {
    this.solo = solo
    this.attempts++
    this.approach()
  }

  /** @param {Compliance} kind */
  setCompliance(kind) {
    this.compliance = kind
    this.door = { theta: 0, omega: 0, engaged: 0 }
    this.a = [0, 0, 0]
    this.depart(YIELD_AT, 0.9)
  }

  /** The path from here to the target, recomputed from the current state. @param {number} n @returns {Vec3[]} */
  ahead(n) {
    const from = { x: this.x, v: this.velocity, a: this.a }
    return Array.from(
      { length: n },
      (_, i) => sample(from, this.target, this.toGo, (this.toGo * i) / (n - 1)).x
    )
  }

  /** One minimum-jerk step toward the target. @param {boolean} disturbed @returns {Vec3} */
  glide(disturbed) {
    // A push takes time away from the movement: always leave enough to recover without hurrying.
    const unhurried = disturbed ? Math.max(1.1, 4.5 * norm(sub(this.target, this.x))) : 0.4
    this.toGo = Math.max(this.toGo - DT, unhurried)
    const j = jerk({ x: this.x, v: this.velocity, a: this.a }, this.target, this.toGo)
    this.a = clampNorm(add(this.a, scale(clampNorm(j, 60), DT)), 6)
    return this.a
  }

  /** @param {Vec3} goal @param {number} k @returns {Vec3} spring to a fixed goal, critically damped */
  hold(goal, k) {
    return sub(scale(sub(goal, this.x), k), scale(this.velocity, 2 * Math.sqrt(k)))
  }

  /**
   * While someone keeps hold of the arm, lean toward the target without insisting. Replanning
   * against a hand that does not let go would build up effort and set the arm swinging.
   * @returns {Vec3}
   */
  lean() {
    this.toGo = Math.max(1.1, 4.5 * norm(sub(this.target, this.x)))
    const wanted = sub(clampNorm(scale(sub(this.target, this.x), 9), 3), scale(this.velocity, 6))
    this.a = clampNorm(add(this.a, scale(sub(wanted, this.a), 0.06)), 6)
    return this.a
  }

  /**
   * Keeps the tool off the floor, and the arm short of fully stretched, where it could no longer
   * move smoothly.
   * @returns {Vec3}
   */
  restrain() {
    const low = this.lowest - this.x[2]
    /** @type {Vec3} */
    const up = low > 0 ? [0, 0, 1500 * low - 70 * this.velocity[2]] : BASE
    const arm = sub(this.frames[5].p, this.frames[1].p)
    const length = norm(arm)
    if (length < REACH) return up
    const outward = scale(arm, 1 / length)
    return add(up, scale(outward, -1500 * (length - REACH) - 70 * dot(this.velocity, outward)))
  }

  /** The floor pushing back on the elbow, wrist and tool. @returns {Push[]} */
  floor() {
    return [3, 5, 7].flatMap((i) => {
      const { p } = this.frames[i]
      const low = (i === 7 ? this.lowest : FLOOR) - p[2]
      if (low <= 0) return []
      const link = Math.min(i, 6)
      const fall = apply(jacobian(this.frames, p, link), this.dq)[2]
      return [{ point: p, link, force: /** @type {Vec3} */ ([0, 0, 900 * low - 25 * fall]) }]
    })
  }

  /** Advance by DT. @param {Push[]} pushes @param {boolean} [held] by a hand that may not let go */
  tick(pushes, held = false) {
    this.time += DT
    const pushed = pushes.some((p) => norm(p.force) > 1)
    /** @type {Vec3} */
    let acceleration = BASE
    let gamma = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    let orientation = FORWARD
    let applied = pushes
    let nullCompliance = 0.5
    let follow = 0
    let posture = HOME
    /** @type {number | undefined} */
    let sweep // how fast the arm turns about its base, for the wrist and posture to follow
    this.arriving -= DT
    const turnLimit = this.arriving > 0 ? 0.15 : Infinity
    const byForearm = held && pushes.some((p) => p.link < 5)

    if (this.mode === 'hero' || this.mode === 'move') {
      const tour = TOURS[this.mode]
      acceleration = held ? this.lean() : this.glide(pushed)
      const there = norm(sub(this.target, this.x)) < 0.012 && norm(this.velocity) < 0.03
      this.waited = there && !pushed ? this.waited + DT : 0
      if (this.autonomous && this.waited > tour.rest) this.next()
    } else if (this.mode === 'yield') {
      const settled = this.time - this.plan.started > this.plan.time
      if (!settled) {
        acceleration = this.glide(false)
        gamma = directionalCompliance([1, 0, 0], 0, 0)
      } else if (this.compliance === 'door') {
        const door = this.door
        door.engaged = 1
        /** @type {Vec3} */
        const tangent = [Math.cos(door.theta), Math.sin(door.theta), 0]
        const force = pushes.reduce((s, p) => s + dot(p.force, tangent), 0)
        // amount: 0 is a light door, 2 a heavy one.
        const inertia = 0.35 + 1.1 * this.amount
        const friction = 0.35 + 0.5 * this.amount
        const torque =
          DOOR_ARC.radius * force -
          0.9 * door.omega * inertia -
          friction * Math.tanh(door.omega / 0.03)
        const alpha = torque / inertia
        const stop = Math.max(0, Math.abs(door.theta) - DOOR_ARC.limit) * Math.sign(door.theta)
        const swing = alpha - 600 * stop - (stop ? 30 * door.omega : 0)
        const r = DOOR_ARC.radius
        /** @type {Vec3} */
        const inward = [-Math.sin(door.theta), Math.cos(door.theta), 0]
        acceleration = add(
          add(scale(tangent, r * swing), scale(inward, r * door.omega ** 2)),
          add(
            scale(sub(doorHandle(door.theta), this.x), 250),
            scale(sub(scale(tangent, r * door.omega), this.velocity), 32)
          )
        )
        gamma = directionalCompliance([1, 0, 0], 0, 0)
        orientation = turned(FORWARD, door.theta)
      } else {
        acceleration = this.hold(YIELD_AT, 24)
        gamma =
          this.compliance === 'line'
            ? directionalCompliance(
                this.line,
                byForearm ? Math.min(1, this.amount) : this.amount,
                0
              )
            : directionalCompliance([1, 0, 0], this.amount, this.amount)
        if (byForearm && this.compliance === 'all') follow = Math.min(1, this.amount)
      }
    } else {
      orientation = DOWN
      ;({ acceleration, gamma, applied } = this.insert(pushes, pushed, held))
      nullCompliance = 0
    }

    if (this.mode !== 'yield' || this.arriving > 0) {
      // The tool turns with the arm. Kept facing one way, the wrist would have to spin faster than
      // its motors allow, and the arm would leave the planned path with nobody touching it.
      const [x, y] = this.x
      const heading = this.heading
      orientation = turned(orientation, heading)
      posture = [-heading, ...HOME.slice(1)]
      if (!held)
        sweep = (x * this.velocity[1] - y * this.velocity[0]) / Math.max(x * x + y * y, 0.06)
    }
    // Held by the forearm or upper arm, the arm goes along with the hand instead of steering the
    // tool: doing both can send the forearm against the hand.
    if (byForearm) {
      nullCompliance = 1
      if (this.mode !== 'yield' && !(this.mode === 'partner' && this.solo)) follow = 1
      posture = this.q
      if (follow) applied = [...applied, ...this.floor()]
    }
    acceleration = add(acceleration, this.restrain())
    const out = step(
      this.q,
      this.dq,
      {
        acceleration,
        orientation,
        gamma,
        pushes: applied,
        posture,
        nullCompliance,
        follow,
        sweep,
        turnLimit
      },
      DT
    )
    this.q = out.q
    this.dq = out.dq
    this.frames = forwardKinematics(this.q)
    this.velocity = /** @type {Vec3} */ (apply(jacobian(this.frames, this.x), this.dq).slice(0, 3))
    if (this.door.engaged) {
      // The door is wherever the arm has carried its handle, so joint speed limits slow it too.
      const dx = this.x[0] - DOOR_ARC.hinge[0],
        dy = DOOR_ARC.hinge[1] - this.x[1]
      this.door.theta = Math.atan2(dx, dy)
      this.door.omega = (this.velocity[0] * dy + this.velocity[1] * dx) / (dx * dx + dy * dy)
    }
    this.response =
      this.mode === 'yield' && this.compliance === 'door'
        ? scale([Math.cos(this.door.theta), Math.sin(this.door.theta), 0], this.door.omega * 3)
        : out.retained
  }

  /** Start the next leg of the tour. */
  next() {
    if (this.mode !== 'hero' && this.mode !== 'move') return
    const { points, time } = TOURS[this.mode]
    this.leg = (this.leg + 1) % points.length
    this.depart(points[this.leg], time)
  }

  /**
   * The two-person insertion. In the demonstration both partners are scripted; with a visitor, a
   * simple rule stands in for the partner who guides the arm. Neither is the trained policy.
   * @param {Push[]} pushes @param {boolean} pushed @param {boolean} held
   */
  insert(pushes, pushed, held) {
    /** @type {Vec3} */
    const off = [HOLE.x - this.x[0], HOLE.y - this.x[1], 0]
    const lateral = norm(off)
    const tip = this.x[2] - PEG_LENGTH
    const depth = HOLE.top - tip
    this.inserted = Math.max(0, Math.min(1, depth / (HOLE.top - (SEATED - PEG_LENGTH))))
    const gamma = directionalCompliance([1, 0, 0], 0.75, 0.75)
    this.helper = this.partner = BASE

    const starting = this.phase === 0
    if (starting) {
      const acceleration = this.glide(false)
      const there = norm(sub(this.target, this.x)) < 0.015
      this.waited = there && !held ? this.waited + DT : 0
      if (this.waited > (this.solo ? 0.05 : 0.7) && (this.autonomous || this.solo)) this.go(1)
      return {
        acceleration,
        gamma: this.solo ? gamma : [0, 0, 0, 0, 0, 0, 0, 0, 0],
        applied: pushes
      }
    }

    if (!this.solo) {
      // Over the hole, down, wait, back up.
      const acceleration = held ? this.lean() : this.glide(pushed)
      const swing = Math.sin(this.time * 5.2)
      if (this.phase === 1) {
        this.helper = add(scale(off, 120), [0, 0, 3])
        this.partner = add(scale(off, 55), [3.5 * swing, 5 * swing, -4])
      } else if (this.phase === 2) {
        this.helper = [2 * swing, 0, -8]
        this.partner = [0, 3 * swing, -16]
      }
      this.helper = clampNorm(this.helper, 22)
      this.partner = clampNorm(this.partner, 22)
      const arrived = norm(sub(this.target, this.x)) < 0.006
      // The demonstration waits while a visitor holds the arm.
      this.waited = arrived && !held ? this.waited + DT : 0
      if (this.phase === 1 && this.waited > 0.15) this.go(2)
      else if (this.phase === 2 && this.waited > 1.1) this.go(3)
      else if (this.phase === 3 && this.waited > 0.2) this.restart()
      return { acceleration, gamma, applied: pushes }
    }

    if (this.phase === 3) {
      const acceleration = this.glide(false)
      if (norm(sub(this.target, this.x)) < 0.02) this.restart()
      return { acceleration, gamma, applied: [] }
    }
    // The visitor moves the part; the arm adds a pull toward the hole and otherwise floats. The tool
    // answers like a mass that is equal in every direction: with the arm's own inertia, pressing down
    // would also slide the part sideways, off the hole.
    const inside = depth > 0.002 && lateral < HOLE.clearance * 3
    const hand = pushes.reduce((sum, p) => (p.link < 5 ? sum : add(sum, p.force)), BASE)
    this.helper = clampNorm(scale(off, lateral < 0.06 ? 320 : 120), 14)
    /** @type {Vec3} */
    let acceleration = add(
      add(scale(hand, 1 / VIRTUAL_MASS), scale(this.helper, pushed || inside ? 0.45 : 0.12)),
      scale(this.velocity, -7)
    )
    if (!pushed && !inside) acceleration = add(acceleration, [0, 0, 5 * (HOVER - 0.06 - this.x[2])])
    // Contact: the block stops the part unless it is over the hole. The hole has a bevelled edge that
    // draws the part in when it lands slightly off, and walls that then guide it down.
    if (depth > 0) {
      if (lateral < HOLE.clearance) this.seated = true
      if (this.seated || lateral < HOLE.clearance * 3) {
        const [vx, vy] = this.velocity
        acceleration = add(acceleration, add(scale(off, 2500), [-80 * vx, -80 * vy, 0]))
      }
      if (!this.seated)
        acceleration = add(acceleration, [0, 0, 2500 * depth - 60 * Math.min(0, this.velocity[2])])
    } else this.seated = false
    const bottom = SEATED - this.x[2]
    if (bottom > 0)
      acceleration = add(acceleration, [0, 0, 2500 * bottom - 60 * Math.min(0, this.velocity[2])])
    this.waited = this.inserted > 0.9 ? this.waited + DT : 0
    if (this.waited > 1.1) this.go(3)
    return { acceleration, gamma: RIGID, applied: pushes }
  }

  /** @param {number} phase */
  go(phase) {
    this.phase = phase
    this.a = [0, 0, 0]
    this.waited = 0
    const over = /** @type {Vec3} */ ([HOLE.x, HOLE.y, HOLE.top + PEG_LENGTH + 0.03])
    if (phase === 1) this.depart(over, 2.2)
    if (phase === 2) this.depart([HOLE.x, HOLE.y, SEATED], 1.7)
    if (phase === 3) this.depart([HOLE.x, HOLE.y, HOVER], 1.5)
  }

  restart() {
    this.attempts++
    this.approach()
  }
}
