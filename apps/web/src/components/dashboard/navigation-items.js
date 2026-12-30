import {
  Activity,
  AppWindow,
  BookOpen,
  Braces,
  Building2,
  ContactRound,
  Fingerprint,
  Gauge,
  Globe,
  KeyRound,
  KeySquare,
  ListChecks,
  Network,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';

/**
 * Every page of the navigation. `needs` is the permission that its data
 * requires. The API decides; this only leaves out what would be refused.
 */
export const NAVIGATION = [
  {
    items: [
      { href: '/dashboard', label: 'Overview', icon: Gauge },
      {
        href: '/dashboard/applications',
        label: 'Applications',
        icon: AppWindow,
        needs: 'applications:read',
      },
      { href: '/dashboard/users', label: 'End users', icon: ContactRound, needs: 'end-users:read' },
    ],
  },
  {
    label: 'Security',
    items: [
      {
        href: '/dashboard/security/alerts',
        label: 'Alerts',
        icon: ShieldAlert,
        needs: 'security-alerts:read',
      },
      {
        href: '/dashboard/audit-logs',
        label: 'Audit log',
        icon: ScrollText,
        needs: 'audit-logs:read',
      },
      { href: '/dashboard/security/authentication', label: 'Authentication', icon: Fingerprint },
      {
        href: '/dashboard/security/mfa',
        label: 'Second factor',
        icon: ShieldCheck,
        needs: 'mfa-policy:read',
      },
      {
        href: '/dashboard/security/sso',
        label: 'Single sign-on',
        icon: Network,
        needs: 'sso-connections:read',
      },
      { href: '/dashboard/security/domains', label: 'Domains', icon: Globe, needs: 'domains:read' },
      {
        href: '/dashboard/security/policies',
        label: 'Policies',
        icon: ListChecks,
        needs: 'policies:read',
      },
    ],
  },
  {
    label: 'Developers',
    items: [
      {
        href: '/dashboard/developers/credentials',
        label: 'API credentials',
        icon: KeyRound,
        needs: 'applications:read',
      },
      { href: '/dashboard/developers/oauth', label: 'OAuth and OIDC', icon: Braces },
      {
        href: '/dashboard/developers/scopes',
        label: 'Scopes',
        icon: KeySquare,
        needs: 'applications:read',
      },
      {
        href: '/dashboard/developers/activity',
        label: 'API activity',
        icon: Activity,
        needs: 'audit-logs:read',
      },
      { href: '/dashboard/developers/docs', label: 'Documentation', icon: BookOpen },
    ],
  },
  {
    label: 'Organization',
    items: [
      { href: '/dashboard/members', label: 'Members', icon: Users, needs: 'members:read' },
      { href: '/dashboard/roles', label: 'Member roles', icon: Building2, needs: 'roles:read' },
      { href: '/dashboard/organization', label: 'Settings', icon: Settings },
    ],
  },
];

export const visibleItems = (can) =>
  NAVIGATION.map((group) => ({
    ...group,
    items: group.items.filter(({ needs }) => !needs || can(needs)),
  })).filter(({ items }) => items.length > 0);

/** The overview is above everything, so it matches only itself. */
export const isActiveItem = (href, pathname) =>
  pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
