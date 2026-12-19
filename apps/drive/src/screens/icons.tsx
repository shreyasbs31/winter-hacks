import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { readonly size?: number };

function Icon({ size = 24, children, ...rest }: IconProps & { readonly children: ReactNode }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const CarIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 16.5v-3.2c0-.8.3-1.5.9-2l1.5-3.6A2.5 2.5 0 0 1 8.7 6h6.6a2.5 2.5 0 0 1 2.3 1.7l1.5 3.6c.6.5.9 1.2.9 2v3.2Z" />
    <path d="M6.5 16.5V19M17.5 16.5V19M5.6 11.3h12.8" />
    <circle cx="7.6" cy="13.9" r=".9" fill="currentColor" stroke="none" />
    <circle cx="16.4" cy="13.9" r=".9" fill="currentColor" stroke="none" />
  </Icon>
);

export const TruckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 6.5h11V16h-11z" />
    <path d="M13.5 9.5h4l3 3.4V16h-7" />
    <circle cx="6.5" cy="17.5" r="1.8" />
    <circle cx="17" cy="17.5" r="1.8" />
  </Icon>
);

export const FogIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 10h12M7 13.5h13M3.5 17h11M9 20.5h9" />
    <path d="M7.6 7a4.6 4.6 0 0 1 8.8 1" />
  </Icon>
);

export const MapIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 4.5 3.5 6.6v12.9L9 17.4l6 2.1 5.5-2.1V4.5L15 6.6Z" />
    <path d="M9 4.5v12.9M15 6.6v12.9" />
  </Icon>
);

export const RecenterIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5 19 20l-7-3.6L5 20Z" />
  </Icon>
);

export const EyeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="2.8" />
  </Icon>
);

export const GearIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h7M15 17h5" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="12" r="2" />
    <circle cx="13" cy="17" r="2" />
  </Icon>
);

export const PhoneIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7.2 3.8 9.5 8 7.8 9.7c1.3 2.7 3.8 5.2 6.5 6.5l1.7-1.7 4.2 2.3-.9 3.4c-.2.7-.8 1.1-1.5 1-7.5-1-14-7.5-15-15-.1-.7.3-1.3 1-1.5l3.4-.9Z" />
  </Icon>
);

export const MessageIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 5h14a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H9.5L4 21V7a2 2 0 0 1 1-2Z" />
    <path d="M8 10h8M8 13.5h5" />
  </Icon>
);

export const ShareIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5v11.5M7.5 8 12 3.5 16.5 8" />
    <path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </Icon>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m14.5 5.5-6.5 6.5 6.5 6.5" />
  </Icon>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
  </Icon>
);

export const PowerIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3v8" />
    <path d="M6.3 6.8a8 8 0 1 0 11.4 0" />
  </Icon>
);

export const ScreenIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
    <path d="M10.5 18.5h3" />
  </Icon>
);

export const ShieldIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 21s7.5-3.5 7.5-9.5V5.5L12 3 4.5 5.5v6c0 6 7.5 9.5 7.5 9.5Z" />
    <path d="m9 12 2.2 2.2L15.5 10" />
  </Icon>
);

export const MountIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="7" width="18" height="10" rx="2" />
    <path d="M18 9.5v5M1.5 10v4M22.5 10v4M12 17v3.5M9 20.5h6" />
  </Icon>
);

export const WarningIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10.3 3.9 2.4 17.6a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9.5v4.5" />
    <circle cx="12" cy="17.2" r=".7" fill="currentColor" />
  </Icon>
);

export const StopIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8.2 2.5h7.6l5.7 5.7v7.6l-5.7 5.7H8.2l-5.7-5.7V8.2l5.7-5.7Z" />
    <path d="M12 7.5v5.5" />
    <circle cx="12" cy="16.3" r=".7" fill="currentColor" />
  </Icon>
);

export const CrashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m12 2.5 2.3 5.3 5.6-1.8-2.6 5.2 4.2 3.9-5.7.8.2 5.8L12 18l-4 3.7.2-5.8-5.7-.8 4.2-3.9-2.6-5.2 5.6 1.8L12 2.5Z" />
  </Icon>
);

