module.exports = {
    displayName: '@privasys/attestation-view',
    testEnvironment: 'jsdom',
    testMatch: ['<rootDir>/src/**/*.test.tsx'],
    transform: {
        '^.+\\.tsx?$': ['@swc/jest', {
            jsc: {
                parser: { syntax: 'typescript', tsx: true },
                transform: { react: { runtime: 'automatic' } }
            }
        }]
    }
};
