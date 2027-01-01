// @privasys/attestation-view
//
// Shared types, hook and React components for rendering Privasys-platform
// attestations. Consumed by developer.privasys.org, chat.privasys.org
// and (in a follow-up) explorer.privasys.org.

export * from './types';
export * from './use-attestation';
export { AttestationConnect } from './components/attestation-connect';
export { AttestationResultView } from './components/attestation-result-view';
export { CompositeAttestationView, computeAppSummary, computeAttestationSummary } from './components/composite-attestation-view';
export type { AttestationTargetConfig, CompositeAttestationViewProps, AggregateAttestationStatus, AttestationSummary } from './components/composite-attestation-view';
export { FieldRow } from './components/field-row';
export { Badge, BadgeSpinner, AttestationStatusBadge, TestPlatformBadge, attestationStatusOf } from './components/badge';
export type { BadgeTone, AttestationBadgeStatus } from './components/badge';
