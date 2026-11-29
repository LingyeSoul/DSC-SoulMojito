import type { ReactNode } from 'react'

type IconProps = {
  readonly size: number
  readonly children: ReactNode
}

/** Shared frame: every icon is drawn on a square grid with a 1.5 round-capped stroke. */
const Icon = ({ size, children }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox={`0 0 ${size} ${size}`}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
)

const STAR =
  'M8 1.9l1.85 3.9 4.25.55-3.15 2.95.8 4.2L8 11.4l-3.75 2.1.8-4.2L1.9 6.35l4.25-.55L8 1.9z'
const HEART =
  'M8 13.3S2.2 9.8 2.2 5.9A2.9 2.9 0 018 4.3a2.9 2.9 0 015.8 1.6c0 3.9-5.8 7.4-5.8 7.4z'
const BUBBLE =
  'M4 2.75h8A1.25 1.25 0 0113.25 4v5A1.25 1.25 0 0112 10.25H8.3L5 12.75v-2.5H4A1.25 1.25 0 012.75 9V4A1.25 1.25 0 014 2.75z'

export const IconPlus16 = () => (
  <Icon size={16}>
    <path d="M8 3.25v9.5M3.25 8h9.5" />
  </Icon>
)

export const IconMinus16 = () => (
  <Icon size={16}>
    <path d="M3.25 8h9.5" />
  </Icon>
)

export const IconChevronLeft16 = () => (
  <Icon size={16}>
    <path d="M9.75 3.75 5.5 8l4.25 4.25" />
  </Icon>
)

export const IconChevronRight16 = () => (
  <Icon size={16}>
    <path d="M6.25 3.75 10.5 8l-4.25 4.25" />
  </Icon>
)

export const IconChevronUp16 = () => (
  <Icon size={16}>
    <path d="M3.75 9.75 8 5.5l4.25 4.25" />
  </Icon>
)

export const IconChevronDown16 = () => (
  <Icon size={16}>
    <path d="M3.75 6.25 8 10.5l4.25-4.25" />
  </Icon>
)

export const IconArrowLeft16 = () => (
  <Icon size={16}>
    <path d="M13.25 8h-10.5M7 3.75 2.75 8 7 12.25" />
  </Icon>
)

export const IconArrowRight16 = () => (
  <Icon size={16}>
    <path d="M2.75 8h10.5M9 3.75 13.25 8 9 12.25" />
  </Icon>
)

export const IconPencil16 = () => (
  <Icon size={16}>
    <path d="M2.75 13.25l.55-3.05L10.6 2.9a1.06 1.06 0 011.5 0l1 1a1.06 1.06 0 010 1.5l-7.3 7.3-3.05.55z" />
  </Icon>
)

export const IconTrash16 = () => (
  <Icon size={16}>
    <path d="M2.75 4.25h10.5M6.25 4.25V3a.75.75 0 01.75-.75h2a.75.75 0 01.75.75v1.25M3.9 4.25l.55 8.2a1.2 1.2 0 001.2 1.1h4.7a1.2 1.2 0 001.2-1.1l.55-8.2M6.6 7v4M9.4 7v4" />
  </Icon>
)

export const IconEye16 = () => (
  <Icon size={16}>
    <path d="M1.75 8S3.95 3.75 8 3.75 14.25 8 14.25 8 12.05 12.25 8 12.25 1.75 8 1.75 8z" />
    <circle cx="8" cy="8" r="2" />
  </Icon>
)

export const IconEyeOff16 = () => (
  <Icon size={16}>
    <path d="M6.2 4.05a6.7 6.7 0 011.8-.25c4.05 0 6.25 4.2 6.25 4.2a11.7 11.7 0 01-2.1 2.65M9.5 9.4a2 2 0 01-2.9-2.9M4.2 5.5A11.9 11.9 0 001.75 8S3.95 12.25 8 12.25a6.6 6.6 0 002.6-.52M2.75 2.75l10.5 10.5" />
  </Icon>
)

export const IconBook16 = () => (
  <Icon size={16}>
    <path d="M8 4.2C7 3.32 5.4 3 3.25 3v9.6c2.15 0 3.75.32 4.75 1.2 1-.88 2.6-1.2 4.75-1.2V3C10.6 3 9 3.32 8 4.2zM8 4.2v9.6" />
  </Icon>
)

export const IconSliders16 = () => (
  <Icon size={16}>
    <path d="M2.5 4.5h6.25M12.75 4.5h.75M2.5 8h1.25M7.75 8h5.75M2.5 11.5h4.25M10.75 11.5h2.75" />
    <circle cx="10.75" cy="4.5" r="1.75" />
    <circle cx="5.75" cy="8" r="1.75" />
    <circle cx="8.75" cy="11.5" r="1.75" />
  </Icon>
)

export const IconUser16 = () => (
  <Icon size={16}>
    <circle cx="8" cy="5.25" r="2.75" />
    <path d="M2.75 13.5c.5-2.6 2.6-4 5.25-4s4.75 1.4 5.25 4" />
  </Icon>
)

