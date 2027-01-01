import { describe, expect, it } from '@jest/globals';
import { attestationStatusOf, computeAppSummary, type AttestationExpectations, type AttestationState } from '@privasys/attestation-view';
import { expectedAi, expectedTool } from './expected-app';

const APP_ID = 'a1'.repeat(16);
const IMAGE = 'c0'.repeat(32);
const MODEL = 'd0'.repeat(32);

/** The state after a genuine report whose every check passed. */
const genuine = {
    result: { quote: { raw_base64: 'AAAA', is_mock: false } },
    quoteVerify: { success: true, status: 'OK' },
    quoteBinding: {
        status: 'match', ownContext: true,
        appValues: new Map([['1.3.6.1.4.1.65230.4.1', APP_ID], ['1.3.6.1.4.1.65230.4.2', IMAGE], ['1.3.6.1.4.1.65230.5.4.5', MODEL]])
    }
} as unknown as AttestationState;
const badge = (expected: AttestationExpectations) => attestationStatusOf(computeAppSummary(genuine, expected), true);

const unknown = { status: 'failed', reason: 'App not known' };
const own = '/api/v1/apps/a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/attest';
const other = own.replace('a1a1a1a1-', 'b1b1b1b1-');
const fleet = '/api/v1/ai/instances/a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1/attest';
const model = (digest: string) => ({ name: 'm', digest }) as Parameters<typeof expectedAi>[0]['loaded_model'];

describe('the badge of the AI', () => {
    it('is not verified when neither its app nor its model is known', () => {
        expect(badge(expectedAi({ attest_url: fleet, loaded_model: null }))).toEqual(unknown);
        expect(badge(expectedAi({ attest_url: fleet, loaded_model: model('') }))).toEqual(unknown);
    });

    it('compares what is known', () => {
        expect(badge(expectedAi({ attest_url: fleet, loaded_model: model(MODEL) })).status).toBe('verified');
        expect(badge(expectedAi({ attest_url: fleet, loaded_model: model(IMAGE) })).reason).toBe('Digest mismatch');
        expect(badge(expectedAi({ attest_url: `https://api${own}`, loaded_model: null })).status).toBe('verified');
        expect(badge(expectedAi({ attest_url: other, loaded_model: model(MODEL) })).reason).toBe('Digest mismatch');
    });
});

describe('the badge of a tool', () => {
    it('is not verified when neither its app nor its image is known', () => {
        expect(badge(expectedTool('/api/v1/apps/some-name/attest'))).toEqual(unknown);
        expect(badge(expectedTool(undefined, ''))).toEqual(unknown);
    });

    it('compares what is known', () => {
        expect(badge(expectedTool(own)).status).toBe('verified');
        expect(badge(expectedTool('/api/v1/apps/some-name/attest', IMAGE)).status).toBe('verified');
        expect(badge(expectedTool(other, IMAGE)).reason).toBe('Digest mismatch');
        expect(badge(expectedTool(own, MODEL)).reason).toBe('Digest mismatch');
    });
});
