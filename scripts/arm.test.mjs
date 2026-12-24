import assert from 'node:assert/strict'
import test from 'node:test'

import { Behaviour, HOLE, PEG_LENGTH } from '../src/lib/arm/behaviour.js'
import {
  add,
  apply,
  directionalCompliance,
  dot,
  forwardKinematics,
  inverse,
  jacobian,
  massMatrix,
  mul,
  norm,
  rotate,
  rotationError,
  solve,
  step,
  sub
} from '../src/lib/arm/dynamics.js'
import { HOME, JOINTS } from '../src/lib/arm/gen3-model.js'
import { handForce } from '../src/lib/arm/hand.js'
import { jerk, sample } from '../src/lib/arm/min-jerk.js'

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) < tol, `${msg ?? ''} ${a} vs ${b}`)
const eye = (g) => [g, 0, 0, 0, g, 0, 0, 0, g]
const tool = (q) => forwardKinematics(q)[7]
const bent = [0.3, 0.6, 2.8, -1.9, 0.2, 0.8, 1.2]

test('the arm stands where the published model puts it', () => {
  // Straight up: the sum of the link lengths along z.
  close(
    tool(new Array(7).fill(0)).p[2],
    0.15643 + 0.12838 + 0.42076 + 0.31436 + 0.10593 + 0.061525,
    1e-3
  )
  const home = tool(HOME)
  close(home.p[0], 0.456, 0.02)
  close(home.p[2], 0.434, 0.02)
})

test('the Jacobian matches finite differences', () => {
  const J = jacobian(forwardKinematics(bent), tool(bent).p)
  for (let i = 0; i < 7; i++) {
    const h = 1e-6
    const q = bent.map((v, k) => (k === i ? v + h : v))
    const dx = sub(tool(q).p, tool(bent).p)
    const dr = rotationError(tool(bent).R, tool(q).R)
    for (let k = 0; k < 3; k++) {
      close(J[k][i], dx[k] / h, 1e-5)
      close(J[k + 3][i], dr[k] / h, 1e-5)
    }
  }
})

test('the mass matrix is symmetric, positive and consistent with its inverse', () => {
  const M = massMatrix(forwardKinematics(bent))
  const I = mul(M, inverse(M))
  for (let i = 0; i < 7; i++)
    for (let j = 0; j < 7; j++) {
      close(M[i][j], M[j][i], 1e-12)
      close(I[i][j], i === j ? 1 : 0, 1e-9)
    }
  for (const v of [
    [1, 0, 0, 0, 0, 0, 0],
    [1, -1, 1, -1, 1, -1, 1],
    [0, 0, 0, 0, 0, 0, 1]
  ])
    assert.ok(apply(M, v).reduce((s, a, i) => s + a * v[i], 0) > 0)
})

const pushed = (gamma, force = [12, -8, 5]) => {
  const frames = forwardKinematics(bent)
  const out = solve(bent, new Array(7).fill(0), {
    acceleration: [0, 0, 0],
    orientation: frames[7].R,
    gamma,
    pushes: [{ point: frames[7].p, link: 6, force }],
    posture: bent
  })
  return { out, a: apply(jacobian(frames, frames[7].p), out.ddq).slice(0, 3) }
}

test('zero compliance holds the tool still under a push', () => {
  const { a, out } = pushed(eye(0))
  assert.ok(norm(a) < 0.02 * norm(out.induced), `${norm(a)}`)
})

test('unit compliance gives the arm’s own response to a push', () => {
  const { a, out } = pushed(eye(1))
  for (let i = 0; i < 3; i++) close(a[i], out.induced[i], 0.05 * norm(out.induced))
})

test('directional compliance only yields along its axis', () => {
  const n = [0.6, 0.8, 0]
  const { a } = pushed(directionalCompliance(n, 1, 0))
  const along = dot(a, n)
  assert.ok(Math.abs(along) > 0.1)
  assert.ok(
    norm(
      sub(
        a,
        n.map((v) => v * along)
      )
    ) <
      0.05 * Math.abs(along)
  )
})

