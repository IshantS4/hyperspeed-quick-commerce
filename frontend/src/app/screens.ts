export const tabs = [
  { path: '/', label: 'Landing', screen: '/' },
  { path: '/arena', label: 'Battle Arena', screen: '/simulation' },
  { path: '/ops', label: 'Live Ops', screen: '/live-map' },
  { path: '/order-demo', label: 'Order & ETA', screen: '/orders' },
  { path: '/network', label: 'Network', screen: '/stores' },
  { path: '/analytics', label: 'Audit', screen: '/analytics' },
] as const;

export const screens = [
  {
    path: '/overview',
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
    path: '/simulation',
    title: 'Simulation',
    description:
      'Explore dispatch scenarios and review completed runs.',
  },
  {
    path: '/analytics',
    title: 'Analytics',
    description:
      'Compare operational outcomes using recorded analytics.',
  },
] as const;
