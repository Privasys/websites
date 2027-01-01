import type { AttestationExpectations } from '@privasys/attestation-view';
import type { Instance } from '~/lib/types';

// What the reports in chat are compared with. A report that can be compared
// with nothing is never verified (computeAppSummary).

/** The app id in a management attest URL, as the app's certificate states it
 *  (undashed hex). Undefined when the URL names no app id, as the one of a
 *  fleet without an app deployment (/ai/instances/<id>/attest). */
function certificateAppId(attestUrl?: string): string | undefined {
    const id = /\/apps\/([0-9a-f-]{36})\/attest/i.exec(attestUrl ?? '')?.[1].replace(/-/g, '').toLowerCase();
    return id?.length === 32 ? id : undefined;
}

/** The app that answers the prompts. */
export function expectedAi({ attest_url, loaded_model: model }: Pick<Instance, 'attest_url' | 'loaded_model'>): AttestationExpectations {
    return {
        appId: certificateAppId(attest_url),
        modelDigest: model?.digest,
        labels: model ? { modelDigest: `matches expected model "${model.label ?? model.name}"` } : undefined
    };
}

/** A tool: its app, and the image it is expected to run. */
export function expectedTool(attestUrl?: string, imageDigest?: string): AttestationExpectations {
    return { appId: certificateAppId(attestUrl), workloadImageDigest: imageDigest };
}
