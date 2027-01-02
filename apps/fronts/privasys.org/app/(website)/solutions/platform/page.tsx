'use client';

import Balancer from 'react-wrap-balancer';
import { CliWindow } from '@privasys/cli-window';
import { PageShell } from '~/app/components/page-shell';

export default function Platform() {
    return (
        <PageShell activePage='solutions'>

            <section className='mt-24 lg:mt-40 w-full lg:w-3/4'>
                <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-4'>Solution</p>
                <h1 className='text-5xl lg:text-[4rem]'>Privasys Platform</h1>
                <p className='hero-intro mt-8'>
                    Deploy confidential applications in minutes.
                    Bring your code as a lightweight WASM module or a full container.
                    Our platform handles attestation, encryption, reproducible builds, and verification, so you can focus on building.
                </p>
            </section>

            <section className='mt-16 lg:mt-24'>
                <CliWindow title='privasys — confidential apps' />
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>Get started in four steps.</Balancer>
                </h2>
                <div className='mt-16 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10 lg:gap-x-16'>
                    <div>
                        <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-2'>Step 1</p>
                        <h3 className='text-xl lg:text-2xl'>Sign in with GitHub</h3>
                        <p className='mt-2'>Authenticate via OIDC. No account to create, no forms to fill.</p>
                    </div>
                    <div>
                        <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-2'>Step 2</p>
                        <h3 className='text-xl lg:text-2xl'>Create an application</h3>
                        <p className='mt-2'>Choose WASM or Container, name your app, and pick your deployment target.</p>
                    </div>
                    <div>
                        <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-2'>Step 3</p>
                        <h3 className='text-xl lg:text-2xl'>Upload or link your code</h3>
                        <p className='mt-2'>Link a GitHub commit for reproducible builds, or upload a pre-compiled WASM module directly.</p>
                    </div>
                    <div>
                        <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-2'>Step 4</p>
                        <h3 className='text-xl lg:text-2xl'>Deploy and verify</h3>
                        <p className='mt-2'>Your app gets its own domain, runs in hardware-protected infrastructure, and every connection is attested and verifiable.</p>
                    </div>
                </div>
                <div className='mt-10'>
                    <a href='https://developer.privasys.org'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        Open the Developer Platform
                    </a>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>Two deployment targets. Same guarantees.</Balancer>
                </h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>WASM modules</h3>
                        <p>
                            <Balancer>
                                Link a GitHub repository and the platform compiles your code via reproducible GitHub Actions builds, then deploys it inside Enclave OS Mini (Intel SGX).
                                The smallest trust boundary available: just your code and the minimal runtime needed to execute it.
                                Ideal for cryptographic operations, secrets management, and high-assurance workloads.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Containers</h3>
                        <p>
                            <Balancer>
                                Provide a container image and the platform deploys it inside Enclave OS Virtual with hardware-encrypted memory and full attestation.
                                Standard Linux workflows, standard tooling, no code changes required.
                                Ideal for existing applications, AI/ML inference, and data processing pipelines.
                            </Balancer>
                        </p>
                    </div>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>The gap between &ldquo;confidential computing&rdquo; and actual data protection.</Balancer>
                </h2>
                <p className='mt-8 text-lg'>
                    Most cloud providers now offer &ldquo;confidential VMs&rdquo; with encrypted memory.
                    But memory encryption alone does not make a system confidential.
                    Without verified disk integrity, a measured boot chain, and attested connections, your data is still exposed to the infrastructure operator.
                    The Privasys Platform closes that gap.
                </p>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Not just encrypted. Verified.</h3>
                        <p>
                            <Balancer>
                                Our hardened images include verified filesystems, authenticated disk encryption, and minimal attack surface.
                                Every component is measured at boot and included in the attestation evidence.
                                You do not just trust that the VM is confidential. You prove it.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Attested from silicon to application</h3>
                        <p>
                            <Balancer>
                                Every connection to your service carries proof of what hardware, operating system, and application code is running.
                                Verification happens during a standard TLS handshake.
                                No custom protocol, no SDK, no blind trust.
                            </Balancer>
                        </p>
                    </div>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>What the platform provides.</Balancer>
                </h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Reproducible builds</h3>
                        <p>
                            <Balancer>
                                Link a GitHub commit and the platform builds your code via automated GitHub Actions pipelines.
                                Every build is reproducible: anyone can rebuild from the same commit and verify the output matches bit-for-bit.
                                No hidden steps, no opaque toolchains.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Built-in attestation</h3>
                        <p>
                            <Balancer>
                                Every deployment automatically receives RA-TLS certificates that carry hardware attestation evidence.
                                Clients verify the attestation during a standard TLS handshake.
                                The platform also provides an interactive attestation panel for inspecting certificates, quotes, and measurements.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Identity and access</h3>
                        <p>
                            <Balancer>
                                Enclaves receive identity tokens automatically at boot, after proving their hardware and code to our attestation server.
                                No pre-shared secrets, no manual provisioning.
                                Standard identity protocols that integrate with your existing systems.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Verification libraries</h3>
                        <p>
                            <Balancer>
                                Client libraries in six languages (Python, Go, Rust, TypeScript, C#, and .NET) let anyone verify the attestation of your service with a single function call.
                                Your users can confirm exactly what is running, without trusting anyone.
                            </Balancer>
                        </p>
                    </div>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>Your app. Your domain. Zero trust routing.</Balancer>
                </h2>
                <p className='mt-8 text-lg'>
                    Every application deployed on the platform receives its own hostname
                    under <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>*.apps.privasys.org</code>.
                    Traffic is routed through our global gateway infrastructure, which inspects only the TLS handshake header to determine the destination.
                    The gateway never terminates TLS and never sees your data.
                    Encryption ends inside the hardware enclave itself.
                </p>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>L4 transparent proxy</h3>
                        <p>
                            <Balancer>
                                The gateway operates at TCP level. It reads the SNI hostname from the TLS ClientHello,
                                looks up the correct enclave, and splices the connection through.
                                No TLS termination, no HTTP parsing, no middleware.
                                Just raw, encrypted bytes forwarded straight to the hardware enclave.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Multi-region availability</h3>
                        <p>
                            <Balancer>
                                Multiple gateways run across geographically distributed regions.
                                DNS resolves your application to the nearest available gateway.
                                Every gateway is stateless and syncs its routing table from the platform,
                                so failover is automatic with zero configuration.
                            </Balancer>
                        </p>
                    </div>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>Every app is an attested MCP tool server.</Balancer>
                </h2>
                <p className='mt-8 text-lg'>
                    Every application deployed on the platform, WASM or container, is automatically exposed as a{' '}
                    <a href='https://modelcontextprotocol.io/' target='_blank' rel='noopener noreferrer' className='underline'>Model Context Protocol</a>{' '}
                    (MCP) tool server.
                    WASM apps derive typed tool manifests from the binary itself. Containers declare tools via a simple JSON manifest.
                    AI agents can discover and call your functions with full hardware attestation on every connection.
                </p>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Tools from code</h3>
                        <p>
                            <Balancer>
                                For WASM modules, each exported function becomes an MCP tool with parameter names and types derived from the WIT interface.
                                For containers, a <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys.json</code> manifest in your repository declares the tools your service exposes.
                                Either way, the manifest stays in sync with the code and is discoverable by any MCP-compatible agent.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Attested AI integration</h3>
                        <p>
                            <Balancer>
                                When an AI agent calls your tool, the connection carries a hardware attestation quote.
                                The agent can verify the enclave&apos;s identity, the exact code running inside, and the configuration — before sending any data.
                                Trust is based on hardware proof, not promises.
                            </Balancer>
                        </p>
                    </div>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>The whole platform, from your terminal.</Balancer>
                </h2>
                <p className='mt-8 text-lg'>
                    The <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys</code> CLI
                    drives everything you can do in the dashboard: sign in with your wallet, deploy WASM or container apps, manage teams and billing,
                    and verify attestation. Attestation runs <strong>client-side</strong>: the CLI challenges the enclave directly over RA-TLS and checks the hardware quote itself, so you never have to trust an intermediary.
                </p>
                <div className='mt-8'>
                    <p className='text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-2'>Install</p>
                    <p className='text-sm text-[#1d1d1f]/60 dark:text-[#f5f5f7]/60 mb-2'>macOS and Linux</p>
                    <pre className='overflow-x-auto rounded-xl bg-[#0B0F17] text-[#C9D1D9] p-4 text-sm'>
                        <code>curl -fsSL https://raw.githubusercontent.com/Privasys/cli/main/install.sh | sh</code>
                    </pre>
                    <p className='mt-5 text-sm text-[#1d1d1f]/60 dark:text-[#f5f5f7]/60 mb-2'>Windows, in PowerShell, no WSL needed</p>
                    <pre className='overflow-x-auto rounded-xl bg-[#0B0F17] text-[#C9D1D9] p-4 text-sm'>
                        <code>{'scoop bucket add privasys https://github.com/Privasys/scoop-bucket\nscoop install privasys'}</code>
                    </pre>
                    <p className='mt-3 text-sm text-[#1d1d1f]/60 dark:text-[#f5f5f7]/60'>
                        Native binaries for Windows, macOS and Linux, on x86-64 and Arm64. Scoop needs no admin rights.
                        Also available via winget (<code className='bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1 rounded'>winget install --id Privasys.CLI --exact</code>), Homebrew (<code className='bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1 rounded'>brew install Privasys/tap/privasys</code>) and <code className='bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1 rounded'>.deb</code>/<code className='bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1 rounded'>.rpm</code> packages.
                        See the <a href='https://docs.privasys.org/solutions/cli/install' className='underline hover:no-underline'>installation guide</a>.
                    </p>
                </div>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Agent-first by design</h3>
                        <p>
                            <Balancer>
                                The CLI is also a Model Context Protocol server: run <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys mcp serve</code> and your AI agent can deploy and verify confidential apps as native tools.
                                <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys agents init</code> wires it into Claude Code, Cursor, VS Code, or Gemini in a single command.
                                Every command speaks JSON and returns stable exit codes, so it scripts cleanly in CI.
                            </Balancer>
                        </p>
                    </div>
                    <div>
                        <h3 className='text-xl lg:text-3xl'>Verify, don&apos;t trust</h3>
                        <p>
                            <Balancer>
                                <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys attest</code> connects through the gateway&apos;s L4 splice, challenges the enclave with a fresh nonce, and verifies the TEE quote and the per-workload code hash.
                                Your data plane is direct: <code className='text-base bg-[#1d1d1f]/5 dark:bg-[#f5f5f7]/10 px-1.5 py-0.5 rounded'>privasys apps call</code> streams straight to the enclave over RA-TLS, with the control plane never in the path.
                            </Balancer>
                        </p>
                    </div>
                </div>
                <div className='mt-10 flex flex-wrap gap-4'>
                    <a href='https://github.com/Privasys/cli' target='_blank' rel='noopener noreferrer'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        Privasys CLI on GitHub
                    </a>
                    <a href='https://docs.privasys.org/solutions/cli'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        CLI documentation
                    </a>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>
                    <Balancer>Built for developers and entrepreneurs.</Balancer>
                </h2>
                <p className='mt-8 text-lg'>
                    Confidential computing should not require a PhD in cryptography.
                    The Privasys Platform packages years of expertise in attestation, secure boot, disk encryption with integrity, and hardware-agnostic deployment into a turnkey solution.
                    You write your application. We make it provably secure.
                </p>
                <div className='mt-10 flex flex-wrap gap-4'>
                    <a href='https://developer.privasys.org'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        Open the Developer Platform
                    </a>
                    <a href='https://github.com/Privasys' target='_blank' rel='noopener noreferrer'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        View on GitHub
                    </a>
                    <a href='https://docs.privasys.org' target='_blank' rel='noopener noreferrer'
                        className='px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors'>
                        Read the documentation
                    </a>
                </div>
            </section>

            <div className='mb-30' />

        </PageShell>
    );
}
