import React from 'react';

interface KnotEmblemProps {
  size?: number;
}

/**
 * Tactile diagonal reef-knot vector emblem inspired by Knotty's macOS icon badge.
 */
export const KnotEmblem: React.FC<KnotEmblemProps> = ({ size = 22 }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="knotEmblemGrad" x1="4" y1="28" x2="28" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#353D52" />
          <stop offset="55%" stopColor="#566078" />
          <stop offset="100%" stopColor="#2B3245" />
        </linearGradient>
      </defs>
      {/* Diagonal rope tails */}
      <path
        d="M5.5 26.5L11.5 20.5M20.5 11.5L26.5 5.5"
        stroke="url(#knotEmblemGrad)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Interlocking diagonal knot loops */}
      <path
        d="M11 21C8.2 18.2 8.2 13.8 11 11C13.8 8.2 18.2 8.2 21 11"
        stroke="url(#knotEmblemGrad)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M21 11C23.8 13.8 23.8 18.2 21 21C18.2 23.8 13.8 23.8 11 21"
        stroke="url(#knotEmblemGrad)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Center braided weave */}
      <path
        d="M12.5 19.5L19.5 12.5"
        stroke="#FFFFFF"
        strokeOpacity="0.55"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M13 13C15.2 15.2 16.8 16.8 19 19"
        stroke="url(#knotEmblemGrad)"
        strokeWidth="3.1"
        strokeLinecap="round"
      />
    </svg>
  );
};
