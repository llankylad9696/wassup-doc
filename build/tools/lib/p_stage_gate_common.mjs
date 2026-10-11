import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./schema_check.mjs";

export const schema = name => JSON.parse(fs.readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), "utf8"));
export const digest = file => `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
export const digestRaw = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export const contained = (root, rel) => {
  if (typeof rel !== "string" || path.isAbsolute(rel) || path.win32.isAbsolute(rel) || rel.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new Error("unsafe retained path");
  const file = path.resolve(root, rel);
  if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("retained path escapes project root");
  return file;
};
export const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
export const byRole = (outputs, role) => outputs.find(row => row.role === role)?.payload;
export const result = errors => ({ok: errors.length === 0, errors});
export const setPayload = byRole;
export const itemErrors = (value, schemaName) => !value ? [`missing ${schemaName}`] : validateSchema(value, schema(schemaName));
export function byReceiptPath(context, stageId, role) {
  const file = path.join(context.paths.receipts, `${stageId}.json`), receipt = readJson(file), row = receipt.outputs.find(item => item.role === role);
  if (!row) throw new Error(`${stageId} lacks output ${role}`);
  return row.path;
}
