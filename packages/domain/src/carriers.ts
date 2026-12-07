/** Carriers people pick from when shipping; any other name can be typed too. */
export const CARRIERS = [
  'Correos',
  'Correos Express',
  'SEUR',
  'MRW',
  'GLS',
  'DHL',
  'UPS',
  'FedEx',
  'InPost',
  'CTT',
  'USPS',
];

const PAGES: Record<string, (n: string) => string> = {
  correos: (n) => `https://www.correos.es/es/es/herramientas/localizador/envios/detalle?tracking-number=${n}`,
  dhl: (n) => `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}`,
  ups: (n) => `https://www.ups.com/track?tracknum=${n}`,
  fedex: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}`,
  usps: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`,
};

/**
 * Where to follow a shipment: the carrier's own page when we know it,
 * otherwise 17TRACK, which finds most carriers by the number alone.
 */
export function trackingUrl(
  carrier: string | null | undefined,
  tracking: string | null | undefined,
): string | null {
  const number = tracking?.trim();
  if (!number) return null;
  const code = encodeURIComponent(number);
  const page = PAGES[(carrier ?? '').trim().toLowerCase()];
  return page ? page(code) : `https://t.17track.net/en#nums=${code}`;
}
