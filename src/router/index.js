import { createRouter, createWebHistory } from 'vue-router'
import { getSavedLanguage, saveLanguage, translate } from '@/i18n'
import MenuView from '@/views/MenuView.vue'
import { staffGuard } from '@/admin/auth'

const LANG = ':lang(en|id)'

// Paths are kept identical to the old ones so existing QR codes and links keep working.
const routes = [
  { path: '/', redirect: () => `/${getSavedLanguage()}/menu` },
  { path: `/${LANG}`, redirect: (to) => `/${to.params.lang}/menu` },
  {
    path: `/${LANG}/menu`,
    name: 'menu',
    component: MenuView,
    meta: { titleKey: 'nav.menu' },
  },
  {
    path: `/${LANG}/handicap-golf-fields`,
    name: 'fields',
    component: () => import('@/views/FieldsView.vue'),
    meta: { titleKey: 'nav.fields' },
  },
  {
    path: `/${LANG}/about`,
    name: 'about',
    component: () => import('@/views/AboutView.vue'),
    meta: { titleKey: 'nav.about', showBack: true },
  },
  {
    path: `/${LANG}/order`,
    name: 'checkout',
    component: () => import('@/views/CheckoutView.vue'),
    meta: { titleKey: 'nav.order', showBack: true, hideNav: true, headerTitleKey: 'order.title' },
  },
  {
    path: `/${LANG}/order/:id`,
    name: 'order',
    component: () => import('@/views/OrderView.vue'),
    meta: { titleKey: 'nav.order', showBack: true, hideNav: true },
  },
  // The menu admin. Not translated: it is for staff, and lives outside the language paths.
  {
    path: '/admin/login',
    name: 'admin-login',
    component: () => import('@/admin/views/AdminLoginView.vue'),
    meta: { admin: true, title: 'Sign in' },
  },
  {
    path: '/admin',
    component: () => import('@/admin/AdminLayout.vue'),
    meta: { admin: true, requiresAdmin: true },
    children: [
      { path: '', redirect: { name: 'admin-orders' } },
      {
        path: 'orders',
        name: 'admin-orders',
        component: () => import('@/admin/views/AdminOrdersView.vue'),
        meta: { title: 'Orders' },
      },
      {
        path: 'menu',
        name: 'admin-menu',
        component: () => import('@/admin/views/AdminItemsView.vue'),
        meta: { title: 'Menu Items' },
      },
      {
        path: 'sections',
        name: 'admin-sections',
        component: () => import('@/admin/views/AdminSectionsView.vue'),
        meta: { title: 'Sections' },
      },
      {
        path: 'outlet',
        name: 'admin-outlet',
        component: () => import('@/admin/views/AdminOutletView.vue'),
        meta: { title: 'Outlet & Hours' },
      },
    ],
  },
  // For the people who bring orders out, on their phones. Signs in like the admin.
  {
    path: '/delivery',
    name: 'delivery',
    component: () => import('@/admin/views/DeliveryView.vue'),
    meta: { admin: true, requiresRunner: true, title: 'Deliveries' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    // Switching language keeps the reader where they were on the same page.
    if (to.name === from.name) return false
    return { top: 0 }
  },
})

router.beforeEach(staffGuard)

router.afterEach((to) => {
  if (to.meta.admin) {
    document.title = `${to.meta.title ?? 'Menu admin'} · ${to.meta.requiresRunner ? 'Indah Puri' : 'Menu Admin'}`
    return
  }

  const lang = to.params.lang
  if (!lang) return

  saveLanguage(lang)
  document.documentElement.lang = lang
  const pageTitle = to.meta.titleKey ? translate(lang, to.meta.titleKey) : ''
  document.title = pageTitle ? `${pageTitle} · Indah Puri` : 'Indah Puri'
})

export default router
