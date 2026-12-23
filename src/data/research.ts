export const explicitCompliance = {
  updated: 'December 2026',
  status: 'Manuscript in revision',
  question:
    'How can a torque-controlled robot remain precise where a task demands it, yield where contact demands it, and keep hard limits active in both cases?',
  complianceCases: [
    {
      value: String.raw`\Gamma_k = 0`,
      title: 'Infinite effective inertia',
      note: 'Estimated external effort is fully compensated; a push cannot move the task, which is also where estimation error is most exposed.'
    },
    {
      value: String.raw`\Gamma_k = I`,
      title: 'Matched inertia',
      note: 'The task responds to a push with the arm’s own task-space inertia — classical compliance, and immune to estimation error.'
    },
    {
      value: String.raw`{\Gamma_k = R\,\operatorname{diag}(\gamma_1, \gamma_2)\,R^{\top}}`,
      title: 'Shaped, per direction',
      note: 'Eigen-directions and eigenvalues give each direction its own inertia ratio; any positive value is admissible.'
    },
    {
      value: String.raw`\mathbf{\Lambda}_v^{-1}\big(\hat{\mathbf{F}}_e + \mathbf{F}_v\big)`,
      title: 'Rendered dynamics',
      note: 'A chosen virtual inertia and state-dependent wrench let the task emulate an object, such as a door with weight and friction.'
    }
  ],
  limits: [
    'The experiments measure how the robot behaves and responds. They do not study how the interaction feels to a person.',
    'Contact forces are estimated, so the response depends on how accurate and how fast that estimate is. The estimator itself is not a contribution of this work.',
    'Compliance, stiffness, and apparent inertia are different quantities, even when they change the feel of the interaction together.',
    'The virtual door on this page is a simplified simulation, not an experiment on the robot.'
  ]
} as const

export const collaborativeInsertion = {
  status: 'Ongoing postdoctoral project',
  question:
    'Two people use one robot arm to insert a part together. Can the robot learn to do one person’s share of the work?',
  summary:
    'My current project teaches a robot arm to take over one person’s role in a two-person insertion task. It learns by imitation from how two partners move and push together.',
  roles: [
    {
      name: 'Partner A',
      role: 'The role the robot learns',
      action: 'Guides the robot by its arm',
      signal: 'Torques at the robot’s joints',
      replacement: 'Replaced by the learned policy'
    },
    {
      name: 'Partner B',
      role: 'The person who stays',
      action: 'Holds the part at the end of the arm',
      signal: 'Force sensor at the wrist',
      replacement: 'Keeps working with the robot'
    }
  ],
  stages: [
    [
      '01',
      'Separate the roles',
      'Measure what each person contributes through a different sensor.'
    ],
    [
      '02',
      'Simulate the pair',
      'Recreate the two-person task in simulation, where conditions can be controlled.'
    ],
    ['03', 'Learn one role', 'Train a policy by imitation to supply Partner A’s contribution.'],
    [
      '04',
      'Work with a partner',
      'Run the policy inside the robot’s real-time controller while Partner B keeps interacting.'
    ]
  ]
} as const

export const thesis = {
  title: 'Sustained Physical Human-Robot Interaction',
  subtitle:
    'From Human-Inspired Motions to Safe, Adaptable, Precise Control toward Human-Centered Industry',
  defended: '16 December 2025',
  manuscript: 'https://theses.hal.science/tel-05658240',
  record: 'https://theses.fr/2025UMONS032',
  institution: 'University of Montpellier · CNRS–AIST Joint Robotics Laboratory',
  advisors: ['Gentiane Venture', 'Mehdi Benallegue'],
  reviewers: ['Guillaume Morel', 'Arash Ajoudani'],
  abstract:
    'This thesis studies sustained physical interaction as a connected motion-and-control problem. It reformulates minimum-jerk motion as an online, disturbance-aware reference generator; introduces explicit task-dependent compliance inside a force-compensated inverse-dynamics quadratic program; and validates the resulting architecture on a torque-controlled manipulator under sustained contact and multidirectional disturbances.',
  chapters: [
    [
      '01',
      'Problem space',
      'Physical human–robot interaction, safety, sensing, control, and the requirements of sustained contact.'
    ],
    [
      '02',
      'Motion under disturbance',
      'A real-time minimum-jerk formulation with non-zero boundary conditions and bounded jerk.'
    ],
    [
      '03',
      'Explicit compliance',
      'Task- and direction-dependent response to estimated external effort inside a constrained QP.'
    ],
    [
      '04',
      'System implementation',
      'Torque estimation, low-level control, integration, and experimental evaluation on a commercial arm.'
    ],
    [
      '05',
      'Synthesis and perspectives',
      'Stability, adaptive compliance, multi-contact interaction, and integration with planning.'
    ]
  ]
} as const
