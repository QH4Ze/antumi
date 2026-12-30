import { contentText } from './i18n'

export const PROJECT_EMAIL = 'hello@antumi.top'

// The site has only a Chinese and an English half.
export const projectWebsiteUrl = (): string => contentText({ zh: 'https://antumi.top/', en: 'https://antumi.top/en/' })
