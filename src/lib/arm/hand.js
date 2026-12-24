// @ts-check
// The visitor's hand, holding a point of the arm and pulling it toward the pointer.
import { add, apply, clampNorm, jacobian, scale, sub } from './dynamics.js'

/** @typedef {import('./gen3-model.js').Vec3} Vec3 */

const STIFFNESS = 150
const DAMPING = 25
const STRONGEST = 34
/** Seconds to reach the full force, so that grabbing never jerks the arm. */
const EASE = 0.25

/**
 * A spring to the pointer and a damper on the point's own velocity. Without the damper, or with a
 * force that lags behind the arm, holding the pointer still would keep the arm swinging.
 * @param {import('./dynamics.js').Frame[]} frames @param {number[]} dq
 * @param {{ point: Vec3, link: number, goal: Vec3, held: number }} grip held: seconds since the grab
 * @returns {Vec3}
 */
export function handForce(frames, dq, { point, link, goal, held }) {
  const velocity = /** @type {Vec3} */ (apply(jacobian(frames, point, link).slice(0, 3), dq))
  const pull = clampNorm(scale(sub(goal, point), STIFFNESS), STRONGEST)
  const force = add(pull, clampNorm(scale(velocity, -DAMPING), STRONGEST))
  return scale(force, Math.min(1, held / EASE))
}
