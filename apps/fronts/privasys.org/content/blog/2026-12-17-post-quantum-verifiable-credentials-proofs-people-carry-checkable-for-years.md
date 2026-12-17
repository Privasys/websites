---
title: "Post-Quantum Verifiable Credentials: Proofs People Carry, Checkable for Years"
author: "B Foing"
date: "2026-12-17"
---

Every detail a person proves with the Privasys Wallet is becoming a standard verifiable credential that the person holds on their phone. Each credential is signed twice: with ES256, which every stack can check today, and with ML-DSA-65, the post-quantum signature standardised by NIST. Where the phone's secure hardware supports it, the key that ties the credential to the person is ML-DSA-65 too. A receipt an application keeps today therefore stays checkable after quantum computers break today's signatures. The credentials follow the IETF and OpenID standards that the EU and UK digital wallets build on, and they are issued by verifiers that run in attested enclaves and keep nothing about anyone. The new verifier is rolling out now, and production follows shortly. This post explains how it works, from the evidence a verifier checks to the receipt an auditor re-checks years later.

## Proofs, not copies

Privasys ID rests on one idea, set out in [Prove It Without Giving It Away](/blog/prove-it-without-giving-it-away): a person keeps their details, and an application receives a proof of exactly what it asked for, with the person's consent each time, as the [wallet post](/blog/privasys-wallet-sign-in-consent-and-who-knows-what) shows screen by screen. The [Auth SDK post](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website) shows what that gives any website that signs people in.

Until now, the proof lived only for the length of a sign-in. privasys.id checked the evidence the wallet handed it, released the verified value, and dropped the proof. A verifiable credential changes that. It is a signed statement from the verifier ("this email address was proven on this date"), bound to a key in the person's phone. The person carries it, shows only the parts an application asks for, and the application can keep the signed result as a receipt.

## Signed now, checkable for years

A receipt is only worth keeping if its signature still means something when someone checks it. An auditor may look at a sign-up five years from now. By then, a quantum computer large enough to break elliptic-curve signatures could theoretically forge a credential under today's ES256 key, and a forged receipt would look exactly like a real one. This is "sign now, forge later": the threat does not need to exist today for today's signatures to need protecting.

Every credential the attribute verifier issues therefore carries two signatures from day one:

- **ES256** (ECDSA on P-256), which every JOSE library checks today;
- **ML-DSA-65** ([FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)), NIST's lattice-based signature at security category 3, the level the industry's hybrid roadmaps converge on.

