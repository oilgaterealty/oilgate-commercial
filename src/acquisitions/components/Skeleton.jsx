// Shared loading skeleton used across the entire app (one consistent loading pattern).
export default function Skeleton({
  variant = 'lines',
  lines = 3,
  label = 'Loading',
  className = '',
}) {
  if (variant === 'media') {
    return (
      <div
        role="status"
        aria-label={label}
        data-skeleton="media"
        className={`animate-pulse rounded-xl bg-line/70 ${className}`}
      >
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  if (variant === 'bar') {
    return (
      <div
        role="status"
        aria-label={label}
        data-skeleton="bar"
        className={`h-9 w-full animate-pulse rounded-lg bg-line/70 ${className}`}
      >
        <span className="sr-only">{label}</span>
      </div>
    );
  }

  const count = Math.max(1, Number(lines) || 1);
  return (
    <div
      role="status"
      aria-label={label}
      data-skeleton="lines"
      className={`space-y-2.5 py-1 ${className}`}
    >
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className={`h-3.5 animate-pulse rounded-full bg-line/70 ${
            i === 0 ? 'w-2/3' : i === count - 1 && count > 1 ? 'w-1/2' : 'w-full'
          }`}
        />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}
