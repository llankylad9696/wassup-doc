// W533 independent release train failure fixture group.
process.env.W533_UNIT_GROUP="failure_pre";
await import("./fixtures/engine_release_train_units_fixture.mjs");
