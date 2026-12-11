import { createRouter, createWebHashHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Data from './pages/Data.vue'
import Analysis from './pages/Analysis.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: Home, name: '首页' },
    { path: '/data', component: Data, name: '数据展示' },
    { path: '/analysis', component: Analysis, name: '成果分析' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
})