export const IconUsers16 = () => (
  <Icon size={16}>
    <circle cx="6.25" cy="5.25" r="2.5" />
    <path d="M1.75 13.25c.4-2.4 2.3-3.6 4.5-3.6s4.1 1.2 4.5 3.6M10.1 2.9a2.4 2.4 0 010 4.6M12.1 9.9c1.2.5 1.9 1.5 2.15 3.1" />
  </Icon>
)

export const IconDownload16 = () => (
  <Icon size={16}>
    <path d="M8 2.5v7.5M4.75 6.75 8 10l3.25-3.25M2.75 11.25v1.5a1 1 0 001 1h8.5a1 1 0 001-1v-1.5" />
  </Icon>
)

export const IconUpload16 = () => (
  <Icon size={16}>
    <path d="M8 10V2.5M4.75 5.75 8 2.5l3.25 3.25M2.75 11.25v1.5a1 1 0 001 1h8.5a1 1 0 001-1v-1.5" />
  </Icon>
)

export const IconCopy16 = () => (
  <Icon size={16}>
    <path d="M10.5 5.5v-2a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h2M5.5 10.5v2a1 1 0 001 1h6a1 1 0 001-1v-6a1 1 0 00-1-1h-2" />
  </Icon>
)

export const IconScissors16 = () => (
  <Icon size={16}>
    <circle cx="3.75" cy="4" r="1.75" />
    <circle cx="3.75" cy="12" r="1.75" />
    <path d="M5.2 5.1l8.05 6.9M5.2 10.9l8.05-6.9" />
  </Icon>
)

export const IconSplit16 = () => (
  <Icon size={16}>
    <path d="M8 13.5V8.5M8 8.5 4.6 4.4M8 8.5l3.4-4.1" />
    <circle cx="4" cy="3.5" r="1" />
    <circle cx="12" cy="3.5" r="1" />
  </Icon>
)

export const IconCheck16 = () => (
  <Icon size={16}>
    <path d="M3 8.5l3.2 3.2L13 4.8" />
  </Icon>
)

export const IconX16 = () => (
  <Icon size={16}>
    <path d="M3.75 3.75l8.5 8.5M12.25 3.75l-8.5 8.5" />
  </Icon>
)

export const IconSearch16 = () => (
  <Icon size={16}>
    <circle cx="7.25" cy="7.25" r="4.5" />
    <path d="M10.6 10.6 13.5 13.5" />
  </Icon>
)

export const IconFilter16 = () => (
  <Icon size={16}>
    <path d="M2.5 3h11L9.2 8.1v4.2L6.8 14V8.1L2.5 3z" />
  </Icon>
)

export const IconStar16 = () => (
  <Icon size={16}>
    <path d={STAR} />
  </Icon>
)

export const IconStarFill16 = () => (
  <Icon size={16}>
    <path d={STAR} fill="currentColor" stroke="none" />
  </Icon>
)

export const IconHeart16 = () => (
  <Icon size={16}>
    <path d={HEART} />
  </Icon>
)

export const IconHeartFill16 = () => (
  <Icon size={16}>
    <path d={HEART} fill="currentColor" stroke="none" />
  </Icon>
)

export const IconGrid16 = () => (
  <Icon size={16}>
    <rect x="2.5" y="2.5" width="4.75" height="4.75" rx="1.25" />
    <rect x="8.75" y="2.5" width="4.75" height="4.75" rx="1.25" />
    <rect x="2.5" y="8.75" width="4.75" height="4.75" rx="1.25" />
    <rect x="8.75" y="8.75" width="4.75" height="4.75" rx="1.25" />
  </Icon>
)

export const IconList16 = () => (
  <Icon size={16}>
    <path d="M5.75 4h7.75M5.75 8h7.75M5.75 12h7.75M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
  </Icon>
)

export const IconWand16 = () => (
  <Icon size={16}>
    <path d="M2.75 13.25 9.5 6.5M2.75 13.25l1.6-.4-1.2-1.2-.4 1.6zM11.5 2.25v2M10.5 3.25h2M13.5 7.25v1.6M12.7 8.05h1.6M8.5 1.75v1.5M7.75 2.5h1.5" />
  </Icon>
)

export const IconSparkles16 = () => (
  <Icon size={16}>
    <path d="M7 2.5l1.2 3.3L11.5 7l-3.3 1.2L7 11.5 5.8 8.2 2.5 7l3.3-1.2L7 2.5zM12.25 9.5l.6 1.65 1.65.6-1.65.6-.6 1.65-.6-1.65-1.65-.6 1.65-.6.6-1.65zM11.5 2.25v2M10.5 3.25h2" />
  </Icon>
)

export const IconMessage16 = () => (
  <Icon size={16}>
    <path d={BUBBLE} />
  </Icon>
)

export const IconMessagePlus16 = () => (
  <Icon size={16}>
    <path d={BUBBLE} />
    <path d="M8 4.75v3.5M6.25 6.5h3.5" />
  </Icon>
)

export const IconPanelRight16 = () => (
  <Icon size={16}>
    <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
    <path d="M10 3v10" />
  </Icon>
)

