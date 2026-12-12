// The RAY logo, as sent by Ray Colors. ray-logo-white.png is all white, for the coloured background of the sign-in page.
/* eslint-disable @next/next/no-img-element */
export function Mark({ className }: { className?: string }) {
  return <img src="/ray-mark.png" alt="" width={218} height={90} className={`w-auto ${className ?? ""}`} />;
}

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return <img src={light ? "/ray-logo-white.png" : "/ray-logo.png"} alt="Ray Masterbatches & Compounds" width={218} height={141} className={`w-auto ${className ?? ""}`} />;
}
