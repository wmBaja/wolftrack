import { defineConfig, devices } from '@playwright/test'
import baseConfig from './playwright.config'

export default defineConfig({
  ...baseConfig,
  testMatch: '**/performance.spec.ts',
  testIgnore: undefined,
  reporter: 'list',
  use: {
    ...baseConfig.use,
    headless: true,
  },
  projects: [{
    name: 'chromium',
    use: { ...devices['Desktop Chrome'] },
  }],
})
