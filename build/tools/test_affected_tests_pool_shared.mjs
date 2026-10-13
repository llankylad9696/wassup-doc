// W533 independent affected pool fixture group.
process.env.W533_POOL_GROUP="shared";
await import("./fixtures/affected_tests_pool_fixture.mjs");
