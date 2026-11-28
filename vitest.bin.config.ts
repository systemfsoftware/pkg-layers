import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'bin',
    include: ['tests/bin/**/*.test.ts'],
  },
})
