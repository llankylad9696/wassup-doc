import assert from "node:assert/strict";
import {parseYoutubeDetailOutput} from "./lib/provider_clients.mjs";
import {searchInternetArchive} from "./lib/providers/archival_sources.mjs";

const good = id => ({id, title:`Good ${id}`, duration:60, width:1920, height:1080});
const details = parseYoutubeDetailOutput({
  status:1,
  stdout:`${JSON.stringify(good("good-one"))}\n${JSON.stringify(good("good-two"))}\n`,
  stderr:"ERROR: [youtube] bad-one: This video is not available\n",
});
assert.deepEqual(details.map(row => row.id), ["good-one", "good-two"]);
assert.deepEqual(details.skippedItems, [{providerId:"bad-one",reason:"video-unavailable"}]);
for (const message of ["Private video", "Sign in to confirm your age", "This video is not available in your country", "This video has been removed by the uploader"]) {
  const result = parseYoutubeDetailOutput({status:1,stdout:JSON.stringify(good("good-one")),stderr:`ERROR: [youtube] bad-one: ${message}`});
  assert.equal(result.length, 1);
  assert.equal(result.skippedItems[0].providerId, "bad-one");
}
assert.equal(parseYoutubeDetailOutput({status:1,stdout:JSON.stringify(good("good-one")),stderr:"ERROR: [youtube] bad-one: HTTP Error 503\n"}), null);
assert.equal(parseYoutubeDetailOutput({status:1,stdout:"",stderr:"python: No module named yt_dlp\n"}), null);
assert.equal(parseYoutubeDetailOutput({status:null,stdout:JSON.stringify(good("good-one")),stderr:"ERROR: [youtube] bad-one: This video is not available"}), null);

const requested = [];
const archive = await searchInternetArchive("ship radio", {
  mediaType:"audio", limit:2,
  requestJson:async url => {
    requested.push(String(url));
    if (String(url).includes("advancedsearch.php")) return {response:{numFound:1,docs:[{identifier:"radio-one",title:"Ship radio",mediatype:"audio",licenseurl:"https://creativecommons.org/publicdomain/mark/1.0/"}]}};
    return {metadata:{title:"Ship radio",licenseurl:"https://creativecommons.org/publicdomain/mark/1.0/"},files:[{name:"recording.mp3",format:"VBR MP3",size:"12345",duration:"60"}]};
  },
});
assert.equal(requested.length, 2);
assert.equal(archive.candidates.length, 1);
assert.equal(archive.candidates[0].mediaType, "audio");
assert.match(archive.candidates[0].downloadUrl, /recording\.mp3$/);
console.log("W534 provider yield fixtures PASS");
