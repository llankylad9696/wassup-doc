// The query character cap bounds the user's search terms. Providers whose query parameter also carries
// engine-added structural clauses (Internet Archive Lucene: "(terms) AND mediatype:... AND licenseurl:...")
// declare contract.query.userTermsPattern; its first capture group is the part the cap applies to.
export function queryTermsForLimit(contract, value) {
  const pattern = contract?.query?.userTermsPattern;
  if (typeof pattern !== "string" || !pattern) return String(value);
  const match = new RegExp(pattern).exec(String(value));
  return match && typeof match[1] === "string" ? match[1] : String(value);
}
