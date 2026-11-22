// Styles
import '@mdi/font/css/materialdesignicons.css'
import 'vuetify/styles'
import '@/styles/louditude.css'

// Vuetify
import { createVuetify } from 'vuetify'
import { en, es, de, fr, it, uk, pl, tr, pt, ja, ko, zhHans, zhHant, ru } from 'vuetify/locale'
import { currentLanguage, onLanguageChange } from '@/i18n'

/**
 * The game's look (docs/architecture/ui-theme.md): dark, the piano's paint as the accent (buttons get the
 * paint gradient in styles/louditude.css), surfaces as the VST's units.
 */
const louditude = {
  dark: true,
  colors: {
    background: '#0e0b0a',
    surface: '#1d1a19',
    'surface-bright': '#2a2624',
    'surface-variant': '#3a3634',
    'on-surface-variant': '#ededed',
    primary: '#cf0031',
    secondary: '#820082',
    accent: '#cf0031',
    error: '#ff4d4f',
    info: '#7aa7ff',
    success: '#5ed39a',
    warning: '#fd6f00',
  },
  variables: {
    'border-color': '#ffffff',
    'border-opacity': 0.12,
    'high-emphasis-opacity': 0.93,
    'medium-emphasis-opacity': 0.7,
    'disabled-opacity': 0.4,
    'hover-opacity': 0.08,
    'focus-opacity': 0.14,
  },
}

const vuetify = createVuetify({
  // Vuetify's own texts (close buttons, "No data", file counts) in the editor's language (src/i18n).
  locale: {
    locale: currentLanguage(),
    fallback: 'en',
    messages: { en, es, de, fr, it, uk, pl, tr, pt, ja, ko, 'zh-Hans': zhHans, 'zh-Hant': zhHant, ru },
  },
  theme: {
    defaultTheme: 'louditude',
    themes: { louditude },
  },
  defaults: {
    VBtn: { rounded: 'md' },
    VCard: { rounded: 'lg' },
    VTextField: { variant: 'outlined', density: 'comfortable' },
    VTextarea: { variant: 'outlined' },
    VSelect: { variant: 'outlined', density: 'comfortable' },
    VAutocomplete: { variant: 'outlined', density: 'comfortable' },
    VCombobox: { variant: 'outlined', density: 'comfortable' },
    VSlider: { color: 'primary', trackColor: 'grey-darken-2' },
    VCheckbox: { color: 'primary' },
    VSwitch: { color: 'primary', inset: true },
    VRadioGroup: { color: 'primary' },
    VProgressLinear: { color: 'primary' },
    VProgressCircular: { color: 'primary' },
  },
})

onLanguageChange((code) => {
  vuetify.locale.current.value = code
})

export default vuetify
