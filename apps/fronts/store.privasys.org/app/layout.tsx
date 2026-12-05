import type { Metadata } from 'next';
import Link from 'next/link';
import { Footer } from '@privasys/ui';
import '~/styles/globals.css';

const FAVICON = '/favicon';

export const metadata: Metadata = {
    title: 'Privasys App Store',
    description: 'Browse confidential applications that run inside hardware-protected enclaves. Every listing is independently verifiable by remote attestation.',
    icons: [
        { rel: 'apple-touch-icon', sizes: '180x180', url: `${FAVICON}/apple-touch-icon.png` },
        { rel: 'icon', type: 'image/png', sizes: '96x96', url: `${FAVICON}/favicon-96x96.png` },
        { rel: 'icon', type: 'image/svg+xml', url: `${FAVICON}/favicon.svg` },
        { rel: 'shortcut icon', url: `${FAVICON}/favicon.ico` }
    ],
    manifest: `${FAVICON}/site.webmanifest`
};

const FOOTER_LINKS = [
    { label: 'Developer portal', href: 'https://developer.privasys.org', external: true },
    { label: 'Docs', href: 'https://docs.privasys.org', external: true },
    { label: 'Website', href: 'https://privasys.org', external: true },
    { label: 'Legal', href: 'https://privasys.org/legal/', external: true },
    { label: 'Privacy', href: 'https://privasys.org/legal/privacy/', external: true },
    { label: 'Terms', href: 'https://privasys.org/legal/terms/', external: true }
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang='en'>
            <body className='min-h-screen flex flex-col bg-white text-[#1d1d1f] dark:bg-[#0a0a0a] dark:text-[#f5f5f7]'>
                <header className='sticky top-0 z-10 border-b border-black/5 dark:border-white/10 bg-white/80 dark:bg-[#0a0a0a]/80 backdrop-blur'>
                    <div className='mx-auto max-w-6xl w-full px-6 h-14 flex items-center justify-between'>
                        <Link href='/' className='font-semibold tracking-tight'>
                            Privasys <span className='text-black/40 dark:text-white/40'>App Store</span>
                        </Link>
                        <nav className='flex items-center gap-5 text-sm'>
                            <a href='https://developer.privasys.org' className='hover:underline'>Developers</a>
                            <a href='https://docs.privasys.org' className='hover:underline'>Docs</a>
                        </nav>
                    </div>
                </header>
                <main className='mx-auto max-w-6xl w-full px-6 py-10 flex-1'>{children}</main>
                <Footer companyLine="Every app runs inside a hardware-protected enclave. Verify its attestation yourself; you don't have to trust us." links={FOOTER_LINKS} />
                <script defer src='/stats/count.js' />
            </body>
        </html>
    );
}