test('a push on the elbow leaves a rigid task in place while the arm swings', () => {
  let q = [...HOME]
  let dq = new Array(7).fill(0)
  const start = tool(q)
  for (let i = 0; i < 200; i++) {
    const frames = forwardKinematics(q)
    const x = frames[7].p
    const v = apply(jacobian(frames, x), dq)
    ;({ q, dq } = step(
      q,
      dq,
      {
        acceleration: [0, 1, 2].map((k) => 40 * (start.p[k] - x[k]) - 12 * v[k]),
        orientation: start.R,
        gamma: eye(0),
        pushes: [{ point: frames[3].p, link: 2, force: [0, 25, 0] }],
        posture: HOME
      },
      1 / 240
    ))
  }
  assert.ok(norm(sub(tool(q).p, start.p)) < 0.01)
  assert.ok(norm(sub(forwardKinematics(q)[3].p, forwardKinematics(HOME)[3].p)) > 0.03)
  dq.forEach((v, i) => assert.ok(Math.abs(v) <= JOINTS[i].speed))
})

test('minimum-jerk motion starts from any state and arrives at rest', () => {
  const from = { x: [0.1, 0.2, 0.3], v: [0.4, -0.2, 0], a: [1, 0, -1] }
  const target = [0.5, -0.1, 0.4]
  const a = sample(from, target, 1.6, 0)
  const b = sample(from, target, 1.6, 1.6)
  for (let i = 0; i < 3; i++) {
    close(a.x[i], from.x[i], 1e-12)
    close(a.v[i], from.v[i], 1e-12)
    close(a.a[i], from.a[i], 1e-12)
    close(b.x[i], target[i], 1e-9)
    close(b.v[i], 0, 1e-9)
    close(b.a[i], 0, 1e-9)
  }
})

test('the feedback form agrees with the planned path', () => {
  const from = { x: [0, 0, 0], v: [0.3, 0, -0.1], a: [0, 0.5, 0] }
  const target = [0.4, 0.2, -0.1]
  const h = 1e-5
  const planned = sub(sample(from, target, 1.2, h).a, from.a).map((v) => v / h)
  jerk(from, target, 1.2).forEach((j, i) => close(j, planned[i], 0.05))
})

const run = (b, seconds, pushes = () => []) => {
  let worst = 0
  for (let i = 0; i < seconds * 240; i++) {
    b.tick(pushes(b, i / 240))
    worst = Math.max(worst, ...b.dq.map((v, k) => Math.abs(v) / JOINTS[k].speed))
    assert.ok(b.q.every(Number.isFinite), `diverged at ${(i / 240).toFixed(2)} s`)
  }
  assert.ok(worst <= 1 + 1e-9)
}
const atTool = (force) => (b, t) => (t < 0.8 ? [{ point: b.x, link: 6, force }] : [])

test('a pushed movement still reaches its target', () => {
  for (const force of [
    [0, 0, 35],
    [0, 35, 0],
    [-30, 0, -20]
  ]) {
    const b = new Behaviour()
    b.enter('move')
    run(b, 4)
    b.autonomous = false
    b.next()
    run(b, 0.7)
    run(b, 5, atTool(force))
    assert.ok(norm(sub(b.x, b.target)) < 0.012, `${force}: ${norm(sub(b.x, b.target))}`)
  }
})

test('the yield section holds, gives way, or gives way along one line', () => {
  const travel = (kind, amount, force) => {
    const b = new Behaviour()
    b.enter('yield')
    b.setCompliance(kind)
    b.amount = amount
    run(b, 2.5)
    const from = b.x
    let far = [0, 0, 0]
    for (let i = 0; i < 200; i++) {
      b.tick([{ point: b.x, link: 6, force }])
      const d = sub(b.x, from)
      if (norm(d) > norm(far)) far = d
    }
    return far
  }
  assert.ok(norm(travel('all', 0, [0, 20, 10])) < 0.004)
  assert.ok(norm(travel('all', 1, [0, 20, 10])) > 0.08)
  const line = travel('line', 1, [0, 20, 20])
  assert.ok(Math.abs(line[1]) > 0.06 && Math.abs(line[2]) < 0.006, `${line}`)
})

test('the virtual door keeps the tool on its arc', () => {
  const b = new Behaviour()
  b.enter('yield')
  b.setCompliance('door')
  run(b, 2)
  for (let i = 0; i < 360; i++) {
    b.tick([{ point: b.x, link: 6, force: [25, 10, 0] }])
    assert.ok(Math.abs(Math.hypot(b.x[0] - 0.46, b.x[1] - 0.36) - 0.36) < 0.01)
  }
  assert.ok(b.door.theta > 0.3)
})

