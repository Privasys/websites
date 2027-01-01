module.exports = {
    displayName: '@privasys/attestation-view',
    testEnvironment: 'jsdom',
    testMatch: ['<rootDir>/src/**/*.test.tsx'],
    // Only what internal/certificate imports; the tests can read the real file.
    moduleNameMapper: { '^\\./anchors$': '<rootDir>/test/certificates.ts' },
    transform: {
        '^.+\\.tsx?$': ['@swc/jest', {
            jsc: {
                parser: { syntax: 'typescript', tsx: true },
                transform: { react: { runtime: 'automatic' } }
            }
        }]
    }
};
