module.exports = {
    displayName: 'chat.privasys.org',
    testEnvironment: 'jsdom',
    testMatch: ['<rootDir>/lib/**/*.test.ts'],
    moduleNameMapper: {
        '^~/(.*)$': '<rootDir>/$1',
        '^@privasys/attestation-view$': '<rootDir>/../../../libs/attestation-view/src/index.ts'
    },
    transform: {
        '^.+\\.tsx?$': ['@swc/jest', {
            jsc: {
                parser: { syntax: 'typescript', tsx: true },
                transform: { react: { runtime: 'automatic' } }
            }
        }]
    }
};
