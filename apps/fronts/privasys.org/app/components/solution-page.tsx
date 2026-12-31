'use client';

import { Fragment, ReactNode } from 'react';
import Balancer from 'react-wrap-balancer';
import { PageShell } from './page-shell';

/** One link or button. An address that starts with "/" is on this site. */
interface Action {
    label: string;
    href: string;
    primary?: boolean;
    /** What the link is about, for a screen reader. */
    about?: string;
}

interface Section {
    id?: string;
    eyebrow?: string;
    title: string;
    lead?: string;
    /** The lead uses the full width of the page. */
    wide?: boolean;
    columns?: number;
    /** Smaller item titles in a two-column section. */
    compact?: boolean;
    items?: { title: string; text: string | string[]; link?: Action }[];
    note?: string;
    actions?: Action[];
}

/** A page of content/solutions. Text may hold links, as [label](address). */
export interface SolutionContent {
    eyebrow: string;
    title: string;
    intro: string;
    actions: Action[];
    sections: Section[];
}

const eyebrow = 'text-sm font-medium tracking-wide uppercase text-[#1d1d1f]/50 dark:text-[#f5f5f7]/50 mb-4';
const primary = 'px-6 py-2.5 font-bold rounded-full bg-black text-white hover:bg-black/80 dark:bg-white dark:text-black dark:hover:bg-white/80 transition-colors';
const secondary = 'px-6 py-2.5 font-bold border rounded-full text-black dark:text-white hover:bg-black hover:text-white dark:border-white dark:hover:bg-white dark:hover:text-black transition-colors';

const target = (href: string) => (href.startsWith('/') ? {} : { target: '_blank', rel: 'noopener noreferrer' });

function rich(text: string, className = 'underline'): ReactNode {
    return text.split(/(\[[^\]]+\]\([^)]+\))/).map((part, i) => {
        const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        return <Fragment key={i}>{m ? <a href={m[2]} {...target(m[2])} className={className}>{m[1]}</a> : part}</Fragment>;
    });
}

function Actions({ actions }: { actions: Action[] }) {
    return (
        <div className='mt-10 flex flex-wrap gap-4'>
            {actions.map((a) => (
                <a key={a.href} href={a.href} {...target(a.href)} className={a.primary ? primary : secondary}>{a.label}</a>
            ))}
        </div>
    );
}

/**
 * Draws one page of content/solutions. `balance` evens out the line lengths of
 * the text as well as the titles.
 */
export function SolutionPage({ content, balance = false }: { content: SolutionContent; balance?: boolean }) {
    const body = (text: string) => (balance ? <Balancer>{rich(text)}</Balancer> : rich(text));
    return (
        <PageShell activePage='solutions'>
            <section className='mt-24 lg:mt-40 w-full lg:w-3/4'>
                <p className={eyebrow}>{rich(content.eyebrow, 'hover:underline')}</p>
                <h1 className='text-5xl lg:text-[4rem]'><Balancer>{content.title}</Balancer></h1>
                <p className='hero-intro mt-8'>{rich(content.intro)}</p>
                <Actions actions={content.actions} />
            </section>

            {content.sections.map((s) => (
                <section key={s.title} id={s.id} className='mt-20 lg:mt-40 scroll-mt-28'>
                    {s.eyebrow && <p className={eyebrow}>{s.eyebrow}</p>}
                    <h2 className='text-2xl lg:text-4xl'><Balancer>{s.title}</Balancer></h2>
                    {s.lead && (
                        <p className={s.wide ? 'mt-8 text-lg' : 'mt-8 w-full lg:w-3/4'}>{s.wide ? rich(s.lead) : body(s.lead)}</p>
                    )}
                    {s.items && (
                        <div className={`mt-16 grid grid-cols-1 gap-16 lg:gap-y-20 ${s.columns === 3 ? 'lg:grid-cols-3 lg:gap-x-20' : 'lg:grid-cols-2 lg:gap-x-32'}`}>
                            {s.items.map((item) => (
                                <div key={item.title}>
                                    <h3 className={`text-xl ${s.columns === 3 || s.compact ? 'lg:text-2xl' : 'lg:text-3xl'}`}><Balancer>{item.title}</Balancer></h3>
                                    {[item.text].flat().map((t, i) => <p key={i} className={i ? 'mt-4' : undefined}>{body(t)}</p>)}
                                    {item.link && (
                                        <p className='mt-4'>
                                            <a href={item.link.href} {...target(item.link.href)} className='font-bold hover:underline' aria-label={item.link.about}>{item.link.label}&nbsp;&rsaquo;</a>
                                        </p>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                    {s.note && <p className='mt-16 w-full lg:w-3/4'>{body(s.note)}</p>}
                    {s.actions && <Actions actions={s.actions} />}
                </section>
            ))}

            <div className='mb-30' />
        </PageShell>
    );
}
