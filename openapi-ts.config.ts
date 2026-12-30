import { defineConfig } from '@hey-api/openapi-ts'

export default defineConfig({
    input: '../../backend/docs/openapi/machine_swagger.json',
    output: { path: 'src/generated' },
    plugins: ['@hey-api/typescript'],
})