test('the scripted pair inserts the part and starts again', () => {
  const b = new Behaviour()
  b.enter('partner')
  let deepest = 0
  for (let i = 0; i < 240 * 16; i++) {
    b.tick([])
    deepest = Math.max(deepest, b.inserted)
    if (b.x[2] - PEG_LENGTH < HOLE.top - 0.004)
      assert.ok(
        Math.hypot(b.x[0] - HOLE.x, b.x[1] - HOLE.y) < HOLE.clearance,
        'the part went through the block'
      )
  }
  assert.ok(deepest > 0.9 && b.attempts >= 1, `${deepest} ${b.attempts}`)
})

test('a visitor pushing down can insert the part, and cannot push it through the block', () => {
  const b = new Behaviour()
  b.enter('partner')
  b.setSolo(true)
  run(b, 3)
  let done = false
  for (let i = 0; i < 240 * 12 && !done; i++) {
    const over = Math.hypot(b.x[0] - HOLE.x, b.x[1] - HOLE.y) < 0.05
    b.tick(b.phase === 1 ? [{ point: b.x, link: 6, force: [0, 0, over ? -14 : 0] }] : [])
    done = b.inserted > 0.9
  }
  assert.ok(done)
  const off = new Behaviour()
  off.enter('partner')
  off.setSolo(true)
  run(off, 3)
  for (let i = 0; i < 480; i++) {
    // Firm enough to hold the part beside the hole, against the help pulling it there.
    const goal = [HOLE.x + 0.06, HOLE.y + 0.06]
    const side = goal.map((v, k) => 600 * (v - off.x[k]) - 60 * off.velocity[k])
    off.tick([{ point: off.x, link: 6, force: [...side, -30] }])
  }
  assert.ok(Math.hypot(off.x[0] - HOLE.x, off.x[1] - HOLE.y) > 0.05, 'held beside the hole')
  assert.ok(off.x[2] - PEG_LENGTH < HOLE.top + 0.005, 'pressed against the block')
  assert.ok(off.x[2] - PEG_LENGTH > HOLE.top - 0.02, `${off.x[2] - PEG_LENGTH}`)
})

test('a hand that follows the pointer can insert the part, from either side and slightly off', () => {
  for (const [attempts, off] of [
    [0, 0],
    [1, 0],
    [0, 0.012],
    [1, -0.012]
  ]) {
    const b = new Behaviour()
    b.enter('partner')
    b.attempts = attempts
    b.setSolo(true)
    run(b, 3)
    // Aimed at the hole once the part is roughly above it, and updated only a few times a second.
    // The hand holds the part below the tool, so it aims the point it holds.
    const grip = () => [b.x[0] + 0.02, b.x[1], b.x[2] - 0.06]
    let goal = grip()
    let time = 0
    for (; b.inserted < 0.9 && time < 6; time += 1 / 240) {
      if (Math.round(time * 240) % 48 === 0) {
        const over = Math.hypot(b.x[0] - HOLE.x, b.x[1] - HOLE.y) < 0.02
        goal = [HOLE.x + off, HOLE.y - off, over ? 0.12 : b.x[2]]
      }
      const point = grip()
      const force = handForce(b.frames, b.dq, { point, link: 6, goal, held: time })
      b.tick([{ point, link: 6, force }], true)
    }
    assert.ok(
      b.inserted >= 0.9,
      `side ${attempts}, aimed ${off} m off: ${b.inserted.toFixed(2)} after ${time.toFixed(1)} s`
    )
  }
})

