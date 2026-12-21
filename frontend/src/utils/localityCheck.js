/**
 * Zero-dependency regional locality check for user-entered landmarks vs selected map coordinates.
 * Helps catch mistakes such as typing "Meerut" while leaving the default Ghaziabad pin untouched.
 */

export const KNOWN_LOCALITIES = [
  { name: "Meerut", lat: 28.9845, lon: 77.7064, radiusKm: 18 },
  { name: "Ghaziabad", lat: 28.6692, lon: 77.4538, radiusKm: 18 },
  { name: "Indirapuram", lat: 28.6415, lon: 77.3714, radiusKm: 8 },
  { name: "Vaishali", lat: 28.6498, lon: 77.3398, radiusKm: 7 },
  { name: "Vasundhara", lat: 28.6612, lon: 77.3768, radiusKm: 7 },
  { name: "Raj Nagar", lat: 28.6746, lon: 77.4426, radiusKm: 8 },
  { name: "Kavinagar", lat: 28.6685, lon: 77.4605, radiusKm: 7 },
  { name: "Sahibabad", lat: 28.6667, lon: 77.3596, radiusKm: 8 },
  { name: "Noida", lat: 28.5355, lon: 77.391, radiusKm: 16 },
  { name: "Greater Noida", lat: 28.4744, lon: 77.504, radiusKm: 16 },
  { name: "New Delhi", lat: 28.6139, lon: 77.209, radiusKm: 22 },
  { name: "Delhi", lat: 28.6519, lon: 77.2315, radiusKm: 24 },
  { name: "Faridabad", lat: 28.4089, lon: 77.3178, radiusKm: 16 },
  { name: "Gurugram", lat: 28.4595, lon: 77.0266, radiusKm: 18 },
  { name: "Hapur", lat: 28.7306, lon: 77.7759, radiusKm: 14 },
  { name: "Modinagar", lat: 28.8315, lon: 77.5811, radiusKm: 12 },
];

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const r = 6371;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a =
    Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function detectLocalityMismatch(locationLabel, latitude, longitude) {
  if (!locationLabel || latitude == null || longitude == null) return null;
  const normalized = locationLabel.trim().toLowerCase();
  if (normalized.length < 3) return null;

  // Match longest place names first (e.g. "Greater Noida" before "Noida")
  const sorted = [...KNOWN_LOCALITIES].sort((a, b) => b.name.length - a.name.length);
  const matched = sorted.find((loc) => normalized.includes(loc.name.toLowerCase()));
  if (!matched) return null;

  const distKm = haversineDistanceKm(latitude, longitude, matched.lat, matched.lon);
  if (distKm <= Math.max(matched.radiusKm, 22)) {
    return null;
  }

  return {
    locality: matched,
    distanceKm: Math.round(distKm),
  };
}
