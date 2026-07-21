import {execFileSync} from "node:child_process";

// Reuses the suite's existing SSO-authenticated "lambda" profile / bucket (see AWS_GUIDE.md)
// as short-lived scratch storage so large local videos can reach TwelveLabs via a presigned
// video_url instead of a multipart upload through this session's VPN-gated connection. Nothing
// is left behind: callers must s3Delete() the object once the downstream fetch has consumed it.
const BUCKET = "hyperframes-suite-renderbucket-aam5e8cjhrik";
const PREFIX = "tl-staging";

export function s3Upload(localPath, key, {profile = "lambda"} = {}) {
  const dest = `s3://${BUCKET}/${PREFIX}/${key}`;
  execFileSync("aws", ["s3", "cp", localPath, dest, "--profile", profile], {stdio: ["ignore", "pipe", "pipe"]});
  return dest;
}

export function s3Presign(s3Uri, {profile = "lambda", expiresIn = 21600} = {}) {
  return execFileSync("aws", ["s3", "presign", s3Uri, "--profile", profile, "--expires-in", String(expiresIn)], {encoding: "utf8"}).trim();
}

export function s3Delete(s3Uri, {profile = "lambda"} = {}) {
  execFileSync("aws", ["s3", "rm", s3Uri, "--profile", profile], {stdio: ["ignore", "pipe", "pipe"]});
}
