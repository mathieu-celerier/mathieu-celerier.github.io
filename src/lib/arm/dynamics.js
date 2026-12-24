// @ts-check
// Rigid-body model of the arm and the task-level response to a push:
//   ẍ = ẍ_ref + Γ J M⁻¹ τ_ext,   q̈ = J̄(ẍ − J̇q̇) + N(M⁻¹ τ_ext + posture)
// Gravity is assumed compensated, as on the real torque-controlled arm. This is a simplified
// illustration: joint limits act as soft springs instead of constraints in an optimization.
import { JOINTS, TOOL } from './gen3-model.js'

/** @typedef {import('./gen3-model.js').Vec3} Vec3 */
/** Row-major 3×3. @typedef {number[]} Mat3 */
/** @typedef {{ R: Mat3, p: Vec3 }} Frame */

const N = 7

/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/** @param {Vec3} a @param {number} s @returns {Vec3} */
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
/** @param {Vec3} a @param {Vec3} b */
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
/** @param {Vec3} a */
export const norm = (a) => Math.hypot(a[0], a[1], a[2])
/** @param {Vec3} a @param {Vec3} b @returns {Vec3} */
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
]
/** @param {Vec3} a @param {number} max @returns {Vec3} */
export const clampNorm = (a, max) => {
  const n = norm(a)
  return n > max ? scale(a, max / n) : a
}
/** @param {Mat3} R @param {Vec3} v @returns {Vec3} */
export const rotate = (R, v) => [
  R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
  R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
  R[6] * v[0] + R[7] * v[1] + R[8] * v[2]
]
/** @param {Mat3} R @param {Vec3} v @returns {Vec3} */
export const rotateBack = (R, v) => [
  R[0] * v[0] + R[3] * v[1] + R[6] * v[2],
  R[1] * v[0] + R[4] * v[1] + R[7] * v[2],
  R[2] * v[0] + R[5] * v[1] + R[8] * v[2]
]
/** @param {Mat3} A @param {Mat3} B @returns {Mat3} */
export const mul3 = (A, B) => {
  const C = new Array(9)
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      C[3 * i + j] = A[3 * i] * B[j] + A[3 * i + 1] * B[3 + j] + A[3 * i + 2] * B[6 + j]
  return C
}

/** @param {number} roll @param {number} q @returns {Mat3} Rx(roll)·Rz(q) */
const jointRotation = (roll, q) => {
  const c = Math.cos(q),
    s = Math.sin(q),
    cr = Math.cos(roll),
    sr = Math.sin(roll)
  return [c, -s, 0, cr * s, cr * c, -sr, sr * s, sr * c, cr]
}

/** World frames of the seven moving links, then the tool. @param {number[]} q @returns {Frame[]} */
export function forwardKinematics(q) {
  /** @type {Frame[]} */
  const frames = []
  /** @type {Frame} */
  let f = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], p: [0, 0, 0] }
  for (let i = 0; i < N; i++) {
    const j = JOINTS[i]
    f = { p: add(f.p, rotate(f.R, j.xyz)), R: mul3(f.R, jointRotation(j.roll, q[i])) }
    frames.push(f)
  }
  frames.push({ p: add(f.p, rotate(f.R, TOOL.xyz)), R: mul3(f.R, jointRotation(TOOL.roll, 0)) })
  return frames
}

/** @param {Frame} f @returns {Vec3} joint axis, the frame's z column */
const axis = (f) => [f.R[2], f.R[5], f.R[8]]

/**
 * Linear Jacobian (3×7) of a point fixed on link `link`, then the angular part (3×7).
 * @param {Frame[]} frames @param {Vec3} point @param {number} link
 */
export function jacobian(frames, point, link = N - 1) {
  const J = Array.from({ length: 6 }, () => new Array(N).fill(0))
  for (let i = 0; i <= Math.min(link, N - 1); i++) {
    const z = axis(frames[i])
    const v = cross(z, sub(point, frames[i].p))
    for (let k = 0; k < 3; k++) {
      J[k][i] = v[k]
      J[k + 3][i] = z[k]
    }
  }
  return J
}

