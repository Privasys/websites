'use client';

import { useEffect } from 'react';

/**
 * Adds previous and next buttons to the image carousels emitted by the
 * markdown pipeline (lib/blog.ts). The carousel already works without this
 * component: the track scrolls horizontally and snaps to one image at a
 * time, so swiping, trackpads and the keyboard need no script. The buttons
 * help with a mouse, where horizontal scrolling is awkward.
 */
export function ImageCarousels() {
    useEffect(() => {
        const cleanups: Array<() => void> = [];
        document.querySelectorAll<HTMLElement>('.carousel').forEach((carousel) => {
            const track = carousel.querySelector<HTMLElement>('.carousel-track');
            if (!track || carousel.querySelector('.carousel-button')) return;

            const make = (label: string, text: string, direction: number) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = `carousel-button carousel-${direction < 0 ? 'prev' : 'next'}`;
                button.setAttribute('aria-label', label);
                button.textContent = text;
                button.addEventListener('click', () => {
                    track.scrollBy({ left: direction * track.clientWidth, behavior: 'smooth' });
                });
                carousel.appendChild(button);
                return button;
            };
            const prev = make('Previous image', '‹', -1);
            const next = make('Next image', '›', 1);

            const update = () => {
                const max = track.scrollWidth - track.clientWidth - 2;
                prev.disabled = track.scrollLeft <= 2;
                next.disabled = track.scrollLeft >= max;
            };
            update();
            track.addEventListener('scroll', update, { passive: true });
            window.addEventListener('resize', update);
            cleanups.push(() => {
                track.removeEventListener('scroll', update);
                window.removeEventListener('resize', update);
                prev.remove();
                next.remove();
            });
        });
        return () => cleanups.forEach((cleanup) => cleanup());
    }, []);

    return null;
}