export const TeamIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 21s7.5-3.5 7.5-9.5V5.5L12 3 4.5 5.5v6c0 6 7.5 9.5 7.5 9.5Z" />
    <path d="M12 8.5v6.5M8.75 11.75h6.5" />
  </Icon>
);

export const HazardLightsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5 21.5 20h-19L12 3.5Z" />
    <path d="M12 10 15.7 16.5H8.3L12 10Z" />
  </Icon>
);

export const CheckCircleIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.3 2.8 2.8L16.2 9.5" />
  </Icon>
);

/** The KOHRA mark: a signal cutting through bands of fog toward a stopped vehicle. */
export function KohraMark({ size = 28 }: { readonly size?: number }) {
  return (
    <svg
      className="kohra-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="kohra-mark-fill" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#f4f1ff" />
          <stop offset="1" stopColor="#a9b8ff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="10" fill="url(#kohra-mark-fill)" />
      <path
        d="M7 21h10.5M7 16h13M7 11h7"
        stroke="#171c3d"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="23.5" cy="11" r="2.7" fill="#ff4d5e" />
    </svg>
  );
}

/**
 * Welcome illustration: a road vanishing into fog, the tail lights of a stopped vehicle far
 * ahead, and KOHRA's signal reaching past what the driver can see.
 */
export function FogScene() {
  return (
    <svg className="fog-scene" viewBox="0 0 360 200" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="fs-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a3470" />
          <stop offset=".6" stopColor="#161b40" />
          <stop offset="1" stopColor="#0c0f22" />
        </linearGradient>
        <linearGradient id="fs-road" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a548f" stopOpacity="0" />
          <stop offset="1" stopColor="#2d3466" />
        </linearGradient>
        <radialGradient id="fs-tail" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#ff7a7a" />
          <stop offset=".3" stopColor="#ff3b4a" stopOpacity=".6" />
          <stop offset="1" stopColor="#ff3b4a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fs-band" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#d4dcff" stopOpacity="0" />
          <stop offset=".5" stopColor="#d4dcff" stopOpacity=".5" />
          <stop offset="1" stopColor="#d4dcff" stopOpacity="0" />
        </linearGradient>
        <filter id="fs-blur" x="-20%" y="-200%" width="140%" height="500%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <clipPath id="fs-clip">
          <rect width="360" height="200" rx="28" />
        </clipPath>
      </defs>
      <g clipPath="url(#fs-clip)">
        <rect width="360" height="200" fill="url(#fs-sky)" />
        <path d="M170 78h20l122 122H48Z" fill="url(#fs-road)" />
        <path
          d="M180 86v8M180 108v14M180 140v20M180 178v22"
          stroke="#d4dcff"
          strokeOpacity=".45"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <g className="fog-scene-tail">
          <circle cx="173" cy="82" r="13" fill="url(#fs-tail)" />
          <circle cx="187" cy="82" r="13" fill="url(#fs-tail)" />
          <circle cx="173" cy="82" r="2" fill="#ffd6d6" />
          <circle cx="187" cy="82" r="2" fill="#ffd6d6" />
        </g>
        <g className="fog-scene-bands" filter="url(#fs-blur)">
          <rect x="-40" y="70" width="300" height="16" rx="8" fill="url(#fs-band)" />
          <rect x="120" y="98" width="320" height="18" rx="9" fill="url(#fs-band)" />
          <rect x="-60" y="128" width="340" height="20" rx="10" fill="url(#fs-band)" />
          <rect x="90" y="160" width="320" height="22" rx="11" fill="url(#fs-band)" />
        </g>
        <g
          className="fog-scene-signal"
          fill="none"
          stroke="#eef1ff"
          strokeLinecap="round"
          strokeWidth="2.4"
        >
          <path d="M152 190a40 40 0 0 1 56 0" strokeOpacity=".95" />
          <path d="M134 172a66 66 0 0 1 92 0" strokeOpacity=".6" />
          <path d="M116 154a92 92 0 0 1 128 0" strokeOpacity=".32" />
        </g>
      </g>
    </svg>
  );
}
