/**
 * [INPUT]: depends on lucide-react icons
 * [OUTPUT]: exports role-separated menu groups (USER_* / ADMIN_*), active path matching, role-scoped search catalog, and page title resolver
 * [POS]: single navigation truth shared by desktop sidebar, mobile drawer, and Ctrl+K command palette in DashboardLayout
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import {
  Activity,
  Archive,
  Bell,
  BookOpen,
  Cloud,
  CloudDownload,
  Compass,
  Cpu,
  FileText,
  Home,
  KeyRound,
  LayoutDashboard,
  Layers,
  Link2,
  Megaphone,
  Receipt,
  Server,
  Settings,
  ShieldCheck,
  ShoppingCart,
  User as UserIcon,
  Users,
  Wallet,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface NavItem {
  label: string
  path: string
  icon: LucideIcon
  matchPrefix?: string
  keywords?: string[]
}

export interface NavGroup {
  id: string
  title: string
  icon: LucideIcon
  items: NavItem[]
}

export const USER_PINNED: NavItem[] = [
  { label: '控制台', path: '/dashboard', icon: LayoutDashboard, keywords: ['用户概览', '首页'] },
  { label: '我的订阅', path: '/sub', icon: Link2, keywords: ['订阅管理', '节点订阅', '配置'] },
  { label: '积分商城', path: '/shop', icon: ShoppingCart, keywords: ['套餐购买', '商店'] },
]

export const USER_COLLAPSIBLE: NavGroup[] = [
  {
    id: 'user-billing',
    title: '账务',
    icon: Wallet,
    items: [
      { label: '订单记录', path: '/orders', icon: Receipt, keywords: ['我的订单', '退款'] },
      { label: '积分明细', path: '/points', icon: Wallet, keywords: ['充值', '兑换码'] },
    ],
  },
]

export const USER_FOOTER: NavItem[] = [
  { label: '公告通知', path: '/notices', icon: Megaphone, keywords: ['通知', '公告'] },
  { label: '帮助中心', path: '/help', icon: BookOpen, keywords: ['文档', '教程'] },
]

export const ADMIN_PINNED: NavItem[] = [
  { label: '管理概览', path: '/admin', icon: LayoutDashboard, keywords: ['统计', '营收'] },
  {
    label: '监控管理',
    path: '/admin/monitor',
    icon: Activity,
    matchPrefix: '/admin/monitor/',
    keywords: ['探针', '告警', '探针详情'],
  },
  { label: '服务器', path: '/admin/servers', icon: Server, keywords: ['服务器管理', '主机', 'SSH'] },
  { label: '节点管理', path: '/admin/nodes', icon: Layers, keywords: ['拓扑', '订阅源', '分组'] },
  { label: 'sing-box', path: '/admin/singbox', icon: Cpu, keywords: ['入站', '出口', 'TLS', 'Reality'] },
]

export const ADMIN_COLLAPSIBLE: NavGroup[] = [
  {
    id: 'admin-deploy',
    title: '部署配置',
    icon: Compass,
    items: [
      { label: '配置向导', path: '/admin/setup', icon: Compass, keywords: ['一键开局', '向导'] },
      { label: '证书管理', path: '/admin/certs', icon: ShieldCheck, keywords: ['ACME', 'TLS', 'SSL'] },
    ],
  },
  {
    id: 'admin-commerce',
    title: '用户与交易',
    icon: Users,
    items: [
      { label: '用户管理', path: '/admin/users', icon: Users, keywords: ['封禁', '额度', '凭据'] },
      { label: '用户组', path: '/admin/user-groups', icon: Users, keywords: ['ACL', '权限'] },
      { label: '注册码', path: '/admin/reg-codes', icon: KeyRound, keywords: ['邀请码'] },
      { label: '套餐管理', path: '/admin/packages', icon: Archive, keywords: ['商品', '定价'] },
      { label: '订单管理', path: '/admin/orders', icon: Receipt, keywords: ['退款', '账单'] },
      { label: '积分兑换码', path: '/admin/point-codes', icon: KeyRound, keywords: ['卡密'] },
    ],
  },
  {
    id: 'admin-content',
    title: '内容与通知',
    icon: Bell,
    items: [
      { label: '公告管理', path: '/admin/announcements', icon: Bell, keywords: ['置顶'] },
      { label: '手动通知', path: '/admin/manual-notifications', icon: Megaphone, keywords: ['群发', '邮件', 'Telegram'] },
      { label: '帮助文档', path: '/admin/help', icon: FileText, keywords: ['帮助文档管理', 'Markdown'] },
    ],
  },
  {
    id: 'admin-system',
    title: '系统与集成',
    icon: Settings,
    items: [
      { label: '系统设置', path: '/admin/settings', icon: Settings, keywords: ['OAuth2', 'SMTP', '备份', 'R2'] },
      { label: '在线更新', path: '/admin/update', icon: CloudDownload, keywords: ['升级', '快照', '回滚'] },
      { label: 'API Token', path: '/admin/api-tokens', icon: KeyRound, keywords: ['MCP', '密钥'] },
      { label: '上游管理', path: '/admin/upstreams', icon: Cloud, keywords: ['OCI', 'Cloudflare', '凭据'] },
    ],
  },
]

const GLOBAL_EXTRA_ITEMS: NavItem[] = [
  { label: '站点首页', path: '/', icon: Home, keywords: ['首页探针', '公开监控'] },
  { label: '账户设置', path: '/account', icon: UserIcon, keywords: ['密码', '邮箱', 'Telegram', 'OAuth2'] },
]

export function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/')
}

export function isNavItemActive(item: NavItem, pathname: string): boolean {
  if (pathname === item.path) return true
  if (item.matchPrefix && pathname.startsWith(item.matchPrefix)) return true
  return false
}

export function getRoleSearchCatalog(isAdmin: boolean): NavItem[] {
  const userItems = [
    ...USER_PINNED,
    ...USER_COLLAPSIBLE.flatMap((g) => g.items),
    ...USER_FOOTER,
  ]
  const adminItems = isAdmin
    ? [...ADMIN_PINNED, ...ADMIN_COLLAPSIBLE.flatMap((g) => g.items)]
    : []
  return [...GLOBAL_EXTRA_ITEMS, ...userItems, ...adminItems]
}

export function resolvePageTitle(pathname: string, isAdmin: boolean, siteName?: string): string {
  if (pathname.startsWith('/admin/monitor/')) return '探针详情'
  const catalog = getRoleSearchCatalog(isAdmin)
  const exact = catalog.find((item) => item.path === pathname)
  if (exact) return exact.label
  return siteName || '轻舟'
}
