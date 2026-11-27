export function Logo({ withWordmark = true }: { withWordmark?: boolean }) {
  return (
    <span className="brand">
      <svg viewBox="0 0 32 32" fill="none" stroke="var(--ice)" strokeWidth="1.5" strokeLinecap="round">
        <path d="M16 3.5v25M5.8 9.8l20.4 12.4M26.2 9.8L5.8 22.2" />
        <path d="M16 8l3.4-3.4M16 8l-3.4-3.4M16 24l3.4 3.4M16 24l-3.4 3.4" />
        <path d="M8.8 12.4l-4.3.6M8.8 12.4l-1.5-4.1M23.2 19.6l4.3-.6M23.2 19.6l1.5 4.1" />
        <path d="M23.2 12.4l4.3.6M23.2 12.4l1.5-4.1M8.8 19.6l-4.3-.6M8.8 19.6l-1.5 4.1" />
      </svg>
      {withWordmark && (
        <>
          freezer
          <small>fantasy hoops</small>
        </>
      )}
    </span>
  );
}
