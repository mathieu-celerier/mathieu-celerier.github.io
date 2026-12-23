// @ts-check
// Minimum-jerk motion from any state: position, velocity and acceleration need not be zero, so the
// path can be recomputed from wherever a push has left the arm.

/** @typedef {import('./gen3-model.js').Vec3} Vec3 */
/** @typedef {{ x: Vec3, v: Vec3, a: Vec3 }} Motion */

/** Coefficients (x0, v0, a0/2, c3, c4, c5) reaching `target` at rest after T. @param {number} x @param {number} v @param {number} a @param {number} target @param {number} T */
export function coefficients(x, v, a, target, T) {
  const d = target - x - v * T - (a * T * T) / 2
  const dv = -v - a * T
  const da = -a
  return [
    x,
    v,
    a / 2,
    (10 * d - 4 * dv * T + (da * T * T) / 2) / T ** 3,
    (-15 * d + 7 * dv * T - da * T * T) / T ** 4,
    (6 * d - 3 * dv * T + (da * T * T) / 2) / T ** 5
  ]
}

/** @param {Motion} from @param {Vec3} target @param {number} T @param {number} t @returns {Motion} */
export function sample(from, target, T, t) {
  const s = Math.min(Math.max(t, 0), T)
  /** @type {Motion} */
  const out = { x: [0, 0, 0], v: [0, 0, 0], a: [0, 0, 0] }
  for (let i = 0; i < 3; i++) {
    const c = coefficients(from.x[i], from.v[i], from.a[i], target[i], T)
    out.x[i] = c[0] + s * (c[1] + s * (c[2] + s * (c[3] + s * (c[4] + s * c[5]))))
    out.v[i] = c[1] + s * (2 * c[2] + s * (3 * c[3] + s * (4 * c[4] + s * 5 * c[5])))
    out.a[i] = 2 * c[2] + s * (6 * c[3] + s * (12 * c[4] + s * 20 * c[5]))
  }
  return out
}

/** Jerk at the start of the minimum-jerk path from this state: the feedback form of the same law. @param {Motion} m @param {Vec3} target @param {number} T @returns {Vec3} */
export const jerk = (m, target, T) =>
  /** @type {Vec3} */ (
    m.x.map((x, i) => (60 * (target[i] - x)) / T ** 3 - (36 * m.v[i]) / T ** 2 - (9 * m.a[i]) / T)
  )
