/** Text, controls and presets of the interactive demo. Its behavior is in src/lib/compliance-lab-state.js. */
export type Mode = 'inertia' | 'directional' | 'estimation' | 'door'

interface Control {
  param: string
  /** May contain $TeX$. */
  label: string
  spoken: string
  min: number
  max: number
  step: number
  value: number
  decimals: number
  unit?: string
  ends?: [string, string]
}

interface Preset {
  name: string
  values: Record<string, number>
  /** The push that shows it best. */
  push: 'up' | 'right'
}

interface Strip {
  label: string
  unit: string
  decimals: number
  /** Smallest range the chart zooms in to. */
  floor: number
  signed?: boolean
}

interface LabMode {
  tab: string
  title: string
  lead: string
  /** The formulation, for readers who want it. */
  detail?: string
  presets: Preset[]
  controls: Control[]
  strips: [Strip, Strip]
  /** Draw both strips at the same range, because they are compared. */
  sameRange?: boolean
  key: { kind: 'gamma' | 'arm' | 'error'; label: string }[]
  pushes: ('up' | 'down' | 'left' | 'right')[]
}

const directionControls = (prefix: string, angle: number): Control[] => [
  {
    param: `${prefix}Angle`,
    label: String.raw`Direction of $\gamma_1$`,
    spoken: 'Direction of the first compliance axis, in degrees',
    min: 0,
    max: 180,
    step: 1,
    value: angle,
    decimals: 0,
    unit: '°'
  },
  {
    param: `${prefix}G1`,
    label: String.raw`Yield along it, $\gamma_1$`,
    spoken: 'How much the arm yields along the chosen direction',
    min: 0,
    max: 2,
    step: 0.01,
    value: 1,
    decimals: 2
  },
  {
    param: `${prefix}G2`,
    label: String.raw`Yield across it, $\gamma_2$`,
    spoken: 'How much the arm yields across the chosen direction',
    min: 0,
    max: 2,
    step: 0.01,
    value: 0,
    decimals: 2
  }
]
const direction = (prefix: string, angle: number, g1: number, g2: number) => ({
  [`${prefix}Angle`]: angle,
  [`${prefix}G1`]: g1,
  [`${prefix}G2`]: g2
})

