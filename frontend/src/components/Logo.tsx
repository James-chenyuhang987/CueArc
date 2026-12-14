export function Logo({ size = 28 }: { size?: number }) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}icon.svg`}
      alt=""
      width={size}
      height={size}
      style={{ borderRadius: "23%" }}
    />
  );
}
