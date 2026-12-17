---
title: "Privasys Auth SDK: Self-Sovereign Sign-In for Every Website"
author: "B Foing"
date: "2026-12-16"
---

Any website can now hand its sign-in to Privasys and give its users control of their own data. The Privasys Auth SDK is one script: a site adds it, calls `connect()`, and has passwordless sign-in without storing a single credential. People sign in with the [Privasys Wallet](/blog/privasys-wallet-sign-in-consent-and-who-knows-what) on their phone, which keeps their details with them and releases each one only when they consent to it. The SDK, the identity provider behind it and the wallet are open source, and every connection to them uses post-quantum key exchange wherever the device supports it. This post introduces version 1.9.0. It starts with what the SDK gives any website, then shows how far it goes for applications that also run on the Privasys platform.

## Why sign-in needed rethinking

Signing in to a website has always meant handing it a copy of yourself: an email address, a password, and over time a profile of everything you have told it. The website carries the cost of protecting that store, and the person carries the risk when it leaks or is sold.

Web 2 changed the scale. Around twenty years ago, a few giant platforms such as Google and Facebook began to gather the data of billions of people in one place, and their social logins spread that reach across the web. "Sign in with Google" removed a password, and told Google one more site the person uses. Websites came to depend on these platforms to know their own users, and people lost track of who holds what about them.

We wanted the opposite arrangement, set out when we [introduced Privasys ID](/blog/prove-it-without-giving-it-away): the website gets a person it can trust, the person keeps their details, and no one in the middle collects a profile. The Auth SDK is how a website plugs into that arrangement.

## What a website gets

A website that adopts the SDK stops running authentication. It keeps no password database, runs no reset flow, and holds no secret that a breach could expose. privasys.id, our identity provider, runs every sign-in, and the website receives a signed token naming the person.

