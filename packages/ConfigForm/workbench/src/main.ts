import { createApp } from 'vue'
import App from './App.vue'
import { createWorkbenchRouter } from './app/router'
// Programmatic confirmations do not go through the template style resolver.
import 'element-plus/es/components/message-box/style/index'
import './styles/index.css'

createApp(App).use(createWorkbenchRouter()).mount('#app')
