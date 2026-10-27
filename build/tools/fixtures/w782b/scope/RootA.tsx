import type {OnlyAtCompileTime} from "type-only-package";
import {branchValue} from "./shared/branch";
import "@scope/unverified-lib/subpath";
import "plain-safe/subpath";
import path from "node:path";

export const rootA = `${branchValue}:${path.sep}` as string;
export type {OnlyAtCompileTime};
