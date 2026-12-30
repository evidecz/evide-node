import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['test/**/*.test.ts'],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            // Generated from the OpenAPI document: one-line delegations to
            // the transport, covered by the "every operation" test and the
            // conformance suite rather than line by line.
            exclude: ['src/generated/**'],
            reporter: ['text', 'json-summary'],
            thresholds: {
                lines: 95,
                statements: 95,
                functions: 95,
                branches: 90,
            },
        },
    },
})