/** Joint-space inertia. @param {Frame[]} frames */
export function massMatrix(frames) {
  const M = Array.from({ length: N }, () => new Array(N).fill(0))
  for (let l = 0; l < N; l++) {
    const { com, mass, inertia: I } = JOINTS[l]
    const R = frames[l].R
    const J = jacobian(frames, add(frames[l].p, rotate(R, com)), l)
    const world = mul3(mul3(R, [I[0], I[1], I[2], I[1], I[3], I[4], I[2], I[4], I[5]]), [
      R[0],
      R[3],
      R[6],
      R[1],
      R[4],
      R[7],
      R[2],
      R[5],
      R[8]
    ])
    for (let a = 0; a <= l; a++) {
      const Iw = rotate(world, [J[3][a], J[4][a], J[5][a]])
      for (let b = a; b <= l; b++) {
        const m =
          mass * (J[0][a] * J[0][b] + J[1][a] * J[1][b] + J[2][a] * J[2][b]) +
          Iw[0] * J[3][b] +
          Iw[1] * J[4][b] +
          Iw[2] * J[5][b]
        M[a][b] += m
        if (a !== b) M[b][a] += m
      }
    }
  }
  return M
}

/** Inverse of a symmetric positive-definite matrix (Gauss–Jordan). @param {number[][]} A */
export function inverse(A) {
  const n = A.length
  const W = A.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let best = c
    for (let r = c + 1; r < n; r++) if (Math.abs(W[r][c]) > Math.abs(W[best][c])) best = r
    if (best !== c) [W[c], W[best]] = [W[best], W[c]]
    const d = W[c][c]
    for (let k = c; k < 2 * n; k++) W[c][k] /= d
    for (let r = 0; r < n; r++) {
      const g = W[r][c]
      if (r === c || g === 0) continue
      for (let k = c; k < 2 * n; k++) W[r][k] -= g * W[c][k]
    }
  }
  return W.map((row) => row.slice(n))
}

/** @param {number[][]} A @param {number[]} v */
export const apply = (A, v) => A.map((row) => row.reduce((s, a, i) => s + a * v[i], 0))
/** @param {number[][]} A @param {number[]} v */
export const applyT = (A, v) => A[0].map((_, j) => A.reduce((s, row, i) => s + row[j] * v[i], 0))
/** @param {number[][]} A @param {number[][]} B */
export const mul = (A, B) =>
  A.map((row) => B[0].map((_, j) => row.reduce((s, a, k) => s + a * B[k][j], 0)))
/** @param {number[][]} A */
export const transpose = (A) => A[0].map((_, j) => A.map((row) => row[j]))

/** Rotation vector taking R to Rd, in the world frame. @param {Mat3} R @param {Mat3} Rd @returns {Vec3} */
export function rotationError(R, Rd) {
  const E = mul3(Rd, [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]])
  /** @type {Vec3} */
  const w = [(E[7] - E[5]) / 2, (E[2] - E[6]) / 2, (E[3] - E[1]) / 2]
  const s = norm(w),
    c = (E[0] + E[4] + E[8] - 1) / 2
  // Beyond 90° the sine shrinks again; scaling by the angle keeps the pull consistent.
  return s < 1e-6 ? w : scale(w, Math.atan2(s, c) / s)
}

/** Γ as a 3×3 that yields by `along` on one axis and `across` elsewhere. @param {Vec3} n @param {number} along @param {number} across @returns {Mat3} */
export function directionalCompliance(n, along, across) {
  const g = along - across
  return [
    across + g * n[0] * n[0],
    g * n[0] * n[1],
    g * n[0] * n[2],
    g * n[1] * n[0],
    across + g * n[1] * n[1],
    g * n[1] * n[2],
    g * n[2] * n[0],
    g * n[2] * n[1],
    across + g * n[2] * n[2]
  ]
}

/**
 * @typedef {{ point: Vec3, link: number, force: Vec3 }} Push point in world coordinates, on link `link`
 * @typedef {{
 *   acceleration: Vec3,
 *   orientation: Mat3,
 *   gamma: Mat3,
 *   pushes: Push[],
 *   posture: number[],
 *   nullCompliance?: number,
 *   follow?: number,
 *   turnLimit?: number,
 *   sweep?: number
 * }} Command follow: at 0 the tool does its task, at 1 the whole arm just goes along
 *   with the push. turnLimit: largest orientation error acted on, which bounds how fast the tool turns.
 *   sweep: speed at which the posture itself turns about the base
 */

