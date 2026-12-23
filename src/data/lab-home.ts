/**
 * The homepage is intentionally driven by this small research snapshot.
 * Update these entries as the work evolves; the surrounding visual identity
 * is independent from any single project or method.
 */
export const labSnapshot = {
  inquiry: 'Can a robot take over one person’s role in a two-person task?',
  note: 'I am teaching a robot arm to replace one of two people who insert a part together, by learning from how they move and push.',
  heroTitle: 'Learning to work with a partner',
  heroNote: 'Teaching a robot arm to take over one person’s role in a two-person insertion task.'
} as const

export const researchTracks = [
  {
    id: 'trajectory',
    index: '01',
    status: 'PHD WORK',
    tone: 'thesis',
    title: 'Online motion generation',
    question: 'Disturbance-aware minimum-jerk trajectories.',
    detail:
      'A normalized, jerk-bounded formulation replans from the robot’s current state toward a known target during sustained physical contact.'
  },
  {
    id: 'control',
    index: '02',
    status: 'PHD WORK',
    tone: 'thesis',
    title: 'Compliance and safety',
    question: 'Selective compliance inside a torque-control QP.',
    detail:
      'External-force compensation, task- and direction-level Γₖ, and torque, position, velocity, and collision constraints are combined in one controller and evaluated on a Kinova Gen3.'
  },
  {
    id: 'prediction',
    index: '03',
    status: 'POSTDOC',
    tone: 'current',
    title: 'Learning collaborative roles',
    question: 'Learning relative intent from causal interaction history.',
    detail:
      'My current project: a robot arm learns by imitation to replace one of two people who insert a part together, while the other person keeps working with it.'
  }
] as const
