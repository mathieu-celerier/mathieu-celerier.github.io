import assert from 'node:assert/strict'
import test from 'node:test'

import { labModes } from '../src/data/compliance-lab.ts'
import {
  DT,
  HOME,
  inertiaInWords,
  LabState,
  niceCeil,
  SAMPLES
} from '../src/lib/compliance-lab-state.js'

const defaults = Object.fromEntries(
  Object.values(labModes).flatMap((m) => m.controls.map((c) => [c.param, c.value]))
)
const preset = (mode, name) => {
  const found = labModes[mode].presets.find((p) => p.name === name)
  assert.ok(found, `${mode} has no preset ${name}`)
  return new LabState(mode, { ...defaults, ...found.values })
}
const run = (lab, seconds) => {
  let furthest = 0
  for (let t = 0; t < seconds; t += DT) {
    lab.step()
    const [a] = lab.measure()
    if (Math.abs(a) > Math.abs(furthest)) furthest = a
  }
  return furthest
}
const pushed = (mode, name, direction, seconds = 1) => {
  const lab = preset(mode, name)
  lab.push(direction)
  return { lab, furthest: run(lab, seconds) }
}

test('every preset sets known parameters to values its sliders can show', () => {
  for (const mode of Object.values(labModes))
    for (const { name, values } of mode.presets)
      for (const [param, value] of Object.entries(values)) {
        const control = mode.controls.find((c) => c.param === param)
        assert.ok(control, `${name}: ${param}`)
        assert.ok(value >= control.min && value <= control.max, `${name}: ${param} = ${value}`)
        const steps = (value - control.min) / control.step
        assert.ok(Math.abs(steps - Math.round(steps)) < 1e-6, `${name}: ${param} is between steps`)
      }
})

test('each mode opens on its first matching preset, so one button is always highlighted', () => {
  for (const [name, mode] of Object.entries(labModes))
    assert.ok(
      mode.presets.some((p) => Object.entries(p.values).every(([k, v]) => defaults[k] === v)),
      name
    )
})

test('the same push moves a lighter arm further, and does not move one that holds still', () => {
  const [still, heavy, own, light] = ['Holds still', 'Heavier', 'Its own inertia', 'Lighter'].map(
    (n) => pushed('inertia', n, 'up').furthest
  )
  assert.ok(still < 1e-9)
  assert.ok(heavy > 0.5 && own > heavy * 2 && light > own * 1.3, `${heavy} ${own} ${light}`)
})

test('a directional preset yields along its axis only, whichever way it is pushed', () => {
  for (const direction of ['up', 'down', 'left', 'right']) {
    const { lab } = pushed('directional', 'Side to side', direction, 0.4)
    assert.ok(Math.abs(lab.compliant.x[1] - HOME[1]) < 1e-9)
  }
  assert.ok(Math.abs(pushed('directional', 'Side to side', 'right').furthest) > 0.5)
})

test('estimation error moves a rigid arm and spares a fully compliant one', () => {
  const rigid = preset('estimation', 'Holds every way')
  const free = preset('estimation', 'Yields every way')
  assert.ok(run(rigid, 3) > 0.2)
  assert.ok(run(free, 3) < 1e-9)
})

test('the same push swings a room door more than a heavy gate or a stiff hinge', () => {
  const room = pushed('door', 'Room door', 'up', 2).furthest
  const gate = pushed('door', 'Heavy gate', 'up', 2).furthest
  const stiff = pushed('door', 'Stiff hinge', 'up', 2).furthest
  assert.ok(gate > 3 && stiff > 3, `${gate} ${stiff}`)
  assert.ok(room > gate * 1.5 && room > stiff * 1.5, `${room} ${gate} ${stiff}`)
  assert.ok(pushed('door', 'Room door', 'down', 2).furthest < 0)
})

test('a hatch falls on its own and comes to rest hanging down', () => {
  const lab = preset('door', 'Hatch')
  run(lab, 12)
  assert.ok(lab.settled)
  assert.ok(Math.abs(lab.measure()[0] + 90) < 6, `${lab.measure()[0]}`)
})

test('the demo starts at rest, settles after a push, and keeps a bounded history', () => {
  for (const mode of ['inertia', 'directional', 'door']) {
    const lab = new LabState(mode, { ...defaults })
    assert.ok(lab.settled, mode)
    assert.equal(lab.status, 'At rest')
    lab.push('up')
    assert.ok(!lab.settled)
    lab.step()
    assert.equal(lab.status, 'Being pushed')
    run(lab, 15)
    assert.ok(lab.settled, `${mode} never settles`)
    assert.equal(lab.history.length, SAMPLES)
  }
})

test('letting go and changing mode clears the previous interaction', () => {
  const lab = new LabState('door', { ...defaults })
  lab.hand = [0.9, 1.5]
  run(lab, 0.5)
  lab.setMode('inertia')
  assert.equal(lab.hand, null)
  assert.equal(lab.history.length, 0)
  assert.deepEqual(lab.position, HOME)
})

test('chart ranges and inertia wording read naturally', () => {
  assert.deepEqual([0.8, 1, 3, 7, 12, 50].map(niceCeil), [1, 1, 5, 10, 20, 50])
  assert.equal(inertiaInWords(0), 'cannot be pushed away')
  assert.equal(inertiaInWords(1), 'the arm’s own inertia')
  assert.equal(inertiaInWords(2), '0.5× the arm’s own inertia')
})
