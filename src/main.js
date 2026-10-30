import { createApp } from 'vue'
import App from './App.vue'
import vuetify from './plugins/vuetify'
import i18n, { onLanguageChange, shellTexts } from './i18n'
import { sendShellLanguage } from './platform/electronShell'
import { initPlatform, installPlatformOnApp } from './platform'

initPlatform()

const app = createApp(App)
installPlatformOnApp(app)
app.use(i18n).use(vuetify).mount('#app')

// The desktop app's dialogs and menus follow the editor's language.
onLanguageChange((code) => sendShellLanguage(code, shellTexts(code)))
