'use client';

import Balancer from 'react-wrap-balancer';
import { PageShell } from '~/app/components/page-shell';

const eyebrow = 'text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-4';
const primary = 'px-6 py-2.5 font-bold rounded-full bg-black text-white hover:bg-black/80 dark:bg-white dark:text-black dark:hover:bg-white/80 transition-colors';
const secondary = 'px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors';
const link = 'font-bold hover:underline';
const docs = 'https://docs.privasys.org/solutions/ai/connectors/';

const connectors = [
    {
        name: 'Mail',
        reaches: 'Gmail, Google Workspace, Outlook.com, Microsoft 365, Exchange Server and any IMAP mailbox.',
        does: 'Reads and searches your mail, labels it and drafts replies.',
        href: `${docs}mail/`
    },
    {
        name: 'Calendar',
        reaches: 'Google, Microsoft 365, Exchange Server and any CalDAV calendar.',
        does: 'Shows what is planned, finds free time and proposes events.',
        href: `${docs}calendar/`
    },
    {
        name: 'Files',
        reaches: 'Google Drive, OneDrive and SharePoint.',
        does: 'Finds documents, reads them as text and saves notes in one folder.',
        href: `${docs}files/`
    },
    {
        name: 'Meetings',
        reaches: 'Zoom and Microsoft Teams.',
        does: 'Reads the transcripts of your meetings and keeps them in your Drive.',
        href: `${docs}meetings/`
    }
];

const shared = [
    {
        title: 'You approve on your phone',
        text: 'Your wallet checks the connector and the app that is asking, then shows who wants access, what it may do and until when. An approval is for one app, and you can withdraw it at any time.'
    },
    {
        title: 'Your credential is not stored on our servers',
        text: 'What opens your account is kept on your phone and used in the connector’s memory. It is not written to a disk or a log, and the agent never receives it.'
    },
    {
        title: 'Your content stays where it is',
        text: 'Mail, events and files stay with your provider. A connector reads what a task needs and keeps no copy. Transcripts you save go to your own Drive.'
    },
    {
        title: 'You can check it',
        text: 'Each connector runs in its own hardware-protected environment and proves which code it runs. The code is open source.'
    }
];

const examples = [
    {
        ask: 'What came in since yesterday that needs an answer from me?',
        answer: 'The agent reads your new messages and lists the ones waiting for you. It can label them, so you see the result in your own mail app.'
    },
    {
        ask: 'What did we agree with the landlord about the deposit?',
        answer: 'It searches years of mail with your provider’s own search, reads the conversation and any attached document, and tells you which message the answer comes from.'
    },
    {
        ask: 'Draft an answer to this, in my usual style.',
        answer: 'It looks at how you write in your sent mail and leaves a reply in your Drafts folder. You read it, change it and send it yourself.'
    }
];

const questions = [
    {
        q: 'Do I need to install anything?',
        a: 'Only the Privasys Wallet on your phone. You use the connectors from Privasys AI in your browser.'
    },
    {
        q: 'Can an agent send mail or delete my files?',
        a: 'No. The connectors have no tool for either, so a hidden instruction in an email cannot trigger them. Today an agent leaves drafts and proposals. Sending will be a separate permission that you grant on your phone.'
    },
    {
        q: 'How do I stop access?',
        a: 'Open Access in your wallet and remove the approval. The connector refuses the next call.'
    },
    {
        q: 'What happens when a connector restarts?',
        a: 'It has forgotten everything. Your phone asks you again, and normally one tap reconnects the account.'
    },
    {
        q: 'My account is somewhere else. Can you add it?',
        a: 'We are building more connectors, and the shared SDK is open so that you can write one too. Tell us what you need.'
    }
];

