export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <span
      className="brand-mark"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function Brand() {
  return (
    <span className="brand">
      <BrandMark />
      <span className="brand-word">Octuol</span>
    </span>
  );
}
