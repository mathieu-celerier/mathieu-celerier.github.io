/**
 * The homepage is intentionally driven by this small research snapshot.
 * Update these entries as the work evolves; the surrounding visual identity
 * is independent from any single project or method.
 */
export const labSnapshot = {
  heroTitle: 'Learning to work with a partner',
  heroNote: 'Teaching a robot arm to take over one person’s role in a two-person insertion task.'
} as const

export const researchTracks = [
  {
    id: 'trajectory',
    index: '01',
    status: 'PHD WORK',
    tone: 'thesis',
    title: 'Motion generation',
    question: 'Smooth motion, even when someone pushes the robot.',
    detail:
      'When a person disturbs the robot mid-movement, the controller finds a smooth way back toward the target from where the robot is now. The method is an online, jerk-bounded version of the minimum-jerk model.'
  },
  {
    id: 'control',
    index: '02',
    status: 'PHD WORK',
    tone: 'thesis',
    title: 'Compliance and safety',
    question: 'Letting a robot give way without losing its safety limits.',
    detail:
      'The controller sets how much each task yields to a push, direction by direction, while torque, position, velocity, and collision limits stay active. It was evaluated on a Kinova Gen3 arm.'
  },
  {
    id: 'prediction',
    index: '03',
    status: 'POSTDOC',
    tone: 'current',
    title: 'Learning collaborative roles',
    question: 'Teaching a robot to take over one person’s role in a two-person task.',
    detail:
      'In my current project, a robot arm learns by imitation to replace one of two people who insert a part together, while the other person keeps working with it.'
  }
] as const