export default function ConnectorsPage() {
    return (
        <PageShell activePage='solutions'>

            <section className='mt-24 lg:mt-40 w-full lg:w-3/4'>
                <p className={eyebrow}><a href='/solutions/ai/' className='hover:underline'>Privasys AI</a></p>
                <h1 className='text-5xl lg:text-[4rem]'>
                    <Balancer>Give your agent reach. Keep your keys.</Balancer>
                </h1>
                <p className='hero-intro mt-8'>
                    Connectors let the agents in Privasys Harness work with the accounts you already
                    have: your mail, calendars, files and meetings. You approve each account on your
                    phone, and what opens it is never stored on our servers.
                </p>
                <div className='mt-10 flex flex-wrap gap-4'>
                    <a href='https://ai.privasys.org' target='_blank' rel='noopener noreferrer' className={primary}>Try it now</a>
                    <a href={docs} target='_blank' rel='noopener noreferrer' className={secondary}>Read the documentation</a>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'><Balancer>One part of a private assistant</Balancer></h2>
                <p className='mt-8 w-full lg:w-3/4'>
                    An assistant needs somewhere to think, something to remember and a way to act. In
                    Privasys AI, the model answers, the harness runs the agent, your Drive is its memory
                    and the connectors are its reach. Each part runs in its own protected environment,
                    and they check each other before any data moves.
                </p>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>Available connectors</h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    {connectors.map((c) => (
                        <div key={c.name}>
                            <h3 className='text-xl lg:text-3xl'>{c.name}</h3>
                            <p>{c.does}</p>
                            <p className='mt-4'>{c.reaches}</p>
                            <p className='mt-4'>
                                <a href={c.href} target='_blank' rel='noopener noreferrer' className={link} aria-label={`${c.name} connector documentation`}>Learn more&nbsp;&rsaquo;</a>
                            </p>
                        </div>
                    ))}
                </div>
                <p className='mt-16 w-full lg:w-3/4'>
                    More will follow. Every connector is built on the same foundations, so each new one
                    asks for your approval and protects your account in the same way.
                </p>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>The same rules for every connector</h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-20'>
                    {shared.map((s) => (
                        <div key={s.title}>
                            <h3 className='text-xl lg:text-3xl'><Balancer>{s.title}</Balancer></h3>
                            <p>{s.text}</p>
                        </div>
                    ))}
                </div>
            </section>

            <section id='mail' className='mt-20 lg:mt-40 scroll-mt-28'>
                <p className={eyebrow}>An example</p>
                <h2 className='text-2xl lg:text-4xl'>What it looks like with your mail</h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-3 gap-16 lg:gap-x-20'>
                    {examples.map((e) => (
                        <div key={e.ask}>
                            <h3 className='text-xl lg:text-2xl'><Balancer>{`“${e.ask}”`}</Balancer></h3>
                            <p>{e.answer}</p>
                        </div>
                    ))}
                </div>
                <p className='mt-16 w-full lg:w-3/4'>
                    The connector looks for login codes, password-reset links and sign-in links in the
                    text of a message, and removes the ones it recognises.
                </p>
                <div className='mt-10'>
                    <a href={`${docs}mail/`} target='_blank' rel='noopener noreferrer' className={secondary}>More about the Mail connector</a>
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>Common questions</h2>
                <div className='mt-16 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-x-32 lg:gap-y-16'>
                    {questions.map((x) => (
                        <div key={x.q}>
                            <h3 className='text-xl lg:text-2xl'><Balancer>{x.q}</Balancer></h3>
                            <p>{x.a}</p>
                        </div>
                    ))}
                </div>
            </section>

            <section className='mt-20 lg:mt-40'>
                <h2 className='text-2xl lg:text-4xl'>Build your own</h2>
                <p className='mt-8 w-full lg:w-3/4'>
                    The shared SDK covers approvals, sign-in, credentials and access checks. You write
                    the part that talks to your service. The SDK is licensed under Apache-2.0, so you
                    can use it in proprietary connectors too.
                </p>
                <div className='mt-10 flex flex-wrap gap-4'>
                    <a href={`${docs}writing-a-connector/`} target='_blank' rel='noopener noreferrer' className={secondary}>Write a connector</a>
                    <a href='https://github.com/Privasys/connectors' target='_blank' rel='noopener noreferrer' className={secondary}>View the code</a>
                </div>
            </section>

        </PageShell>
    );
}
