import type { LauncherId } from "../types";

interface LauncherIconProps {
  launcher: LauncherId;
  className?: string;
}

export function LauncherIcon({
  launcher,
  className = "h-4 w-4",
}: LauncherIconProps) {
  switch (launcher) {
    case "steam":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          className={className}
        >
          <path d="M12 2a10 10 0 0 0-9.8 8.05l5.33 2.2a2.85 2.85 0 0 1 1.62-.5c.14 0 .28.01.41.03l2.38-3.45v-.05a3.8 3.8 0 1 1 3.8 3.8h-.09l-3.4 2.43c.02.13.03.26.03.4a2.85 2.85 0 0 1-5.64.58L2.2 13.7A10 10 0 1 0 12 2Zm-3.68 14.3-1.22-.5a2.14 2.14 0 1 0 3.92-1.6l-1.24-.51a1.57 1.57 0 1 1-1.46 2.61Zm7.42-5.46a2.54 2.54 0 1 0 0-5.08 2.54 2.54 0 0 0 0 5.08Zm0-3.82a1.28 1.28 0 1 1 0 2.56 1.28 1.28 0 0 1 0-2.56Z" />
        </svg>
      );
    case "epic":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          className={className}
        >
          <path d="M5 3h14a1 1 0 0 1 1 1v11.8a2 2 0 0 1-.82 1.61l-6.6 4.79a1 1 0 0 1-1.16 0l-6.6-4.79A2 2 0 0 1 4 15.8V4a1 1 0 0 1 1-1Zm3.5 4v7.5h7v-2h-4.5v-1.2h3.8v-1.8h-3.8V8.8h4.3V7h-6.8Z" />
        </svg>
      );
    case "battle_net":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
          className={className}
        >
          <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(35 12 12)" />
          <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-35 12 12)" />
          <ellipse cx="12" cy="12" rx="4" ry="9" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
      );
    case "riot":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          className={className}
        >
          <path d="M12.7 3 3.5 8.1l2.1 7.6 2-.6-1.2-4.6 1-.5 1.4 4.8 2-.6-1.4-4.9 1.1-.6 1.5 5 2-.6-1.6-5.2 1.1-.6 1.7 5.4 2.1-.6L17 6.8 12.7 3ZM8 17.7l7.9-1.9.7 2.5-7.1 1.7L8 17.7Z" />
        </svg>
      );
    case "ubisoft":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          aria-hidden="true"
          className={className}
        >
          <path d="M12 3.5a8.5 8.5 0 1 0 8.2 10.7 6.5 6.5 0 1 1-7.4-7.7 4 4 0 1 0 3.7 4.7" />
        </svg>
      );
    case "ea":
      return (
        <svg
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
          className={className}
        >
          <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-4.7 13L9.8 9h4.6l-.8 1.7h-2.6l-.4 1h2.4l-.8 1.6H9.8l-.5 1h3.5L12 16H7.3v-1Zm7.9 1-.5-1.3h-2.1l-.9 1.3h-1.8l4.4-7h1.6l1.7 7h-2.4Zm-.9-3-.4-1.7-1.1 1.7h1.5Z" />
        </svg>
      );
  }
}
