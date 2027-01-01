import { defineConfig, devices } from '@playwright/test';
import path from 'path';

const EXPLORER_URL = process.env.E2E_EXPLORER_URL || 'http://localhost:54281';
const E2E_DIR = __dirname;

export default defineConfig({
    testDir: E2E_DIR,
    // Outside the app: the dev server reloads the page when a file there changes.
    outputDir: path.resolve(E2E_DIR, '..', '..', '..', '..', 'dist', 'e2e', 'explorer'),
    fullyParallel: false,
    retries: 0,
    workers: 1,
    timeout: 60_000,
    expect: { timeout: 10_000 },

    use: {
        baseURL: EXPLORER_URL,
        screenshot: 'on',
        trace: 'on-first-retry',
        ignoreHTTPSErrors: true,
        ...devices['Desktop Chrome']
    },

    /* Start the explorer here unless the tests are pointed at a deployed one */
    ...(process.env.E2E_EXPLORER_URL ? {} : {
        webServer: {
            command: 'npx next dev -p 54281',
            port: 54281,
            timeout: 120_000,
            reuseExistingServer: true,
            cwd: path.resolve(E2E_DIR, '..')
        }
    }),

    projects: [
        {
            name: 'explorer',
            testMatch: '**/*.spec.ts'
        }
    ]
});
