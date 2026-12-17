import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkRehype from 'remark-rehype';
import rehypeKatex from 'rehype-katex';
import rehypeStringify from 'rehype-stringify';

export interface BlogPost {
    slug: string;
    title: string;
    author: string;
    date: string;
    excerpt: string;
    content: string;
}

const BLOG_DIR = path.join(process.cwd(), 'content', 'blog');

function ensureBlogDir() {
    if (!fs.existsSync(BLOG_DIR)) {
        fs.mkdirSync(BLOG_DIR, { recursive: true });
    }
}

export function getAllPosts(): BlogPost[] {
    ensureBlogDir();

    const files = fs.readdirSync(BLOG_DIR).filter(f => f.endsWith('.md'));

    const posts = files.map((filename) => {
        // Filenames may be optionally prefixed with the publication date
        // (`YYYY-MM-DD-`) for chronological ordering on disk. The slug
        // (and therefore the public URL) strips that prefix so that
        // renaming a file with a date does not break inbound links.
        const slug = filename
            .replace(/\.md$/, '')
            .replace(/^\d{4}-\d{2}-\d{2}-/, '');
        const filePath = path.join(BLOG_DIR, filename);
        const fileContent = fs.readFileSync(filePath, 'utf-8');
        const { data, content } = matter(fileContent);

        // Strip markdown syntax for the plain-text excerpt
        const plainText = content
            .replace(/#{1,6}\s+/g, '')   // headings
            .replace(/[*_~`>]/g, '')     // emphasis, code, blockquotes
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // links
            .replace(/\n+/g, ' ')        // newlines
            .trim();

        const excerpt = plainText.length > 100
            ? plainText.slice(0, 100) + '…'
            : plainText;

        return {
            slug,
            title: data.title ?? slug,
            author: data.author ?? 'Privasys Team',
            date: data.date ?? '',
            excerpt,
            content
        };
    });

    // Sort newest first
    return posts.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function getPostBySlug(slug: string): BlogPost | undefined {
    return getAllPosts().find(p => p.slug === slug);
}

interface HastNode {
    type: string;
    tagName?: string;
    properties?: { className?: string[] };
    data?: { meta?: string };
    value?: string;
    children?: HastNode[];
}

/**
 * Rewrites the <pre><code class="language-mermaid"> blocks produced by fenced
 * ```mermaid code into <pre class="mermaid"> elements holding the raw diagram
 * source, which the client-side renderer picks up (see
 * app/components/mermaid-diagrams.tsx). Authors keep writing plain fences;
 * only the presentation changes. `not-prose` opts the block out of the
 * article's code-block styling so the rendered SVG sits on a clean canvas.
 */
function rehypeMermaidBlocks() {
    return (tree: HastNode) => {
        function walk(node: HastNode) {
            if (!node.children) return;
            node.children = node.children.map((child) => {
                const code = child.tagName === 'pre' ? child.children?.[0] : undefined;
                if (code?.tagName === 'code' && (code.properties?.className ?? []).includes('language-mermaid')) {
                    return {
                        type: 'element',
                        tagName: 'pre',
                        properties: { className: ['mermaid', 'not-prose'] },
                        children: code.children
                    };
                }
                walk(child);
                return child;
            });
        }
        walk(tree);
    };
}


/**
 * Turns a paragraph made only of images (two or more, one per line in the
 * markdown) into a carousel: a horizontally scrolling strip of figures that
 * snaps to one image at a time. Each image's title (the quoted text after
 * its URL) becomes its caption, and the alt text stays the description for
 * screen readers. The strip works with CSS alone (swipe, scroll, keyboard);
 * app/components/image-carousels.tsx adds previous and next buttons.
 */
function rehypeImageCarousels() {
    return (tree: HastNode) => {
        function walk(node: HastNode) {
            if (!node.children) return;
            node.children = node.children.map((child) => {
                if (child.tagName === 'p' && child.children) {
                    const elements = child.children.filter((c) => c.type === 'element');
                    const onlyImages = child.children.every((c) =>
                        c.tagName === 'img' || c.tagName === 'br' || (c.type === 'text' && !(c.value ?? '').trim()));
                    const images = elements.filter((c) => c.tagName === 'img');
                    if (onlyImages && images.length >= 2) {
                        const total = images.length;
                        return {
                            type: 'element',
                            tagName: 'div',
                            properties: { className: ['carousel', 'not-prose'] },
                            children: [{
                                type: 'element',
                                tagName: 'div',
                                properties: { className: ['carousel-track'], tabIndex: 0 } as HastNode['properties'],
                                children: images.map((img, i) => {
                                    const props = (img.properties ?? {}) as Record<string, unknown>;
                                    const title = typeof props.title === 'string' ? props.title : '';
                                    const { title: _omit, ...imgProps } = props;
                                    void _omit;
                                    return {
                                        type: 'element',
                                        tagName: 'figure',
                                        properties: { className: ['carousel-slide'] },
                                        children: [
                                            { type: 'element', tagName: 'img', properties: { ...imgProps, loading: 'lazy' } as HastNode['properties'], children: [] },
                                            {
                                                type: 'element',
                                                tagName: 'figcaption',
                                                properties: {},
                                                children: [{ type: 'text', value: `${i + 1} of ${total}${title ? ` · ${title}` : ''}` }]
                                            }
                                        ]
                                    };
                                })
                            }]
                        };
                    }
                }
                walk(child);
                return child;
            });
        }
        walk(tree);
    };
}


/**
 * Opt-in highlighted code block. A fence whose info string carries the word
 * `dark` (for example ```go dark) is rendered at build time by shiki with the
 * github-dark theme, which sets its own dark background inline. Every other
 * fence keeps the article's plain <pre> styling, and mermaid blocks were
 * already lifted out above. remark-rehype exposes the fence meta on the
 * <code> element's data.meta.
 */
function rehypeDarkCodeBlocks() {
    return async (tree: HastNode) => {
        const targets: Array<{ parent: HastNode; index: number; lang: string; source: string }> = [];
        function walk(node: HastNode) {
            if (!node.children) return;
            node.children.forEach((child, index) => {
                const code = child.tagName === 'pre' ? child.children?.[0] : undefined;
                const meta = (code?.data as { meta?: string } | undefined)?.meta ?? '';
                const classes = (code?.properties?.className ?? []) as string[];
                const langClass = classes.find((c) => c.startsWith('language-'));
                if (code?.tagName === 'code' && langClass && /\bdark\b/.test(meta)) {
                    const source = (code.children ?? []).map((c) => c.value ?? '').join('');
                    targets.push({ parent: node, index, lang: langClass.slice('language-'.length), source });
                    return;
                }
                walk(child);
            });
        }
        walk(tree);
        for (const t of targets) {
            const { codeToHast } = await import('shiki');
            const hast = (await codeToHast(t.source, { lang: t.lang, theme: 'github-dark' })) as HastNode;
            const pre = hast.children?.find((c) => c.tagName === 'pre');
            if (pre) t.parent.children![t.index] = pre;
        }
    };
}

export async function renderMarkdown(markdownContent: string): Promise<string> {
    const result = await unified()
        .use(remarkParse)
        .use(remarkGfm)
        .use(remarkMath)
        .use(remarkRehype)
        .use(rehypeMermaidBlocks)
        .use(rehypeImageCarousels)
        .use(rehypeDarkCodeBlocks)
        .use(rehypeKatex)
        .use(rehypeStringify)
        .process(markdownContent);
    return result.toString();
}
