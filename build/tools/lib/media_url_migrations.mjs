// W725 (EP001 P05 2026-10-24): the National Archives closed public reads on its NARAprodstorage S3 bucket (AccessDenied 403) and
// serves the same files under catalog.archives.gov/medialz/. DPLA and older NARA records still carry the S3 URLs, so 174 archive
// pairs were retried 2,445 times as transport failures and never judged. Verified 2026-10-24: the path after /NARAprodstorage/lz/
// maps 1:1 (stillpix/255-grc/..., stillpix/030-n/..., stillpix/018-aa/... all 200 image/jpeg at medialz). One table, read at every
// fetch point (candidate creation, preview, transfer), so a moved archive is fixed once.
const MIGRATIONS = Object.freeze([
  {id: "nara-s3-to-medialz", hosts: ["s3.amazonaws.com", "s3.us-east-1.amazonaws.com"], pathPrefix: "/NARAprodstorage/lz/", target: "https://catalog.archives.gov/medialz/"},
]);

/** The URL a media file is served from today; unchanged when no migration applies or the value is not an http(s) URL. */
export function currentMediaUrl(value) {
  if (typeof value !== "string" || !value) return value;
  let url;
  try { url = new URL(value); } catch { return value; }
  if (!["http:", "https:"].includes(url.protocol)) return value;
  for (const row of MIGRATIONS) {
    if (!row.hosts.includes(url.hostname.toLowerCase()) || !url.pathname.startsWith(row.pathPrefix)) continue;
    return `${row.target}${url.pathname.slice(row.pathPrefix.length)}${url.search}`;
  }
  return value;
}
export const MEDIA_URL_MIGRATION_IDS = Object.freeze(MIGRATIONS.map(row => row.id));
