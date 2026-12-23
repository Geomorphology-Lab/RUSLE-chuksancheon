/** WGS 84 / UTM zone 52N (EPSG:32652), Krüger series to n^3 (sub-millimetre inside the zone). */
const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996, E0 = 500000, LON0 = (129 * Math.PI) / 180;
const n = F / (2 - F), n2 = n * n, n3 = n2 * n;
const R = (A / (1 + n)) * (1 + n2 / 4 + (n2 * n2) / 64);
const alpha = [n / 2 - (2 * n2) / 3 + (5 * n3) / 16, (13 * n2) / 48 - (3 * n3) / 5, (61 * n3) / 240];
const beta = [n / 2 - (2 * n2) / 3 + (37 * n3) / 96, n2 / 48 + n3 / 15, (17 * n3) / 480];
const delta = [2 * n - (2 * n2) / 3 - 2 * n3, (7 * n2) / 3 - (8 * n3) / 5, (56 * n3) / 15];
const e = Math.sqrt(F * (2 - F));

export function lonLatToUtm(lon: number, lat: number): [number, number] {
  const phi = (lat * Math.PI) / 180, lam = (lon * Math.PI) / 180 - LON0;
  const s = Math.sin(phi);
  const t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s));
  const xi = Math.atan2(t, Math.cos(lam)), eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let E = eta, N = xi;
  alpha.forEach((a, i) => {
    const j = 2 * (i + 1);
    E += a * Math.cos(j * xi) * Math.sinh(j * eta);
    N += a * Math.sin(j * xi) * Math.cosh(j * eta);
  });
  return [E0 + K0 * R * E, K0 * R * N];
}

export function utmToLonLat(easting: number, northing: number): [number, number] {
  const xi = northing / (K0 * R), eta = (easting - E0) / (K0 * R);
  let x = xi, y = eta;
  beta.forEach((b, i) => {
    const j = 2 * (i + 1);
    x -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    y -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(x) / Math.cosh(y));
  let phi = chi;
  delta.forEach((d, i) => { phi += d * Math.sin(2 * (i + 1) * chi); });
  const lam = Math.atan2(Math.sinh(y), Math.cos(x));
  return [((LON0 + lam) * 180) / Math.PI, (phi * 180) / Math.PI];
}
