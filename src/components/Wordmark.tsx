export function Wordmark({ className = '' }: { className?: string }) {
  return <span className={`beyuno-wordmark ${className}`.trim()} role="img" aria-label="Beyuno">
    beyuno<span className="beyuno-wordmark-dot" aria-hidden="true">.</span>
  </span>
}