export const labModes: Record<Mode, LabMode> = {
  inertia: {
    tab: 'Inertia',
    title: 'Make the arm heavier or lighter to push.',
    lead: 'The same push moves the arm a lot, a little, or not at all, depending on one number.',
    detail: String.raw`With external force compensated, a push reaches the task only through $\Gamma\Lambda^{-1}$. Setting $\Gamma = \alpha I$ gives the task the effective inertia $\Lambda/\alpha$.`,
    presets: [
      { name: 'Holds still', push: 'up', values: { alpha: 0 } },
      { name: 'Heavier', push: 'up', values: { alpha: 0.3 } },
      { name: 'Its own inertia', push: 'up', values: { alpha: 1 } },
      { name: 'Lighter', push: 'up', values: { alpha: 2 } }
    ],
    controls: [
      {
        param: 'alpha',
        label: String.raw`Compliance $\alpha$`,
        spoken: 'Isotropic compliance alpha',
        min: 0,
        max: 2,
        step: 0.01,
        value: 1,
        decimals: 2,
        ends: ['holds still', 'lighter']
      }
    ],
    strips: [
      { label: 'Distance moved', unit: ' cm', decimals: 1, floor: 5 },
      { label: 'Push', unit: ' N', decimals: 0, floor: 20 }
    ],
    key: [{ kind: 'gamma', label: String.raw`Response to a push, $\alpha\Lambda^{-1}$` }],
    pushes: ['left', 'up', 'down', 'right']
  },
  directional: {
    tab: 'Direction',
    title: 'Yield one way, hold the other.',
    lead: 'Push the arm in different directions. It gives way along the blue shape and holds its position across it.',
    detail: String.raw`The eigenvectors of $\Gamma$ pick the directions, and its eigenvalues set how much each one yields. $\Gamma$ scales the arm’s own response $\Lambda^{-1}$, drawn dashed, which is already uneven at most poses.`,
    presets: [
      { name: 'Side to side', push: 'right', values: direction('directional', 0, 1, 0) },
      { name: 'Up and down', push: 'up', values: direction('directional', 90, 1, 0) },
      { name: 'Along a slope', push: 'up', values: direction('directional', 30, 1, 0) },
      { name: 'Every direction', push: 'up', values: direction('directional', 0, 1, 1) }
    ],
    controls: directionControls('directional', 0),
    strips: [
      { label: 'Moved along the axis', unit: ' cm', decimals: 1, floor: 5, signed: true },
      { label: 'Moved across the axis', unit: ' cm', decimals: 1, floor: 5, signed: true }
    ],
    sameRange: true,
    key: [
      { kind: 'gamma', label: String.raw`Chosen compliance $\Gamma$` },
      { kind: 'arm', label: String.raw`The arm alone, $\Lambda^{-1}$` }
    ],
    pushes: ['left', 'up', 'down', 'right']
  },
  estimation: {
    tab: 'Estimation error',
    title: 'Holding still depends on a good estimate.',
    lead: 'The robot estimates the forces on it, and the estimate is never exact. The error moves the arm in the directions it is meant to hold.',
    detail: String.raw`The error reaches the task as $\left.(I - \Gamma)\,J M^{-1}\varepsilon_\tau\right.$. It lands on the rigid directions, and a direction with $\gamma = 1$ is immune.`,
    presets: [
      { name: 'Holds one way', push: 'right', values: direction('estimation', 0, 1, 0) },
      { name: 'Holds every way', push: 'up', values: direction('estimation', 0, 0, 0) },
      { name: 'Yields every way', push: 'up', values: direction('estimation', 0, 1, 1) }
    ],
    controls: [
      ...directionControls('estimation', 0),
      {
        param: 'errorMagnitude',
        label: String.raw`Torque estimation error $\varepsilon_\tau$`,
        spoken: 'Size of the torque estimation error, in newton meters',
        min: 0,
        max: 1.5,
        step: 0.05,
        value: 0.6,
        decimals: 2,
        unit: ' N·m'
      }
    ],
    strips: [
      { label: 'Drift from the target', unit: ' cm', decimals: 1, floor: 2 },
      { label: 'Acceleration caused by the error', unit: ' m/s²', decimals: 1, floor: 1 }
    ],
    key: [
      { kind: 'gamma', label: String.raw`Chosen compliance $\Gamma$` },
      { kind: 'error', label: 'Where the error lands' }
    ],
    pushes: ['left', 'up', 'down', 'right']
  },
  door: {
    tab: 'Virtual door',
    title: 'Push a door that isn’t there.',
    lead: 'The controller makes the arm move as if it were holding a door handle. Choose a door, then push it.',
    detail: String.raw`$\Gamma\Lambda^{-1}$ is replaced by a chosen inertia and a virtual wrench, $\ddot{e} = \Lambda_v^{-1}(\hat{F}_e + F_v)$. The arm stays rigid off the arc of the virtual hinge.`,
    presets: [
      {
        name: 'Room door',
        push: 'up',
        values: { inertia: 0.4, mass: 0, viscous: 0.3, coulomb: 0.2 }
      },
      {
        name: 'Heavy gate',
        push: 'up',
        values: { inertia: 1.4, mass: 0, viscous: 0.3, coulomb: 0.2 }
      },
      {
        name: 'Stiff hinge',
        push: 'up',
        values: { inertia: 0.4, mass: 0, viscous: 2, coulomb: 0.8 }
      },
      { name: 'Hatch', push: 'up', values: { inertia: 0.4, mass: 1, viscous: 0.3, coulomb: 0.1 } }
    ],
    controls: [
      {
        param: 'inertia',
        label: 'Inertia $I_v$',
        spoken: 'Virtual door inertia, in kilogram square meters',
        min: 0.05,
        max: 1.5,
        step: 0.01,
        value: 0.4,
        decimals: 2,
        unit: ' kg·m²'
      },
      {
        param: 'mass',
        label: 'Weight pulling it down $m_v$',
        spoken: 'Virtual door mass, in kilograms',
        min: 0,
        max: 3,
        step: 0.1,
        value: 0,
        decimals: 1,
        unit: ' kg',
        ends: ['door', 'hatch']
      },
      {
        param: 'viscous',
        label: 'Drag, grows with speed $b_v$',
        spoken: 'Virtual viscous friction, in newton meter seconds',
        min: 0,
        max: 2,
        step: 0.01,
        value: 0.3,
        decimals: 2,
        unit: ' N·m·s'
      },
      {
        param: 'coulomb',
        label: 'Constant friction $c_v$',
        spoken: 'Virtual Coulomb friction, in newton meters',
        min: 0,
        max: 1.5,
        step: 0.01,
        value: 0.2,
        decimals: 2,
        unit: ' N·m'
      }
    ],
    strips: [
      { label: 'Door angle', unit: '°', decimals: 0, floor: 50, signed: true },
      { label: 'Push on the door', unit: ' N·m', decimals: 1, floor: 5, signed: true }
    ],
    key: [],
    pushes: ['up', 'down']
  }
}