/**
 * Joint accelerations, with the parts the page draws.
 * @param {number[]} q @param {number[]} dq @param {Command} cmd
 */
export function solve(q, dq, cmd) {
  const frames = forwardKinematics(q)
  const tool = frames[N]
  const J = jacobian(frames, tool.p)
  const Minv = inverse(massMatrix(frames))
  const twist = apply(J, dq)

  const tau = new Array(N).fill(0)
  for (const push of cmd.pushes) {
    const t = applyT(jacobian(frames, push.point, push.link).slice(0, 3), push.force)
    for (let i = 0; i < N; i++) tau[i] += t[i]
  }
  const free = apply(Minv, tau)
  const induced = /** @type {Vec3} */ (apply(J, free).slice(0, 3))
  const retained = rotate(cmd.gamma, induced)

  // J̇q̇ by a finite difference along the current velocity.
  const h = 1e-4
  const ahead = forwardKinematics(q.map((v, i) => v + dq[i] * h))
  const drift = apply(jacobian(ahead, ahead[N].p), dq).map((v, i) => (v - twist[i]) / h)

  const err = clampNorm(rotationError(tool.R, cmd.orientation), cmd.turnLimit ?? Infinity)
  const wanted = [
    ...add(cmd.acceleration, retained),
    ...[0, 1, 2].map((i) => 60 * err[i] - 16 * (twist[i + 3] - (i === 2 ? (cmd.sweep ?? 0) : 0)))
  ].map((v, i) => v - drift[i])

  const JMi = mul(J, Minv)
  const mobility = mul(JMi, transpose(J))
  // With the wrist straight, joints 5 and 7 turn about the same axis and would race to correct the
  // smallest tilt. Near there, be less strict about the tool's angle and keep to its position.
  const straight = Math.max(0, 1 - (q[5] / 0.4) ** 2) ** 2
  for (let i = 0; i < 6; i++) mobility[i][i] += i < 3 ? 2e-4 : 2e-2 + 10 * straight
  const Lambda = inverse(mobility)
  const task = applyT(JMi, apply(Lambda, wanted))

  const loose = q.map((v, i) => {
    // The first joint's axis points down, so it turns the other way.
    const rate = i === 0 ? -(cmd.sweep ?? 0) : 0
    let a = (cmd.nullCompliance ?? 1) * free[i] + 9 * (cmd.posture[i] - v) - 9 * (dq[i] - rate)
    const over = Math.abs(v) - (JOINTS[i].limit - 0.15)
    if (over > 0) a -= Math.sign(v) * over * 400
    return a
  })
  const projected = applyT(JMi, apply(Lambda, apply(J, loose)))
  const follow = cmd.follow ?? 0
  return {
    ddq: task.map((v, i) => {
      const steered = v + loose[i] - projected[i]
      if (!follow) return steered
      // Only the arm's own mass and friction: no task, so nothing to fight.
      const over = Math.abs(q[i]) - (JOINTS[i].limit - 0.15)
      const stop = over > 0 ? Math.sign(q[i]) * over * 400 : 0
      const loosely = free[i] - 6 * dq[i] - stop
      return steered + follow * (loosely - steered)
    }),
    frames,
    velocity: /** @type {Vec3} */ (twist.slice(0, 3)),
    induced,
    retained
  }
}

/**
 * Semi-implicit Euler with the arm's own joint speed limits. All joints slow down together when one
 * reaches its limit: clipping them one by one would push the tool off its task.
 * @param {number[]} q @param {number[]} dq @param {Command} cmd @param {number} dt
 */
export function step(q, dq, cmd, dt) {
  const out = solve(q, dq, cmd)
  const free = dq.map((v, i) => v + out.ddq[i] * dt)
  const ratio = Math.max(1, ...free.map((v, i) => Math.abs(v) / JOINTS[i].speed))
  const nextDq = free.map((v) => v / ratio)
  return { ...out, q: q.map((v, i) => v + nextDq[i] * dt), dq: nextDq }
}
