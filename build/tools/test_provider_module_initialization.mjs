import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";

for (const entry of [
  "provider_contracts",
  "provider_protected_context",
  "provider_clients",
  "candidate_normalizer",
  "query_builder",
  "query_builders/shared",
]) {
  test(`provider module initialization preserves contract identity when ${entry} loads first`, () => {
    const url = name => new URL(`./lib/${name}.mjs`, import.meta.url).href;
    const script = `
      import assert from "node:assert/strict";
      await import(${JSON.stringify(url(entry))});
      const contracts = await import(${JSON.stringify(url("provider_contracts"))});
      const candidates = await import(${JSON.stringify(url("candidate_normalizer"))});
      const primitives = await import(${JSON.stringify(url("provider_contract_primitives"))});
      const shared = await import(${JSON.stringify(url("query_builders/shared"))});
      assert.equal(shared.APPROVED_WIDENING_STEPS, contracts.QUERY_WIDENING_STEPS);
      assert.equal(Object.isFrozen(shared.APPROVED_WIDENING_STEPS), true);
      assert.deepEqual(shared.APPROVED_WIDENING_STEPS, ["add-approved-synonyms"]);
      assert.equal(contracts.ContractError, primitives.ContractError);
      assert.equal(contracts.FIELD_STATES, primitives.FIELD_STATES);
      assert.equal(candidates.FIELD_STATE_VALUES, contracts.FIELD_STATES);
      assert.equal(Object.isFrozen(contracts.FIELD_STATES), true);
      const error = new candidates.CandidateNormalizationError(
        "fixture-local", "synthetic shape failure", {fixture: true}
      );
      assert.equal(error instanceof contracts.ContractError, true);
      assert.equal(error instanceof Error, true);
      assert.equal(error.name, "CandidateNormalizationError");
      assert.equal(error.code, "PROVIDER_SHAPE_ERROR");
      assert.equal(error.providerId, "fixture-local");
      assert.deepEqual(error.details, {providerId: "fixture-local", fixture: true});
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", script], {
      encoding: "utf8",
      shell: false,
      windowsHide: true,
      env: process.env,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
  });
}