export const IconInfo16 = () => (
  <Icon size={16}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 7.5v3.5M8 5h.01" />
  </Icon>
)

export const IconAlert16 = () => (
  <Icon size={16}>
    <path d="M6.9 3.1a1.25 1.25 0 012.2 0l4.6 8.1a1.25 1.25 0 01-1.1 1.9H3.4a1.25 1.25 0 01-1.1-1.9l4.6-8.1zM8 6.5v3M8 11.6h.01" />
  </Icon>
)

export const IconBraces16 = () => (
  <Icon size={16}>
    <path d="M6 2.5c-1.5 0-2 .8-2 2v1.5c0 1-.6 1.6-1.5 2 .9.4 1.5 1 1.5 2v1.5c0 1.2.5 2 2 2M10 2.5c1.5 0 2 .8 2 2v1.5c0 1 .6 1.6 1.5 2-.9.4-1.5 1-1.5 2v1.5c0 1.2-.5 2-2 2" />
  </Icon>
)

export const IconClock16 = () => (
  <Icon size={16}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.5V8l2.4 1.6" />
  </Icon>
)

export const IconTerminal16 = () => (
  <Icon size={16}>
    <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
    <path d="M4.75 6l2.25 2-2.25 2M8.75 10.25h2.5" />
  </Icon>
)

export const IconArchive16 = () => (
  <Icon size={16}>
    <path d="M2.25 2.75h11.5v2.75H2.25zM3.25 5.5v6.75a1 1 0 001 1h7.5a1 1 0 001-1V5.5M6.25 8.25h3.5" />
  </Icon>
)

export const IconDatabase16 = () => (
  <Icon size={16}>
    <ellipse cx="8" cy="3.75" rx="5.25" ry="2" />
    <path d="M2.75 3.75v8.5c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2v-8.5M2.75 8c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2" />
  </Icon>
)

export const IconShuffle16 = () => (
  <Icon size={16}>
    <path d="M2 4.5h2.3c1.4 0 2.3.8 3.1 2l1.2 2c.8 1.2 1.7 2 3.1 2H13.5M2 11.5h2.3c.9 0 1.6-.3 2.2-.9M9.5 5.4c.6-.6 1.3-.9 2.2-.9H13.5M11.75 2.75 13.5 4.5l-1.75 1.75M11.75 9.75 13.5 11.5l-1.75 1.75" />
  </Icon>
)

export const IconKey16 = () => (
  <Icon size={16}>
    <circle cx="5.5" cy="10.5" r="3" />
    <path d="M7.6 8.4 13 3M10.5 5.5l1.75 1.75M8.75 7.25l1.5 1.5" />
  </Icon>
)

export const IconServer16 = () => (
  <Icon size={16}>
    <rect x="2.25" y="2.5" width="11.5" height="4.75" rx="1.25" />
    <rect x="2.25" y="8.75" width="11.5" height="4.75" rx="1.25" />
    <path d="M4.75 4.9h.01M4.75 11.1h.01" />
  </Icon>
)

export const IconImage16 = () => (
  <Icon size={16}>
    <rect x="2.25" y="3" width="11.5" height="10" rx="1.5" />
    <circle cx="5.75" cy="6" r="1.1" />
    <path d="M13.5 10.5l-3-3-5.25 5.5" />
  </Icon>
)

export const IconPlay16 = () => (
  <Icon size={16}>
    <path d="M5 3.2v9.6l7.5-4.8L5 3.2z" />
  </Icon>
)

export const IconPause16 = () => (
  <Icon size={16}>
    <path d="M5.25 3.25v9.5M10.75 3.25v9.5" />
  </Icon>
)

export const IconRefresh16 = () => (
  <Icon size={16}>
    <path d="M13.25 8A5.25 5.25 0 113.7 5.1M3.5 2v3.5H7" />
  </Icon>
)

export const IconMore16 = () => (
  <Icon size={16}>
    <path d="M3.25 8h.01M8 8h.01M12.75 8h.01" />
  </Icon>
)

export const IconSend16 = () => (
  <Icon size={16}>
    <path d="M2.25 2.5l11.5 5.5-11.5 5.5 2-5.5-2-5.5zM4.25 8h5" />
  </Icon>
)

export const IconStop16 = () => (
  <Icon size={16}>
    <rect x="4" y="4" width="8" height="8" rx="1.5" />
  </Icon>
)

export const IconMenu20 = () => (
  <Icon size={20}>
    <path d="M3 5.5h14M3 10h14M3 14.5h14" />
  </Icon>
)

export const IconClose20 = () => (
  <Icon size={20}>
    <path d="M4.5 4.5l11 11M15.5 4.5l-11 11" />
  </Icon>
)

export const IconChevronLeft20 = () => (
  <Icon size={20}>
    <path d="M12.5 4.5 7 10l5.5 5.5" />
  </Icon>
)

export const IconUser20 = () => (
  <Icon size={20}>
    <circle cx="10" cy="6.5" r="3.5" />
    <path d="M3.5 17c.6-3.3 3.2-5 6.5-5s5.9 1.7 6.5 5" />
  </Icon>
)
