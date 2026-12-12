import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, saved) {
    // Component sections are mounted after the knowledge request resolves.
    if (to.name === 'components' && (to.hash || to.query.tab))
      return false
    // Keep the search field in place when only the list filters change.
    if (to.path === from.path && !to.hash && !from.hash && to.query.page === from.query.page)
      return saved ?? false
    return saved ?? (to.hash ? { el: to.hash, top: 78 } : { top: 0 })
  },
  routes: [
    { path: '/', name: 'home', component: () => import('../components/SettingsView.vue') },
    { path: '/projects', name: 'projects', component: () => import('../components/SettingsView.vue') },
    { path: '/p/:project', redirect: to => ({ name: 'overview', params: to.params }) },
    { path: '/p/:project/overview', name: 'overview', component: () => import('../components/OverviewView.vue') },
    { path: '/p/:project/components', redirect: to => ({ name: 'overview', params: { project: to.params.project }, query: to.query }) },
    { path: '/p/:project/components/:component', name: 'components', component: () => import('../components/ComponentsView.vue') },
    { path: '/p/:project/types', redirect: to => ({ name: 'overview', params: to.params }) },
    { path: '/p/:project/types/:type', name: 'types', component: () => import('../components/TypesView.vue') },
    { path: '/p/:project/examples', redirect: to => ({ name: 'overview', params: to.params }) },
    { path: '/p/:project/examples/:component', redirect: to => ({ name: 'assets', params: { project: to.params.project }, query: { ...to.query, component: to.params.component } }) },
    { path: '/p/:project/examples/:component/:example', name: 'examples', component: () => import('../components/ExamplesView.vue') },
    { path: '/p/:project/relations', name: 'relations', component: () => import('../components/RelationsView.vue') },
    { path: '/p/:project/assets/:asset?', name: 'assets', component: () => import('../components/AssetsView.vue') },
    { path: '/p/:project/scan', name: 'scan', component: () => import('../components/ScanView.vue') },
    { path: '/p/:project/settings', name: 'settings', component: () => import('../components/SettingsView.vue') },
    { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('../components/StatusPane.vue'), props: { title: '页面不存在', message: '可从页头返回组件目录。', error: true } },
  ],
})

router.beforeEach((to) => {
  if (to.name === 'components') {
    const section = to.hash.slice(1) || to.query.tab
    if (section === 'examples')
      return { name: 'components', params: to.params, query: { ...to.query, tab: undefined }, replace: true }
    if (section === 'types' || section === 'relations')
      return { name: 'relations', params: { project: to.params.project }, query: { root: `c:${to.params.component}`, kind: section === 'types' ? 'type' : undefined }, replace: true }
  }
  if (to.name === 'relations') {
    if (typeof to.query.root !== 'string' || !to.query.root)
      return { name: 'overview', params: to.params }
    if (to.query.root.startsWith('t:') && to.query.root.length > 2)
      return { name: 'types', params: { project: to.params.project, type: to.query.root.slice(2) }, query: { component: to.query.component }, replace: true }
    if ('view' in to.query)
      return { name: 'relations', params: to.params, query: { ...to.query, view: undefined }, hash: to.hash, replace: true }
  }
})
