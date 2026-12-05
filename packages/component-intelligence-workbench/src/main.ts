import { createApp } from 'vue'
import { router, Workbench } from './workbench'

createApp(Workbench).use(router).mount('#app')
