/** Attribution shown next to YouTube content (YouTube's API policies require it). */
export function YouTubeBadge({ href }: { href?: string }) {
  const inner = (
    <>
      <svg viewBox="0 0 20 14" width="14" height="10" aria-hidden="true">
        <rect width="20" height="14" rx="3.5" fill="#ff0033" />
        <path d="M8 4v6l5-3z" fill="#fff" />
      </svg>
      YouTube
    </>
  );
  return href ? (
    <a className="yt-badge" href={href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} title="Open on YouTube">
      {inner}
    </a>
  ) : (
    <span className="yt-badge" title="Streamed from YouTube">{inner}</span>
  );
}
