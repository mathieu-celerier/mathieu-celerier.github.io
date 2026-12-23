// @ts-check
// Kinova Gen3 (7 joints, with vision module): joint frames, link masses and inertias from Kinova's
// published kortex_description package. Copyright (c) 2018, Kinova inc., BSD 3-Clause; see
// src/assets/robot/LICENSE.

/** @typedef {[number, number, number]} Vec3 */
/**
 * `xyz`/`roll` place the joint frame in its parent (every fixed rotation is about x); the joint turns
 * about its own z. Inertia is [ixx, ixy, ixz, iyy, iyz, izz] at the centre of mass.
 * @typedef {{ xyz: Vec3, roll: number, com: Vec3, mass: number, inertia: number[], limit: number, speed: number }} Joint
 */

const H = Math.PI / 2

/** @type {Joint[]} */
export const JOINTS = [
  {
    xyz: [0, 0, 0.15643],
    roll: Math.PI,
    com: [-2.3e-5, -0.010364, -0.07336],
    mass: 1.3773,
    inertia: [0.00457, 1e-6, 2e-6, 0.004831, 0.000448, 0.001409],
    limit: Infinity,
    speed: 1.3963
  },
  {
    xyz: [0, 0.005375, -0.12838],
    roll: H,
    com: [-4.4e-5, -0.09958, -0.013278],
    mass: 1.1636,
    inertia: [0.011088, 5e-6, 0, 0.001072, -0.000691, 0.011255],
    limit: 2.24,
    speed: 1.3963
  },
  {
    xyz: [0, -0.21038, -0.006375],
    roll: -H,
    com: [-4.4e-5, -0.006641, -0.117892],
    mass: 1.1636,
    inertia: [0.010932, 0, -7e-6, 0.011127, 0.000606, 0.001043],
    limit: Infinity,
    speed: 1.3963
  },
  {
    xyz: [0, 0.006375, -0.21038],
    roll: H,
    com: [-1.8e-5, -0.075478, -0.015006],
    mass: 0.9302,
    inertia: [0.008147, -1e-6, 0, 0.000631, -0.0005, 0.008316],
    limit: 2.57,
    speed: 1.3963
  },
  {
    xyz: [0, -0.20843, -0.006375],
    roll: -H,
    com: [1e-6, -0.009432, -0.063883],
    mass: 0.6781,
    inertia: [0.001596, 0, 0, 0.001607, 0.000256, 0.000399],
    limit: Infinity,
    speed: 1.2218
  },
  {
    xyz: [0, 0.00017505, -0.10593],
    roll: H,
    com: [1e-6, -0.045483, -0.00965],
    mass: 0.6781,
    inertia: [0.001641, 0, 0, 0.00041, -0.000278, 0.001641],
    limit: 2.09,
    speed: 1.2218
  },
  {
    xyz: [0, -0.10593, -0.00017505],
    roll: -H,
    com: [0.000281, 0.011402, -0.029798],
    mass: 0.5,
    inertia: [0.000587, 3e-6, 3e-6, 0.000369, -0.000118, 0.000609],
    limit: Infinity,
    speed: 1.2218
  }
]

/** Tool flange in the last link's frame; its z axis points out of the arm. */
export const TOOL = { xyz: /** @type {Vec3} */ ([0, 0, -0.061525]), roll: Math.PI }

/** Kinova's "home" posture. */
export const HOME = [0, 0.2618, Math.PI, -2.2689, 0, 0.9599, H]
