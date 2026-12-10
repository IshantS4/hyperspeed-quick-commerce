export const screens = [
  {
    path: '/',
    title: 'Overview',
    description: 'Check the API and its local dependencies.',
  },
  {
    path: '/orders',
    title: 'Orders',
    description:
      'Order records will appear here when order processing is available.',
  },
  {
    path: '/stores',
    title: 'Stores',
    description:
      'Store capacity and SKU inventory will appear here when store data is available.',
  },
  {
    path: '/riders',
    title: 'Riders',
    description:
      'Rider assignments, capacity and shift status will appear here when rider data is available.',
  },
  {
    path: '/live-map',
    title: 'Live Map',
    description:
      'Store, rider and order locations will appear here when the operations feed is available.',
  },
  {
    path: '/simulation',
    title: 'Simulation',
    description:
      'Scenario controls and run history will appear here when the simulator is available.',
  },
  {
    path: '/analytics',
    title: 'Analytics',
    description:
      'Baseline and optimized results will appear here after simulation runs are available.',
  },
] as const;
