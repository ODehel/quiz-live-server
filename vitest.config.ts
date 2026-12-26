import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['src/**/*.test.ts'],
        // The hub listens in TLS only (US-024): one certificate is made for the run, and the clients of the tests trust it.
        globalSetup: ['src/test-support/hub-certificate.global-setup.ts'],
        setupFiles: ['src/test-support/trust-hub-certificate.ts'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'lcov'],
            include: ['src/**/*.ts'],
            exclude: ['src/**/*.test.ts', 'src/**/*.interface.ts'],
            thresholds: {
                statements: 90,
                branches: 90,
                functions: 90,
                lines: 90
            }
        }
    }
});