A wallet sign-in uses a passkey: a key pair created on the phone, kept in its secure hardware, and released only by Face ID or a fingerprint. There is nothing to type into a phishing page and nothing on a server worth stealing, because the server only ever holds the public half. People without the wallet are still welcome. They sign in with a passkey on their computer, with Google, Microsoft or GitHub, or through [their organisation's own Microsoft tenant](/blog/your-organisations-sign-in-its-own-microsoft-tenant-and-its-own-design), and the website receives the same kind of token.

## Every screen, already built

Removing passwords is only half of authentication. The other half is the interface: the page where a person chooses how to sign in, the wait while their phone is asked, and every message for when something goes wrong. Each of those screens takes work to build and is easy to get wrong, and a confusing one costs a site its users. The SDK comes with all of them.

The sign-in gate takes the site's name, logo, pitch, colours and fonts, and speaks the site's language. The "Secured by Privasys ID" seal stays on every theme, so people recognise where they are signing in, whichever site they are on. A person scans the QR code once per browser. After that, a browser they trust sends a notification to their phone, even on a site they have never used.

Some services must show only their own design: a public service built on a national design system, or a bank with strict brand rules. For them, the SDK runs headless. The SDK's frame stays invisible and still runs every flow and holds every credential and key. The page receives the sign-in options and each step's progress as data, and draws them with its own components. Every other screen the SDK would show, "Privasys ID can't be reached" included, can arrive as data too, with the same words, buttons and flow, so the whole experience looks like the service itself. A passkey needs a click inside the frame, so a headless sign-in offers the wallet and the other providers. A service whose users rely on passkeys keeps the visible gate, in its own theme.

![The sign-in gate in its default theme, for a sample application called Privasys Drive: the pitch on the left, and on the right Continue with Privasys ID above Passkey, Google, Microsoft and GitHub](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/signin-gate.png "The sign-in gate, default theme")
![The same sign-in gate in an adopter's theme, with a serif font, a warm background and a purple button, and the Secured by Privasys ID seal still in the header](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/signin-gate-themed.png "The same gate in the site's own theme")
![A headless sign-in drawn by the page in the style of a government design system: buttons to sign in with the organisation's own staff accounts, Google, Microsoft and Privasys ID](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/headless.png "Headless: the site draws the options in its own design system")

The SDK also deals with what goes wrong, with no code from the site:

- **Sessions stay fresh.** Tokens renew in the background, coordinated across the site's tabs.
- **Every tab stays in step.** Signing in, signing out and an expired session reach each open tab at once.
- **Privasys ID out of reach.** A screen says so, counts down and tries again by itself, with a button to try at once. The person's work stays on the page.
- **A phone that does not answer.** The gate offers the QR code instead, or on a phone opens the wallet directly. If the wallet does not open, the gate says so and offers the QR code for another device.
- **An outdated page.** When a page's copy of the SDK no longer fits the sign-in frame, a screen asks the person to reload.

![The Privasys ID can't be reached screen: the explanation on the left that nothing is lost, and on the right a countdown before the next attempt with a Try now button](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/unreachable.png)

The site keeps two simple choices: what to show when a session ends, usually the gate again with one call, and how to offer a retry when someone does not finish signing in in time.

## What the person keeps

With the wallet, a person's details live on their phones. An application receives a name or an email address only when it declared that it needs the detail and the person approved it on their phone, with the exact value shown. That makes data minimisation the default: an application asks for what it needs, and gets nothing else. The person stays in control afterwards too, and can [remove an application or decide what it may spend](/blog/privasys-wallet-you-stay-in-control-of-what-apps-can-do) from the wallet.

An application can also rely on what it receives. A detail such as an email address, a phone number or a postal address reaches it only once proven, and privasys.id checks that proof at every sign-in. We are now turning each proof into a credential the person carries, signed to stay checkable for years, as [our post on post-quantum verifiable credentials](/blog/post-quantum-verifiable-credentials-proofs-people-carry-checkable-for-years) explains. A detail from [an identity document](/blog/privasys-wallet-strong-identity-for-critical-workflows-set-up-in-two-minutes) can even travel as a proof alone: an application learns that a person is over 18 without ever seeing their date of birth.

Each application also knows the person by its own identifier, which no other application sees. Two services therefore cannot join their records into one profile, even if they wanted to. The identifiers are derived from the person's recovery secret, so they survive the loss of a phone, as described in [adding, moving and recovering the wallet](/blog/privasys-wallet-across-your-phones-adding-moving-and-recovering).

The identity provider in the middle keeps no profile either. privasys.id knows a wallet account by a random value, the passkeys that sign for it, and which identifier each application has for the person, so that an application's messages reach the right phone. It holds no name, no email address and none of the details shared from the wallet between sign-ins. For a person who signs in with Google, Microsoft or GitHub instead, it keeps that provider's account number as the account's identifier. The "Who knows what" section of the [wallet post](/blog/privasys-wallet-sign-in-consent-and-who-knows-what) lists every party and what each sees. **No central copy of a person's details exists to harvest, sell or hand over.**

## Code you can check, keys built for the future

A sign-in system asks for a great deal of trust, so we publish all of it. The SDK, privasys.id and the Privasys Wallet are open source under the AGPL-3.0 licence, at [github.com/Privasys/identity-platform](https://github.com/Privasys/identity-platform). A business can read the code it integrates, and so can the people who sign in through it.

Encrypted traffic recorded today could be decrypted by a quantum computer in a few years, so we protect the key exchange now. Every TLS connection to Privasys hosts, privasys.id and the relay included, negotiates X25519MLKEM768 whenever the browser or the phone offers it. That exchange combines the classical X25519 with the post-quantum ML-KEM-768, so the session stays safe as long as either one holds.

## Going further: a sealed channel into secure hardware

Everything so far works on any website. Applications that also run on the Privasys platform get one more capability, and it changes what a person can trust.

These applications run in an enclave, as [our guide to an attested web](/blog/a-practical-guide-for-an-attested-web) describes: a protected area of the processor that keeps the code and its data encrypted in memory, out of reach of the cloud provider, the host's operating system and us. The processor can prove which code runs inside, with a signed statement called an attestation, described in [binding attestation to the TLS session](/blog/binding-attestation-to-the-tls-session). An enclave only protects a person's data, though, if their browser talks to the enclave itself rather than to a server in front of it.

That is what `app(host)` does. It opens a channel from the page into the enclave, sealed with a key that exists only in the browser and in the enclave. The gateways, the relay and the cloud provider carry the traffic without being able to read it. Before the channel opens, the person's wallet checks the enclave's attestation, and the approval screen on the phone shows the code and links it to its published release. The person never has to take a server's word for what runs on the other side.

```mermaid
flowchart TB
    subgraph Browser
        P["Your page<br/>(client bundle)"]
        F["Frame on privasys.id<br/>(tokens, channel keys)"]
    end
    W["Privasys Wallet<br/>(details, passkeys)"]
    I["privasys.id<br/>(identity provider and relay)"]
    E["Your app's enclave"]
    P <-- "postMessage" --> F
    F <-- "QR code or notification" --> I
    I <--> W
    W -- "checks attestation" --> E
    F <-- "sealed channel" --> E
```

A sealed session involves five parts, and each holds only what it needs.

**The client bundle** runs in your page. It exposes the API (`connect()`, `app()`, `onSessionChange()`) and draws the screens. It holds no token and no key.

**The frame** is a hidden page on privasys.id, embedded by the client. It keeps the session, renews the access token and holds the keys of every sealed channel. Your page talks to it only through `postMessage`, and the frame answers only the page that embedded it. Its storage belongs to privasys.id, so your page cannot read it, and browsers keep a separate copy for each site that embeds it.

**The wallet** checks the attestation, shows the approval screen and signs the approval with its passkey. It then uploads an app approval to privasys.id: a statement signed by the wallet that binds the enclave's key, the application's code and the person's identifier for that application.

**privasys.id** checks the wallet's signature and issues the session. Its relay carries the rendezvous between the frame and the wallet: a QR code, a notification, or on a phone a button that opens the wallet. The relay decides nothing, and it never holds the channel's key.

**The enclave** runs your application. Its runtime ends the sealed channel and passes each request to your application as plain HTTP, with the person's identifier in the `X-Privasys-Sub` header. The runtime removes that header from anything arriving from outside, so your application knows who sent a request from one header, and `X-Privasys-Transport` says whether it came over the sealed channel.

The frame builds the channel with WebCrypto: an ephemeral P-256 key agreement with the enclave, HKDF-SHA256 to derive the session key and a prefix for each direction, and AES-256-GCM for every request, response, stream and WebSocket frame. The wallet binds the session to the attestation it checked, the step the [session relay post](/blog/bringing-attestation-to-the-browser-the-session-relay-pattern) explains in full. Each [sealed WebSocket](/blog/a-two-way-sealed-channel-websockets-over-the-session-relay) gets its own nonce prefixes under the session key and binds every frame to its stream and path. A page can also hand the channel to an existing web app as a drop-in `fetch` and `WebSocket`, so the app's own code reaches the enclave unchanged. The wallet's own attested connections to enclaves already require the hybrid post-quantum exchange, and the browser's channel moves to a hybrid X-Wing handshake (X25519 with ML-KEM-768) next. privasys.id already accepts its keys.

The sealed channel needs a wallet sign-in, because the wallet is the party that checks the enclave. A person who signs in another way reaches the same application directly over HTTPS, with a token for that application and the same requests, streams, WebSockets and drop-in `fetch`.

## A channel that survives updates

An enclave's code changes over time, and each change matters to the person: a new version is new code with access to their data, a question we explored in [upgrading an enclave without handing it your data](/blog/upgrading-an-enclave-without-handing-it-your-data). The app approval handles this without asking the person more often than necessary.

When the enclave forgets an idle session, after fifteen minutes or on a restart, the frame reopens the channel from the stored approval, without the person, and replays the request. When the application's code or the platform under it changes, the enclave refuses the old approval and names the reason. Only then does the person need to act: they approve the new version from their phone, after the wallet has checked it.

```mermaid
sequenceDiagram
    participant P as Your page
    participant F as privasys.id frame
    participant W as Wallet
    participant E as App enclave
    P->>F: app(host)
    F->>E: Reopen from the app approval
    E-->>F: Refused, the app's code changed
    F->>P: Screen: approve the new version
    P->>F: The person taps Approve in Privasys Wallet
    F->>W: Notification, through privasys.id
    W->>E: Check the new attestation
    W->>F: New app approval, through privasys.id
    F->>E: Reopen the same channel
    F-->>P: The same channel object, working again
```

## The same screens in every application

The sealed channel brings its own moments when the person is needed: the first use of an application, a new version to approve, an enclave restarting. An application update is the moment a person most needs to recognise what they are looking at. If each application explained it in its own words and design, a person using several of them would learn to click through whatever appeared. The SDK therefore draws these screens too, in the layout of the sign-in gate: the application's name and logo in the header beside the "Secured by Privasys ID" seal, the explanation on the left, the action on the right, and one column on a phone.

![The SDK's screen for an updated application: the header with the application's name and the Secured by Privasys ID seal, an explanation on the left that the code changed and the wallet checks the new version against its published release, and on the right an Approve in Privasys Wallet button with a Not now link](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/new-version.png "A new version of the application to approve")
![The waiting screen: Approve on your phone on the left with what to do if no notification arrives, and on the right Check your phone with a two-minute countdown, a Send the notification again button and Cancel](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/waiting.png "Waiting for the phone")
![The not responding screen: the application may be restarting after an update, nothing is lost, and on the right a countdown before the next attempt with a Try now button](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/not-responding.png "The application is restarting")
![The session ended screen: Sign in again to carry on, with the person's work still on the page, and on the right a Sign in again button and a Not now link](/blog/privasys-auth-sdk-self-sovereign-sign-in-for-every-website/session-ended.png "The Privasys ID session ended")

| Screen | When it appears |
| --- | --- |
| Approve the app | The first use of the application in this browser. |
| Approve the new version | The application's code changed. |
| Approve the updated platform | The platform under the application changed. |
| Approve again | The approval expired, or can no longer be used. |
| Check your phone | The wallet has been asked: a countdown, "Send the notification again" and Cancel. |
| Not approved | The request was not answered in time, or could not reach the phone. |
| Connecting securely | Opening a channel takes more than a moment. |
| Opening in a moment | The enclave limits how often a session reopens, and the SDK waits with a countdown. |
| Not responding | The enclave does not answer, during a restart for example, and the SDK keeps trying. |
| Your session ended | The Privasys ID session ended, or another sign-in replaced it. |
| Allow spending | The application asks to spend credits and has no consent yet. |
| No credits | The account has no credits left for this request. |

A phone that buzzes for no reason trains its owner to approve without reading. **With its own screens, the SDK asks the person's phone only after a tap on one of them.** A notification therefore always follows something the person did, and a page that reconnects in the background never wakes a phone on a desk. "Not now" closes the screen, and a small banner offers the approval later. The page stays mounted under every screen, so a half-written form or an open document is still there afterwards. The two credit screens serve applications that [charge by the call](/blog/charging-by-the-call-on-privasys-attested-pricing-in-two-runtimes), where the person consents before anything is spent.

These screens follow the site's theme, and `screenTexts` rewords or translates every text; English is the default. Their styles live in a constructed stylesheet inside their own shadow root, so a page with a strict Content Security Policy still shows them as designed. A headless page receives them as data, like the sign-in screens. A page that prefers to drive everything itself from the channel's state and errors sets `screens: 'app'`.

## Approvals for your application's keys

The same frame carries approvals beyond sign-in. An application on the platform keeps its keys in [Enclave Vaults](/blog/enclave-vaults-identity-consent-and-rules-three-questions-behind-every-key-approval), and some operations on them need the owner's approval, such as letting an updated version of the application open its data key. With `approve(request)`, the application's own website asks for that approval: the gate shows what is asked, the wallet shows exactly what the approval binds, and the page receives a token valid for that one operation. Before it starts, privasys.id checks that the session was signed in with the wallet, that the page is registered for the site, and that the site stands for the application. The owner approves where they already work, with no separate console.

## What an integration looks like

A website that only wants sign-in needs the script and two calls:

```html
<script src="https://privasys.id/auth/v1/privasys-auth-client.iife.js"></script>
```

```ts
const auth = new Privasys.AuthFrame({
  clientId: 'my-site',
  appName: 'My App',
  presentation: 'page',                // the two-column sign-in gate, over the whole page
});

auth.onSessionChange((session) => render(session));   // every tab of the site
await auth.connect();                                  // a silent return, or the sign-in gate
```

An application on the Privasys platform names its host, and reaches its enclave through the sealed channel:

```ts
const auth = new Privasys.AuthFrame({
  clientId: 'my-site',
  appName: 'My App',
  apps: ['my-app.apps.privasys.org'],   // approved in the same tap as the sign-in
  presentation: 'page',
});

await auth.connect();
const api = await auth.app('my-app.apps.privasys.org');
const res = await api.request('GET', '/api/v1/me');   // sealed end to end
```

The page keeps one frame for its lifetime and writes no code for idle timeouts, restarts, updates or expired sessions. On the server, the application reads `X-Privasys-Sub`.

## Sign-in that leaves people in charge

The Auth SDK gives any website passwordless sign-in with nothing to store, and gives each person control of what they share and with whom. On the Privasys platform, it goes one step further, with a channel into the application that only the browser and the enclave can read, and code the person's own phone has checked. All of it is open source, and it starts with one script tag.

*The Auth SDK, privasys.id and the Privasys Wallet are open source under the AGPL-3.0 licence at [github.com/Privasys/identity-platform](https://github.com/Privasys/identity-platform). The [Auth SDK documentation](https://docs.privasys.org/solutions/privasys-id/auth-sdk) lists every screen and option, and the [integration tutorial](https://docs.privasys.org/tutorials/integrate-auth-sdk) builds a complete page step by step.*
