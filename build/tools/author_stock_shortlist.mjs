import fs from 'node:fs';
import { MAX_ASSET_REUSE, MIN_REUSE_GAP, SHORTLIST_MAX, SHORTLIST_MAX_LIKELY_MISS, reuseAllowed, spacingAllowed } from './lib/review.mjs';
// THIS IS THE EARLIEST STAGE THAT CAN EXCLUDE AN UNUSABLE CANDIDATE (2026-08-08). It decides the
// review budget, so anything it shortlists is what gets paid for. It had no eligibility filter at
// all -- its sibling author_media_shortlist.mjs has called disqualify() since the rule was extracted,
// and this tool, the one history:shortlist actually runs, was never updated. That is how an 867px
// candidate became the top shortlist entry for a beat with a 1200px floor, and then the only
// reviewed candidate that scored. Same single definition every downstream stage uses.
import { disqualify } from './lib/candidate_eligibility.mjs';
import { candidateRelevanceForRecord } from './lib/relevance_derivation.mjs';
import { rankNarrativeBrollCandidates } from './lib/media_role_policy.mjs';
import { sealMissShortlistContract } from './lib/miss_shortlist_contract.mjs';
const file='assets/history/_review/candidates.json';
const out='assets/history/_review/shortlist.json';
const gapsFile='assets/history/_review/shortlist_gaps.json';
const triageFile='assets/history/_review/llm_triage.json';
const mediaReviewPolicy=JSON.parse(fs.readFileSync('build/config/media_review_policy.json','utf8'));
const topicVideoTopN=Number(mediaReviewPolicy.initialReviewBudgetPerBeat);
if(!Number.isInteger(topicVideoTopN)||topicVideoTopN<1||topicVideoTopN>SHORTLIST_MAX)throw new Error('media_review_policy.json: initialReviewBudgetPerBeat must be an integer within the shortlist cap');
// D8 sourcing acceleration: when llm_triage_candidates.mjs has narrowed+visually-triaged this batch
// (same batchHash), prefer its recommendedOrder over raw fetch order -- it already rejected
// off-topic candidates by metadata AND by opening the real preview image, cheaper and earlier than
// this shortlist otherwise finding out at full review time. Triage only narrows; it never
// overrides relevanceWarning-based exclusion below, and a missing/stale triage file is not an
// error -- this stage works exactly as before without one.
let triageByName={};
if(fs.existsSync(triageFile)){
  try{
    const triage=JSON.parse(fs.readFileSync(triageFile,'utf8'));
    const data0=JSON.parse(fs.readFileSync(file,'utf8'));
    if(triage.batchHash===data0.batchHash)triageByName=triage.items||{};
  }catch{/* ignore unreadable/stale triage file, fall back to untriaged ordering */}
}
const data=JSON.parse(fs.readFileSync(file,'utf8')); const items={};
// FIX (2026-07-29, user-directed -- "fix the convergence... dynamically"): the prior version only
// deduped the PRIMARY pick across beats; comparison slots deliberately repeated the same top-ranked
// generic candidates (comment: "applying uniqueness to every comparison exhausted the pool and
// created empty shortlists"). That loophole is exactly why llm_review_media.mjs kept picking a
// COMPARISON candidate as the winner and colliding with another beat's already-claimed primary --
// deduping only the primary never stopped the SAME asset from being offered, and pickable, in many
// other beats' shortlists. The fix here is full cross-beat exclusion with an honest degrade path
// instead of a silent one: claim every id this beat's shortlist actually offers (not just its
// primary), across the whole batch, in beat order. When exclusion would leave a beat with fewer
// real candidates than review.mjs's floor needs, do NOT silently pad with already-claimed ids (that
// just re-creates today's bug) -- record the beat in shortlist_gaps.json instead, so
// fetch_history_media.mjs can automatically force a broadened re-search for exactly these beats on
// the next run, no manual diagnosis required.
// ASSET REUSE CAP (2026-07-31, user-directed): claimedIds was a Set, so a candidate could be
// shortlisted by exactly ONE beat before being excluded from every later beat's pool -- now a
// per-id use counter, allowing up to MAX_ASSET_REUSE (lib/review.mjs) beats to shortlist the same
// candidate. This mirrors the exact same cap llm_review_media.mjs and verify_media_review.mjs
// enforce downstream, so a beat that shortlists an under-the-cap candidate here won't have it
// rejected as a fresh collision later.
// REUSE SPACING (2026-07-31, user-directed): a candidate under the cap is now also required to be
// at least MIN_REUSE_GAP beats away (in authored order) from every other beat that already claimed
// it -- prevents the same asset landing in back-to-back or near-adjacent beats even though the
// episode-wide count is fine. claimedOwners tracks {name, position} per candidate id so both the
// count cap and the spacing check can be evaluated together.
const claimedOwners = new Map();
const gaps = [];
let position = -1;
for(const [name,record] of Object.entries(data.items)){
  position++;
  const offered=Array.isArray(record.candidates)?record.candidates:[];
  const refused=[];
  let candidates=offered.filter(candidate=>{
    const reason=disqualify(record,candidate);
    if(reason)refused.push(`${candidate.id} (${reason})`);
    return !reason;
  });
  if(refused.length)console.log(`  ${name}: ${refused.length} candidate(s) deterministically ineligible, excluded before review: ${refused.join('; ')}`);
  const triageOrder=triageByName[name]?.recommendedOrder;
  if(Array.isArray(triageOrder)&&triageOrder.length){
    const rank=new Map(triageOrder.map((id,i)=>[id,i]));
    candidates=[...candidates].sort((a,b)=>{
      const ra=rank.has(a.id)?rank.get(a.id):triageOrder.length;
      const rb=rank.has(b.id)?rank.get(b.id):triageOrder.length;
      return ra-rb;
    });
  }
  const clean=candidates.filter(candidate=>!candidate.relevanceWarning || (candidate.mediaType==='video'&&candidate.topicPoolMatch?.targetVisualRole==='narrative-broll'));
  const likelyMiss=clean.length===0;
  // ATTRITION BUFFER (2026-07-31): review.mjs's floor requires min(candidateCount-1,3) rejected[]
  // entries -- i.e. at least 4 of this beat's shortlisted candidates must actually get SCORED. A
  // shortlist of exactly 4 has zero margin: any one candidate lost to strip-materialization
  // attrition (youtube face-check rejection, oversized download, provider timeout) or cross-beat
  // collision drops the reviewed pool below 4 and fails verify_media_review.mjs, confirmed live
  // (85/159 reviewed items failing "record at least 3 comparative rejected candidates" in one run,
  // each shortlisted 4 but only 2-3 ever scored). Widen to 6 (7 for likely-miss items, which already
  // got +1) so a typical 1-2 casualty still leaves >=4 reviewable.
  // Widths live in lib/review.mjs (2026-08-06) so verify_media_review.mjs's cap and this
  // producer's width are literally the same number and cannot drift apart again.
  const limit=likelyMiss?Math.min(SHORTLIST_MAX_LIKELY_MISS,candidates.length):Math.min(SHORTLIST_MAX,candidates.length);
  const ordered=[
    ...clean,
    ...candidates.filter(candidate=>candidate.relevanceWarning),
  ];
  const uniqueOrdered = ordered.filter(candidate=>candidate.id);
  const seenThisItem = new Set();
  const deduped = uniqueOrdered.filter(candidate=>{
    if(seenThisItem.has(candidate.id))return false;
    seenThisItem.add(candidate.id);
    return true;
  });
  // Prefer candidates under the reuse cap. Only fall back to an at-cap id when this beat's own pool
  // has nothing else at all -- and when that happens, record it as a gap rather than pretending the
  // shortlist is healthy.
  const isTopTopicVideo = candidate => candidate.mediaType==='video'
    && candidate.topicPoolMatch?.targetVisualRole==='narrative-broll'
    && Number(candidate.topicPoolMatch.rank)<=topicVideoTopN;
  // Topic-pool clips are reviewed as exact candidate/allocation pairs. Do not spend the global
  // selection reuse budget while merely offering those pairs; S15's hash-bound verdicts and the
  // final assignment graph remain authoritative for the existing reuse cap and spacing rule.
  const unclaimed = deduped.filter(candidate=>{
    if(isTopTopicVideo(candidate))return true;
    const owners = claimedOwners.get(candidate.id) || [];
    return reuseAllowed(owners, name) && spacingAllowed(owners, name, position);
  });
  // TOP UP A SHORT LIST, DO NOT SHIP IT SHORT (2026-08-08). This was all-or-nothing: a beat with
  // ZERO unclaimed candidates fell back to its whole pool, but a beat with one or two got exactly
  // those and never saw its best candidates again. That inverts the intent -- the more starved beat
  // was treated more generously. Proven live: a tuna beat was left with three off-topic
  // drinks/water clips and starved at 43.5/100 while genuinely on-topic tuna footage sat in its own
  // pool, claimed only by earlier beats' OFFERS. Claiming counts offers, not picks, so an id at the
  // offer cap frequently still has real headroom under the pick cap.
  //
  // Topping up is safe because the cap is enforced where it actually matters: llm_review_media.mjs
  // treats an over-cap candidate as preclaimed and cannot pick it, and the global selector enforces
  // MAX_ASSET_REUSE/MIN_REUSE_GAP on final assignment. Unclaimed candidates keep strict priority, and
  // the gap is still recorded below -- this makes the degrade honest, it does not hide it.
  // Re-rank library rows against this beat's authored intent.  Historical library candidates may
  // still carry the old synthetic `library-reuse` query; never let that synthetic match outrank a
  // real current subject match.
  const relevanceRanked = [...deduped].sort((a,b) => candidateRelevanceForRecord(record,b) - candidateRelevanceForRecord(record,a) || String(a.id).localeCompare(String(b.id)));
  const rankedDeduped = record.visualRole==='narrative-broll'
    ? rankNarrativeBrollCandidates(relevanceRanked,{topVideoCount:topicVideoTopN})
    : relevanceRanked;
  const rankedUnclaimed = rankedDeduped.filter(candidate => unclaimed.includes(candidate));
  const pool = rankedUnclaimed.length >= limit
    ? rankedUnclaimed
    : [...rankedUnclaimed, ...rankedDeduped.filter(candidate => !rankedUnclaimed.includes(candidate))];
  if(deduped.length && unclaimed.length < Math.min(limit, deduped.length)){
    gaps.push({name, distinctCandidates: deduped.length, unclaimedCandidates: unclaimed.length, needed: limit});
  }
  const picks = pool.slice(0, limit).map(candidate=>candidate.id);
  for(const id of picks) {
    const candidate=deduped.find(row=>row.id===id);
    if(candidate&&!isTopTopicVideo(candidate))claimedOwners.set(id, [...(claimedOwners.get(id)||[]), {name, position}]);
  }
  items[name]=picks;
  if(candidates.length&&items[name].length===0)throw new Error(`${name}: candidates exist but no stable candidate IDs can be shortlisted`);
}
const shortlistDoc=sealMissShortlistContract({batchHash:data.batchHash,items},data);
fs.writeFileSync(out,JSON.stringify(shortlistDoc,null,2)+'\n');
fs.writeFileSync(gapsFile,JSON.stringify({batchHash:data.batchHash,generatedAt:new Date().toISOString(),gaps},null,2)+'\n');
const counts=Object.values(items).map(ids=>ids.length);
console.log(`SHORTLIST AUTHORED: ${Object.keys(items).length} items, ${counts.reduce((sum,n)=>sum+n,0)} comparisons, ${claimedOwners.size} unique claimed candidates (max ${MAX_ASSET_REUSE} uses each, >=${MIN_REUSE_GAP} beats apart), ${counts.filter(n=>n===0).length} true zero-result items, ${gaps.length} convergence gap(s) written to ${gapsFile}`);
