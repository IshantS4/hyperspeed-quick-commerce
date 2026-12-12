export const screens = [
  {
    path: '/',
    title: 'Overview',
    description: 'Live order flow, fulfillment capacity, and service health.',
  },
  {
    path: '/orders',
    title: 'Orders',
    description:
      'Track order status, service commitments, and delivery assignments.',
  },
  {
    path: '/stores',
    title: 'Stores',
    description:
      'Monitor store readiness, capacity, and inventory across Bengaluru.',
  },
  {
    path: '/riders',
    title: 'Riders',
    description:
      'Review rider availability, assignments, and service capacity.',
  },
  {
    path: '/live-map',
    title: 'Live Map',
    description:
      'Follow active delivery operations across Bengaluru.',
  },
  {
    path: '/battle-arena',
    title: 'Battle Arena',
    description: 'Test HyperSpeed against a nearest-first dispatch baseline.',
  },
  {
    path: '/analytics',
    title: 'Analytics',
    description:
      'Track order flow, store performance, and dispatch efficiency.',
  },
] as const;
