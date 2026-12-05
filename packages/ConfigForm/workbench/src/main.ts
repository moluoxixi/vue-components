import { createApp } from 'vue'
import App from './App.vue'
import { createWorkbenchRouter } from './app/router'
import './styles/index.css'

createApp(App).use(createWorkbenchRouter()).mount('#app')