test('the arm comes to rest when someone holds the pointer still, and recovers after', () => {
  /** @type {Record<string, (b: Behaviour) => void>} */
  const chapters = {
    hero: (b) => b.enter('hero'),
    move: (b) => b.enter('move'),
    'yield, natural': (b) => b.enter('yield'),
    'yield, light': (b) => {
      b.enter('yield')
      b.amount = 2
    },
    line: (b) => {
      b.enter('yield')
      b.setCompliance('line')
      b.amount = 2
    },
    door: (b) => {
      b.enter('yield')
      b.setCompliance('door')
      b.amount = 0
    },
    'two people': (b) => b.enter('partner'),
    'you and the robot': (b) => {
      b.enter('partner')
      b.setSolo(true)
    }
  }
  const offsets = [
    [0, 0.1, 0],
    [0.1, 0, -0.1],
    [0, 0.4, 0],
    [0.5, 0, 0.3] // out of reach
  ]
  for (const [name, start] of Object.entries(chapters))
    for (const link of [6, 3])
      for (const offset of offsets) {
        const label = `${name}, link ${link}, pulled by ${offset}`
        const b = new Behaviour()
        b.autonomous = name === 'two people'
        start(b)
        run(b, 3)
        const local = [0, link === 6 ? 0 : -0.1, link === 6 ? -0.06 : 0]
        const point = () => add(b.frames[link].p, rotate(b.frames[link].R, local))
        const from = point()
        const goal = add(from, offset)
        let held = 0
        const hold = () => {
          held += 1 / 240
          const p = point()
          return {
            point: p,
            link,
            force: handForce(b.frames, b.dq, { point: p, link, goal, held })
          }
        }
        for (let i = 0; i < 4 * 240; i++) b.tick([hold()], true)
        // Back-and-forth travel, as opposed to a slow drift one way.
        const settled = point()
        let last = settled
        let travel = 0
        for (let i = 0; i < 2 * 240; i++) {
          b.tick([hold()], true)
          travel += norm(sub(point(), last))
          last = point()
        }
        const swing = travel - norm(sub(last, settled))
        assert.ok(swing < 0.003, `${label}: still swinging, ${(swing * 1000).toFixed(1)} mm`)
        assert.ok(dot(sub(last, from), offset) > -0.003, `${label}: went against the hand`)
        if (name === 'two people') continue
        run(b, 5)
        assert.ok(norm(b.velocity) < 0.02, `${label}: still moving after letting go`)
        assert.ok(b.x[2] > 0.05, `${label}: through the floor`)
      }
})

test('left alone, the arm follows its planned path within its joint speed limits', () => {
  for (const mode of ['hero', 'move', 'partner']) {
    const b = new Behaviour()
    b.enter(mode)
    run(b, 5)
    let plan = b.plan
    let fresh = false
    let compared = 0
    for (let i = 0; i < 240 * 20; i++) {
      b.tick([])
      if (b.plan !== plan) {
        plan = b.plan
        fresh = true
      }
      const used = Math.max(...b.dq.map((v, k) => Math.abs(v) / JOINTS[k].speed))
      assert.ok(used < 0.85, `${mode}: a joint at ${(used * 100).toFixed(0)}% of its speed limit`)
      const t = b.time - plan.started
      if (!fresh || t > plan.time) continue
      const rest = { x: plan.from, v: [0, 0, 0], a: [0, 0, 0] }
      const off = norm(sub(sample(rest, plan.target, plan.time, t).x, b.x))
      assert.ok(off < 0.01, `${mode}: ${(off * 1000).toFixed(0)} mm off the planned path`)
      compared++
    }
    assert.ok(compared > 1000, mode)
  }
})

test('after a push the arm reaches its target without straining its joints', () => {
  for (const [side, leg] of [
    [1, 0],
    [-1, 0],
    [1, 1],
    [-1, 1]
  ]) {
    const b = new Behaviour()
    b.enter('move')
    let plan = b.plan
    for (let seen = 0; seen < 2 + leg;) {
      b.tick([])
      if (b.plan !== plan) seen++
      plan = b.plan
    }
    const push = (t) => {
      const size = t > 0.9 && t < 1.9 ? 1.25 * Math.sin(Math.PI * (t - 0.9)) ** 2 : 0
      return [{ point: b.x, link: 6, force: [6 * side * size, 0, 27 * size] }]
    }
    run(b, 1.9, (_, t) => push(t))
    let strained = 0
    let time = 0
    for (; norm(sub(b.target, b.x)) > 0.02 && time < 4; time += 1 / 240) {
      b.tick([])
      if (b.dq.some((v, k) => Math.abs(v) >= JOINTS[k].speed * 0.999)) strained += 1 / 240
    }
    const label = `pushed ${side > 0 ? 'forward' : 'back'}, leg ${leg}`
    assert.ok(time < 3.5, `${label}: not back at the target after ${time.toFixed(1)} s`)
    assert.ok(strained < 0.45, `${label}: at a speed limit for ${strained.toFixed(2)} s`)
  }
})
