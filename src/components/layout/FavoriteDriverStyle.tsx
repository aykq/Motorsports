const DRIVER_ID = /^[\w-]+$/;

export function FavoriteDriverStyle({ driverId }: { driverId: string | null }) {
  // The id lands inside a stylesheet, so anything but a plain identifier is refused.
  if (!driverId || !DRIVER_ID.test(driverId)) return null;
  return (
    <style>
      {`[data-driver="${driverId}"]{background-image:linear-gradient(90deg,color-mix(in oklch,#f5b210 22%,transparent),transparent 75%)}`}
    </style>
  );
}
