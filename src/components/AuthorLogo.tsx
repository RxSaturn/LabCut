import React from 'react';
import authorLogoLight from '../assets/author-logo-light.png';
import authorLogoDark from '../assets/author-logo-dark.png';

interface AuthorLogoProps {
  lightSrc?: string;
  darkSrc?: string;
  className?: string;
  alt?: string;
}

/**
 * Theme-aware author mark (Henrique Augusto / RxSaturn).
 * Switches automatically between light and dark monochrome variants via Tailwind `.dark`.
 */
export function AuthorLogo({
  lightSrc = authorLogoLight,
  darkSrc = authorLogoDark,
  className = 'h-4 w-auto',
  alt = 'Henrique Augusto',
}: AuthorLogoProps) {
  return (
    <span className="inline-flex items-center shrink-0 align-middle">
      <img
        src={lightSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        draggable={false}
        className={`${className} object-contain block dark:hidden select-none`}
      />
      <img
        src={darkSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        draggable={false}
        className={`${className} object-contain hidden dark:block select-none`}
      />
    </span>
  );
}
