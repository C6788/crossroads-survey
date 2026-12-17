import { createRouter, createWebHashHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Data from './pages/Data.vue'
import FourRounds from './pages/FourRounds.vue'
import Control from './pages/Control.vue'
import Analysis from './pages/Analysis.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: Home, name: '首页' },
    { path: '/rounds', component: FourRounds, name: '数据展示', meta: { standalone: true } },
    { path: '/control', component: Control, name: '智能配时' },
    { path: '/data', component: Data, name: '周五调查表' },
    { path: '/analysis', component: Analysis, name: '成果分析' },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: () => ({ top: 0 }),
})