Both signatures sit on the same token, using the general JSON serialization that [RFC 9901](https://www.rfc-editor.org/info/rfc9901) defines for SD-JWT, rather than two separate tokens that could drift apart. The ML-DSA-65 key is published as a JWK of type `AKP` with the algorithm name `ML-DSA-65`, as [RFC 9964](https://www.rfc-editor.org/info/rfc9964) specifies. privasys.id requires both signatures on every presentation, with no fallback to ES256 alone. A party whose software cannot check ML-DSA yet can still check the ES256 signature, at classical assurance.

The cost is size, and it is significant. An ML-DSA-65 signature is 3,309 bytes, against 64 for ES256, so a presentation grows to a few kilobytes. The verifier signs with the ML-DSA implementation in Go's standard library, with no third-party cryptography.

## Two enclaves, one issuer

Two verifiers check the evidence behind a person's details. Both run as container applications in Intel TDX enclaves, so their code is measured and anyone can check which code is running, down to [measurements predicted before each image boots](/blog/know-your-rtmrs-before-you-boot-predicted-measurements-for-every-cvm-image-release).

**The attribute verifier** checks the raw evidence the wallet sends it: a sign-in provider's signed ID token (Google, Microsoft, LinkedIn or any OpenID Connect provider), a GitHub token it checks by calling GitHub from inside the enclave, a six-digit code it mails to an address, or a £0 card check of a billing address, which it signs only when the bank confirmed both the street line and the postcode. Every attribute states how it was established. `proven` means cryptographic or back-office evidence. `observed` means the verifier saw the value itself, over TLS from inside the enclave, with nobody vouching for it, such as a GitHub display name. Only what passed is signed.

**The identity verifier** reads electronic passports and national ID cards to the ICAO 9303 standard, as the [identity post](/blog/privasys-wallet-strong-identity-for-critical-workflows-set-up-in-two-minutes) describes. It checks the chip's signature up to the issuing country's signing authority, proves the chip is not a clone where the chip supports it, and matches the chip's portrait against a live capture. It is designed to meet the UK's GPG45 medium level of confidence, as [our post on proving a detail without giving it away](/blog/prove-it-without-giving-it-away) sets out. The document and the face are processed in memory and discarded. What comes out is a signed receipt holding a salted commitment to each field, not the fields themselves.

The two meet in one place. The wallet hands the identity receipt to the attribute verifier, with the value and salt of each field the person wants proven. The attribute verifier reaches the identity verifier over attested TLS, checks that it is the identity verifier application named in the attribute verifier's own release, and that the receipt's signing key is the one attested in its certificate. It then checks the receipt (the chip's signature and the face match passed, and the receipt is bound to this phone) and each field's commitment, and issues the post-quantum credential. Age checks such as `age_over_18` are issued only when true. An application therefore trusts one issuer for every attribute, from an email address to a passport.

## Built on the open standards

The credentials follow the same model as the EU Digital Identity Wallet: the verifier issues to the phone, and the phone presents for itself.

- **Format:** the IETF SD-JWT VC format (`dc+sd-jwt`), with selective disclosure under [RFC 9901](https://www.rfc-editor.org/info/rfc9901). Each attribute is a separate disclosure, so the person can show any subset of a credential and nothing else.
- **Issuance:** [OpenID for Verifiable Credential Issuance 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0-final.html). The wallet takes a nonce, then proves possession of up to three fresh keys and receives one credential per key.
- **Presentation:** [OpenID for Verifiable Presentations 1.0](https://openid.net/specs/openid-4-verifiable-presentations-1_0.html). privasys.id turns the attributes an application asked for into a DCQL query. The phone answers with only the chosen disclosures, plus a key-binding token that names the application, the sign-in's nonce and a hash of what was shown. The phone's hardware key signs it after Face ID, a fingerprint or the passcode.

```mermaid
sequenceDiagram
    participant W as Privasys Wallet
    participant V as Attribute verifier (enclave)
    participant I as privasys.id
    participant A as Application
    W->>V: Evidence
    V-->>W: Source proof, signed with ES256 and ML-DSA-65
    W->>V: Source proof, and proof of fresh hardware keys
    V-->>W: Credentials signed with ES256 and ML-DSA-65
    A->>I: Sign-in asking for email, over 18
    I->>W: DCQL query for those attributes
    W->>I: Chosen disclosures and key-binding token, after Face ID
    I->>I: Check both signatures, the disclosures and the key binding
    I-->>A: Verified attributes, and the signed presentation
```

Applications change nothing in their integration. privasys.id checks both issuer signatures, the disclosures, the issuer, type and expiry, that only the requested attributes were shown, and the key binding. The application receives the verified values in its ID token as before. It also receives the signed presentation in the token response, never in the ID token, and privasys.id keeps no copy.

The OpenID4VC [High Assurance Interoperability Profile](https://openid.net/specs/openid4vc-high-assurance-interoperability-profile-1_0-final.html) asks issuers to publish certificate chains. We publish keys a different way, through attestation, as described below. We therefore follow the OpenID specifications that HAIP profiles, and do not claim HAIP conformance.

## A verifier that keeps nothing

We design the verifiers for a billion people holding a hundred credentials each, and only a stateless verifier scales that far. At that scale, every row a verifier keeps about a person becomes a cost, a liability and a record someone can ask for.

The attribute verifier keeps no status list, no issuance log and no record about anyone. The only state it holds per request is an in-memory rate limit, which a restart clears. Issuing a credential costs the checks and two signatures. Instances scale out with nothing shared between them. Even the nonces are stateless: a random value with an expiry under a MAC, valid for 24 hours.

The verifier holds one secret: an HMAC key in [Enclave Vaults](/blog/enclave-vaults-rethinking-secrets-management-for-the-age-of-confidential-computing). Every key it uses is derived from that one with HKDF ([RFC 5869](https://www.rfc-editor.org/info/rfc5869)): the ES256 key, the ML-DSA-65 seed, and the keys behind nonces, challenges and mailed codes. Each derivation is a MAC call into the vault, so the root key never leaves it. A restart, a failover or a second instance derives the same keys, and only the attested verifier can use the vault key: no person can export it or use it. When the verifier moves to new keys, its previous signing key stays only to recognise proofs issued before the move, and signs nothing.

## The verifier never learns which application

A credential issuer sits in a position to watch people. If it knew which application each credential was for, it could map a person's digital life. The design removes that knowledge rather than promising not to use it.

- **The credential request does not name the application.**
- **Each credential gets its own fresh hardware key, per application**, so two applications cannot recognise a person through a shared key.
- **The credential carries no identifier:** no subject, no meaningful token id, no device or wallet identifier. The issue date is rounded to the day, the expiry down to the first of the month (an exact document expiry date is close to unique), and every disclosure has a fresh salt.
- **Issuance is separate from sign-in.** The wallet asks for a few credentials right after each check and keeps them. A sign-in presents one from the phone and never contacts the verifier, so the verifier's logs cannot be joined with a sign-in to reveal which application a person uses.

The application gets its own identifier for the person from privasys.id, as before. privasys.id knows the application. The verifier never does.

## Keys that stay in the phone

A credential is only as personal as the key it is bound to, so that key is post-quantum too wherever the phone allows it. On an iPhone with iOS 26 or later, the holder key is an ML-DSA-65 key in the Secure Enclave. On an Android 17 phone whose hardware supports ML-DSA, it is an ML-DSA-65 key in the Keystore. A stored receipt then stays unforgeable on both counts after elliptic curves fall: what the verifier stated, and who presented it. Other phones use a P-256 key in the same secure hardware, so nobody needs a newer phone to receive credentials. Either key is usable for 30 seconds after Face ID, a fingerprint or the passcode. Before it issues anything, the verifier checks that each key lives in that hardware:

- **Android:** Key Attestation, with the challenge bound to the nonce, checked against Google's roots. The key must live in the TEE or StrongBox, and the phone must boot verified software: the maker's, or a custom system whose boot key is on a list compiled into the verifier, starting with GrapheneOS.
- **iPhone:** an App Attest assertion, bound to the key and the nonce, proves the request comes from the genuine Privasys Wallet on a genuine iPhone, and that app only makes keys in the Secure Enclave. privasys.id checks the assertion and relays it to the verifier as a signed statement.

On Android, a key outside secure hardware is refused. On iPhone, the attested app never makes one. Every request that creates evidence is also signed by the phone's device key and by a key the wallet derives from the person's own secret, so evidence obtained by one person cannot be imported by another.

## Revocation without a status list

Most credential systems publish a status list that every checker downloads. We do not need one, because every presentation passes through privasys.id, which accepts it only under a holder key registered to that account for that application. Revoking a credential means deregistering its key, and it takes effect at once, at the next sign-in with any application. [Removing a device](/blog/privasys-wallet-across-your-phones-adding-moving-and-recovering), [removing an application from the wallet](/blog/privasys-wallet-you-stay-in-control-of-what-apps-can-do), a change at the source, fraud, or a rotated verifier key all trigger it. The presentation must also arrive on the same account's wallet session as the sign-in it completes, so a credential cannot be lent to someone else.

Each credential lives as long as its evidence deserves, and never longer than the check behind it:

| Attribute | Lifetime |
| --- | --- |
| Verified email address | 3 years |
| Phone number | 2 years |
| Name or profile from a sign-in provider | 2 years |
| Address, billing country | 12 months, because people move |
| From an identity document (names, age checks) | Until the document expires, at most 10 years |

## Anyone can check the issuer

A signature is only as good as the reason to trust its key. The attribute verifier's attested TLS certificate carries its application id, its image digest, and the SHA-256 of both its ES256 and its ML-DSA-65 public keys, in the extensions described in [One Slot, One Meaning](/blog/one-slot-one-meaning-the-privasys-certificate-extensions) and [RA-TLS v2](/blog/evidence-after-the-handshake-ra-tls-v2). The signing keys are therefore tied to the exact measured code that holds them: a key signs nothing until its hash is attested. privasys.id pins the verifier's public keys, and the verifier pins the vault builds it accepts, compiled into each release.

The trust that remains is stated plainly. The keys are as trustworthy as the vault's attestation, the application identity the attested runtime sets, and each new verifier release, which can derive the keys, the question [upgrading an enclave without handing it your data](/blog/upgrading-an-enclave-without-handing-it-your-data) deals with. That is why every verifier release goes through a security review and the owner's approval.

## Receipts an auditor can re-check

The signed presentation an application receives is a receipt it can keep. Years later, an auditor can re-verify it offline with the verifier's published keys, which stay in its key set marked as retired when they rotate, and standard tooling for the IETF and OpenID formats above. That check proves what was issued and shown at the time. Whether a credential was revoked later is known only to privasys.id, which applies it at every sign-in. The ML-DSA-65 signature is what keeps that check meaningful after ES256 falls.

Two pieces come next. A dated history of the verifier's keys will be published in its public repository, in commits the owner signs. A stateless counter-signature service will attest that a receipt issued before the move to post-quantum signatures verified under the retired key on a given date. It will close on a date announced in advance, or as soon as ES256 is in doubt, whichever comes first.

## How others are rolling credentials out

Verifiable credentials are moving from pilots to national infrastructure. The EU requires every member state to [offer citizens a European Digital Identity Wallet by the end of 2026](https://digital-strategy.ec.europa.eu/en/policies/eudi-regulation), and services legally required to identify their customers will have to accept it. Its [Architecture and Reference Framework](https://github.com/eu-digital-identity-wallet/eudi-doc-architecture-and-reference-framework) settles on SD-JWT VC and ISO mobile documents, issued over OpenID4VCI and presented over OpenID4VP with HAIP. In the UK, the [GOV.UK Wallet](https://gds.blog.gov.uk/2026/01/21/making-the-governments-first-digital-wallet-a-reality/) inside the GOV.UK One Login app began with the Veteran Card, the digital driving licence rolls out more widely this year, and the government [aims to offer every credential it issues there by the end of 2027](https://www.gov.uk/government/news/digital-driving-licence-coming-this-year).

These deployments sign with classical algorithms today, and post-quantum plans are on vendor roadmaps. We have not seen another deployed issuer that signs every credential with both ES256 and ML-DSA-65, binds each one to a fresh hardware key per application, post-quantum where the phone supports it, and runs as a stateless attested enclave that never learns where a credential is used. Because we build on the same formats and protocols, the credentials our wallet carries speak the language that Europe's and the UK's wallets speak.

## Proofs that outlast the threat

A person proves a detail once, keeps the credential on their own phone, and shows only what each application needs. The application receives a receipt it can keep, signed so that it stays true after quantum computers arrive. The verifier that signed it keeps nothing, never learns where the credential went, and proves which code holds its keys.

*The attribute verifier and the identity verifier are open source at [github.com/Privasys/container-app-attribute-verifier](https://github.com/Privasys/container-app-attribute-verifier) and [github.com/Privasys/container-app-identity-verifier](https://github.com/Privasys/container-app-identity-verifier). privasys.id and the Privasys Wallet are open source under the AGPL-3.0 licence at [github.com/Privasys/identity-platform](https://github.com/Privasys/identity-platform).*
