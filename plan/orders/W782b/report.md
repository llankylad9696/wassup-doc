# W782b report — Remotion intake licence scope

## Work order and execution

- Work order: W782b; implementation order dispatched by the Opus director through plan/tools/lane.sh.
- User authority recorded by the order: “Do what needs to be done for remocn i approve.”
- Requested/returned model and effort: gpt-6-luna, xhigh, as specified by the order.
- Protocol: isolated Luna implementation lane; this report is plain Markdown.
- Request/response identifiers and exact token usage: unavailable in the execution record.
- Starting and ending HEAD: 6ea8edf3d2a00da3b855779e40539d8f65b7b020; no commit was made.
- Result: implementation and live intake completed. Focused tests passed. The affected suite exited one with two hundred forty-seven passes and six failures listed below.
- Next permitted action: return this report to the director. No release, commit, push, or publication was performed.

## Implementation

The Remotion Free License grant now contains exact npm package names, the LicenseRef-Remotion-Free-License identifier, and the order's exact declared-license-field pattern. A grant applies only to a listed package and matching field. Existing optional npmVersions and licenseTextSha256 constraints are enforced against the exact locked version and installed root LICENSE file. Registry metadata must also identify the exact requested package and version.

Every frozen lockfile install proceeds, including when a direct package remains unverified. Installed manifests are checked against the locked direct package versions; pinned licence text is hashed after install. Intake provenance keeps the declared field, verification result, reason, grant, registry metadata hash, and any installed licence-text hash for every direct dependency.

Each registered entry point is statically walked through relative imports. Bare package subpaths normalize to the package name; type-only imports and Node builtins are ignored. A known unverified dependency excludes only roots whose closure reaches it. A non-literal dynamic import uses the whole-source fallback. Bundle module lists are checked when exposed; otherwise the static closure is the safety assertion.

Unlicense was added to the direct npm and CDN package allow-lists. The existing CDN emission behavior was otherwise left intact.

## Live intake

The source was copied from the main checkout into this worktree and was not modified in the main checkout. Source repository: https://github.com/kapishdima/remocn, commit 7aebcbe6514ed9e54e3a4a6786f83f8425a4a9af.

- Lockfile: bun.lock; SHA-256 705de47d9f8f81fb3d61857fdfd0e2059f5c399556a41d28dd9340c59af2a7e6.
- Installer: Bun 1.4.3.
- Installed dependency tree: 1,950,017,296 bytes; reused install on the successful run.
- Direct dependencies: sixty-three; all sixty-three verified after install; zero unverified dependencies.
- Catalogue: one hundred thirty-five indexed compositions and two excluded compositions across thirteen registered entry points.
- Index SHA-256: 66afd04ab8763327c958ff9ed901cf1836e63947537156fc1a9f70927ed1c391.

| Entry point | Indexed compositions | Excluded compositions and reason |
|---|---:|---|
| src/remotion/Root.tsx | 1 | None |
| src/remotion/brand-guidelines-root.tsx | 0 | BrandGuidelines — composition-extraction-failed: default prop reducedMotion is absent from its schema |
| src/remotion/canvas-spike-root.tsx | 16 | None |
| src/remotion/demos-root.tsx | 68 | None |
| src/remotion/fomo-root.tsx | 1 | None |
| src/remotion/hero-bg-root.tsx | 1 | None |
| src/remotion/independent-templates-root.tsx | 3 | None |
| src/remotion/launch-anything-root.tsx | 1 | None |
| src/remotion/motion-pack-root.tsx | 38 | None |
| src/remotion/not-found-root.tsx | 1 | None |
| src/remotion/release-teaser-root.tsx | 0 | ReleaseTeaser — composition-extraction-failed: default prop lightIntensity is absent from its schema |
| src/remotion/shader-presets-root.tsx | 4 | None |
| src/remotion/workflow-console-root.tsx | 1 | None |

Both live exclusions were composition schema extraction errors. No entry point was excluded for an unverified licence.

## Direct dependency decisions and evidence

The table records every locked direct package, its declaration, the exact allow-list or grant path, the registry metadata hash, and installed licence-text hash where required.

| Package | Lock spec | Locked version | Declared licence field | Decision | Registry metadata SHA-256 | Installed licence SHA-256 |
|---|---|---|---|---|---|---|
| @base-ui/react | ^1.3.0 | 1.3.0 | MIT | npm allow-list; verified | 53a2a1cace866e703821bb8f71a454a197e63113bb2380c055f8cf4cb4b6db22 | — |
| @biomejs/biome | 2.2.0 | 2.2.0 | MIT OR Apache-2.0 | npm allow-list; verified | 351d73c212eac2d74d780a8135879a8f1cf024f7f393657a9fdc0203c3502c4b | — |
| @fontsource/inter | ^5.3.0 | 5.3.0 | OFL-1.1 | npm allow-list; verified | ab3078ad8ddfe669705794b58cdee3ffc541b92501a9fc56d56c27b634be9a45 | — |
| @fontsource/manrope | ^5.2.8 | 5.2.8 | OFL-1.1 | npm allow-list; verified | c1c38812d600522617a405173098e7fc6d8c73a2a8738eef67ccb86b8a5d24c7 | — |
| @fontsource/roboto-mono | ^5.3.0 | 5.3.0 | OFL-1.1 | npm allow-list; verified | 51e6db3e2000fe5511b25cd7f6076861fd4976f2daa479277839b3d68abfed96 | — |
| @hugeicons/core-free-icons | ^4.3.0 | 4.3.0 | MIT | npm allow-list; verified | ed3e44961e8b2afb7ad6620d282263e8817af6be65ab90d57a3041970b04377a | — |
| @hugeicons/react | ^1.1.10 | 1.1.10 | MIT | npm allow-list; verified | 95da9d94a5ac7291df4a7afbd42029ac7e17de1a6f476632b194c757e7834b8d | — |
| @modelcontextprotocol/server | ^2.3.1 | 2.3.1 | Apache-2.0 | npm allow-list; verified | 57474de8df5743f026db812eb238d37ce94309e593659577e416c1671eac7050 | — |
| @openpanel/nextjs | ^1.0.13 | 1.5.1 | MIT | npm allow-list; verified | 709ba70abdd3e7faa1ced9fddc31633dfe736d0a3f08a6fb415d7156b35f827f | — |
| @openpanel/sdk | ^1.3.1 | 1.3.1 | MIT | npm allow-list; verified | 352d7e3014e0ba249af68a060c1fd747a743757791174b1e486306a1425c8313 | — |
| @paper-design/shaders-react | 0.0.76 | 0.0.76 | SEE LICENSE IN https://github.com/paper-design/shaders/blob/main/LICENSE | grant paper-shaders-polyform-shield; verified | db4eb657b8e55159c1e2e975aefd73cfc2dbe28fed5514a5c4b638adbf9a21ca | fc408cbbf99a20fbc88c2296a04bac7dadbe7114f2456673de3e5b7986cfd19d |
| @remotion/bundler | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | a8e0445e014ed0d30f9b544630ec91cf8d7ae471bcc402af89560962a4729aeb | — |
| @remotion/captions | 4.0.530 | 4.0.530 | MIT | npm allow-list; verified | 51f59cb047b935e017800d9f6fd4a9abbcd53f8a567b37674de9af613a0755e0 | — |
| @remotion/cli | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | 1f3495b0e8fcc1508088e91166e83bd6a519ef6a25a7765ad1ae7d6685d29591 | — |
| @remotion/google-fonts | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | ff2efd9d717254cd230ece525ed2cb0941b95c9cf603b607a4fe8eed4bf8cd0e | — |
| @remotion/paths | 4.0.530 | 4.0.530 | MIT | npm allow-list; verified | 336b3461431c0a726eccee9b08ae94f4fcd204433abc4a60a8e74f8d15d6f9b5 | — |
| @remotion/player | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | dc7b38dfb5db4ce735161d24ded22f2b9ab704d805a07835890287146be8dfec | — |
| @remotion/renderer | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | 27ce3dd143ef7f51739c839ba32aaedbdf4c650d6b94981340a514ca17c1b7d8 | — |
| @remotion/studio-protocol | 4.0.530 | 4.0.530 | Remotion License | grant remotion-free-license; verified | 45b8b5ebd1efa9099c3ea9da9f8c64c639a20867dd812e17bb4e815ce6d4a6ed | — |
| @remotion/transitions | 4.0.530 | 4.0.530 | UNLICENSED | grant remotion-free-license; verified | 51bbadc9df322ddd2f07d032861743c1fd1dd9efd6af6f292c6fd3128f0c7451 | — |
| @remotion/zod-types | 4.0.530 | 4.0.530 | MIT | npm allow-list; verified | 181c37c1d0dfe23cd04b1e6ba34057532a5fb5921c941651fc338fc19d5c1f4f | — |
| @shadcn/react | ^0.1.0 | 0.1.0 | MIT | npm allow-list; verified | 80c4aa275f2f67aa61ca0ffe1712513bbd83d23ee4e7d3ccea179bf1eac3a895 | — |
| @tailwindcss/postcss | ^4 | 4.2.2 | MIT | npm allow-list; verified | 22d7caf17d605b039d77f33f59b01c28e06f1614a05a7407c964421eccf57b57 | — |
| @types/bun | latest | 1.3.14 | MIT | npm allow-list; verified | ff8dc023d8cd4b3fa7aa5027917e506e79fea524b89c39027a9cf1d36692a6b7 | — |
| @types/culori | ^4.0.0 | 4.0.1 | MIT | npm allow-list; verified | 08379e596164f6a307722d7ed3f179fb0dc43038f2099826e3b2c6ece83802c8 | — |
| @types/node | ^20 | 20.19.39 | MIT | npm allow-list; verified | 1474ea2136afc675229423b2b55ae970ff5fb1924dddf48e850183820345438f | — |
| @types/opentype.js | ^1.3.10 | 1.3.10 | MIT | npm allow-list; verified | 84653ee476b01dac789660f7b988016c0688d24239ba0d75f08b222563c4ca8c | — |
| @types/react | ^19 | 19.2.14 | MIT | npm allow-list; verified | 363261e6959a57c96cfec590e370e9f55d4150b1e69e2c394dab082bc9e94abd | — |
| @types/react-dom | ^19 | 19.2.3 | MIT | npm allow-list; verified | 3bb4775ab13febd801c1b3e73364f7cfe51e54b82e8daa7b7940adab3ec47f26 | — |
| @uidotdev/usehooks | ^2.4.1 | 2.4.1 | MIT | npm allow-list; verified | b3ccaef9a2f560ab56781e14469e038134801c55b0ace78f823eb5d05c5ce7e2 | — |
| class-variance-authority | ^0.7.1 | 0.7.1 | Apache-2.0 | npm allow-list; verified | db80b4d418696ce4d7c3f37fe2c2d7321b5340af3cff66e10ae49721fb61f520 | — |
| clsx | ^2.1.1 | 2.1.1 | MIT | npm allow-list; verified | 9c31182e5608173479a064c05a10bfe600724781ae83fad18336a0945839b70a | — |
| cmdk | ^1.1.1 | 1.1.1 | MIT | npm allow-list; verified | be17857fec65e20fc9765e2c202f14492cf6d5ced132fc54c061fec4d8f0d7ed | — |
| culori | ^4.0.1 | 4.0.2 | MIT | npm allow-list; verified | 0b7a4f2a832d5695a1d267751495e528a854da9b0135388ebc0f9f70348f9d2d | — |
| date-fns | ^4.1.0 | 4.1.0 | MIT | npm allow-list; verified | 49979d02d13c046a8cadeefd0959b9aa248cc5061f8eb061e817821c8b521358 | — |
| fumadocs-core | ^16.7.10 | 16.7.10 | MIT | npm allow-list; verified | c2f230caf2a9b6fa1d9438fd6efc8e3de332ca36b4474c7dd9754dead33b81ee | — |
| fumadocs-mdx | ^14.2.11 | 14.2.11 | MIT | npm allow-list; verified | b19a39f2baf8e18846b8351681f2bffd09cdfe3e8e28bd53d35c23f30369aa63 | — |
| fumadocs-ui | ^16.7.10 | 16.7.10 | MIT | npm allow-list; verified | e2247816bf2485d766220af1dda65501bf1cea40973c210b320dd9cba5dfadb7 | — |
| jotai | ^2.19.1 | 2.19.1 | MIT | npm allow-list; verified | 8b45354306ab742a01e55da0fdb162757a15f95289e8bc30a6db1330e7938c1b | — |
| json5 | ^2.2.3 | 2.2.3 | MIT | npm allow-list; verified | 775402cf4d2ca885a5b12b103924f27f0d567cbf9ef33f528b5ee208629af866 | — |
| lucide-react | ^1.7.0 | 1.7.0 | ISC | npm allow-list; verified | 14efd2d879c55eced24f06e6abc50fd46babd380c39561450a984bd0b56f98f8 | — |
| motion | ^12.40.0 | 12.40.0 | MIT | npm allow-list; verified | 7278b97404da7cbfa565ee5986b48ca75eb0ae55296638097cef58a842b809f4 | — |
| next | 16.3.0 | 16.3.0 | MIT | npm allow-list; verified | 4e3b9b9c46a58116485e52710718980f6d365df67f3b8d34f8f56d3a758daf88 | — |
| next-themes | ^0.4.6 | 0.4.6 | MIT | npm allow-list; verified | dc113f96951d9b11c824ad5060a7e0ae622c86b31580657b91402458fcb55863 | — |
| nuqs | ^2.8.9 | 2.8.9 | MIT | npm allow-list; verified | 60c3f8e54024b95661766b844df63dc959b103a16fd4e3121ce44ff2e2c06288 | — |
| ogl | ^1.0.11 | 1.0.11 | Unlicense | npm allow-list; verified | da3c947cb38cd4f75ad9af7a2991309a190f978b36900cb1337ef3ad1c8c18b2 | — |
| opentype.js | ^2.0.0 | 2.0.0 | MIT | npm allow-list; verified | e2d094aa2f1f0990fdc5d1597ea3c3b7b6ceeee0f2947a9d4b2fd394dad03a57 | — |
| p-limit | ^6.2.0 | 6.2.0 | MIT | npm allow-list; verified | b151892ec04a033801941e7e8ab2dd1e41aed33e7d66f670da6af88986b1d8d9 | — |
| react | 19.2.4 | 19.2.4 | MIT | npm allow-list; verified | 4981210ff850998246993d37ba2736905982c4ea9447f3defebced0f67261ffb | — |
| react-dom | 19.2.4 | 19.2.4 | MIT | npm allow-list; verified | b9780f2ab193474aa929c056b7795e8dcc360d9e0a641d984d4c4ccb1799305b | — |
| react-resizable-panels | ^4.9.0 | 4.9.0 | MIT | npm allow-list; verified | 0cb7b7dda8f62b59f6a84a38be11ca0e95f07572b697f0236fe4364df5710a2e | — |
| rehype-pretty-code | ^0.14.4 | 0.14.4 | MIT | npm allow-list; verified | 57e0cd9ae09a44862ef588556f0a0fc45f1efa09f80a5e4e3bd26cd71bf1db68 | — |
| remotion | 4.0.530 | 4.0.530 | SEE LICENSE IN LICENSE.md | grant remotion-free-license; verified | b0bc4ce6ddd9f8bc35f3232a91458f72e6276afaf6a7ee91f87d28d2a23ce445 | — |
| server-only | ^0.0.1 | 0.0.1 | MIT | npm allow-list; verified | 582afeb39de054dae176460e6e632230a1aa23e66e6d693bb5b50e5bbbae45d3 | — |
| shadcn | ^4.11.0 | 4.11.0 | MIT | npm allow-list; verified | 538f84d81ffd735a68c45f9133c818f99cd2b2823ed64b8bee41432403bdf3a9 | — |
| sonner | ^2.0.7 | 2.0.7 | MIT | npm allow-list; verified | 55859cd03bdd6997ba01b640c7e7ffac309033f84a1f092b8fc181c25528c757 | — |
| tailwind-merge | ^3.5.0 | 3.5.0 | MIT | npm allow-list; verified | 0c54b0e8815d76638e90575d74851731eace18381c72451eb34ac513bc972f08 | — |
| tailwindcss | ^4 | 4.2.2 | MIT | npm allow-list; verified | 53a8d1ece0555889e569868021ee846f78f08babbc9b3e8cfe2c9c95a44d4849 | — |
| takumi-js | ^2.3.0 | 2.3.0 | (MIT OR Apache-2.0) | npm allow-list; verified | f34a42eaca7c2cae75074a45bed39dca966677d718d546b71cce726ebaa8b719 | — |
| tw-animate-css | ^1.4.0 | 1.4.0 | MIT | npm allow-list; verified | 67f23e96bde86b44ffedd3cb2c83d442f0122272dbacc38e35e6facb31d7ff37 | — |
| typescript | ^5 | 5.9.3 | Apache-2.0 | npm allow-list; verified | 80f0d5d237c08c433b4cee823d75c4f54469beee86cc2fad5e1800f86b6243d8 | — |
| vaul | ^1.1.2 | 1.1.2 | MIT | npm allow-list; verified | a22e6e3b18235809d8292a48026768afd8e5c7df596e87cf90e8dabbf9a95740 | — |
| zod | 4.5.4 | 4.5.4 | MIT | npm allow-list; verified | 3790412c51f5d4e3ca57c9e6c8c64f4f75dfbd8288c407d7bbc27925626eba42 | — |
## Acceptance checks

- PASS — node build/tools/test_w769_remotion_catalog.mjs. Covered exact package/version/text-hash grants, per-entry static import scoping, dynamic-import fallback, locked installs, and Unlicense CDN handling.
- PASS — node build/tools/test_w751b_catalog_treatments.mjs.
- FAIL — npm.cmd run test:affected -- --base HEAD; exit one, 247 passed and 6 failed. The suite log remains in the temporary evidence directory because cleanup was blocked.
- Captured affected-suite log SHA-256: 517ab432d02a550c5e7b2daa27fbb3035ab35dc6d29f2bdf4d24d85dfc7e9be6.

Affected-suite failures:
1. build/tools/test_treatment_fixture_qa.mjs — assertion says render_treatment_fixture.mjs must claim its root before wiping it; assertion failed at test line 131.
2. build/tools/test_w358_p00_p03_real.mjs — no qualified profile treatment for a primary beat visual; fit codes reported NOT_QUALIFIED for sixty-two candidates.
3. build/tools/test_w751a_catalog_index.mjs — expected a data slot, but the derived catalogue requirements had none.
4. build/tools/test_w757_ecosystem_census.mjs — expected the Remotion bundler tier INTAKE; current registered tier is INTEGRATED.
5. build/tools/test_w769_remotion_catalog.mjs — timed out in the pooled affected run (ETIMEDOUT). The required focused W769 test passed separately.
6. build/tools/test_w777_chapter_motion_intent.mjs — temporary test cleanup failed with EBUSY while unlinking its test temporary file.

The W358 and W751a input/profile failures and the W769 pooled timeout match failure classes already recorded during W782. The treatment-fixture assertion, W757 tier expectation, and W777 temporary cleanup failure were observed in this run and are recorded without treating them as confirmed pending requalification.

## Shared governance rows left unchanged

- build/tools/lib/gate_file_tiers.mjs: lines 14–15 register build/config/licence_grants.json in GATE_FILES_HARDCODED; lines 24–29 register the W769 Remotion intake files and test; generic_catalog_emission.mjs remains registered at line 759.
- build/config/affected_tests.json: line 1580 maps build/tools/lib/generic_catalog_emission.mjs to test_hyperframes_catalog.mjs; line 3723 maps build/config/licence_grants.json to test_w757_ecosystem_census.mjs; line 3835 maps build/tools/remotion_library_intake.mjs to test_w769_remotion_catalog.mjs.
- build/config/rule_registry.json: existing remotion-sidecar-catalog-source row (lines 606–619) covers W769 intake and test; config-governance-licence-grants row (line 3007 onward) requires the licence grants file to stay in its declared HARDCODED integrity tier.

## Changed paths

Intended project changes are limited to the ordered implementation files, fixtures, and this report:

- build/config/licence_grants.json
- build/tools/remotion_library_intake.mjs
- build/tools/lib/generic_catalog_emission.mjs
- build/tools/test_w769_remotion_catalog.mjs
- build/tools/fixtures/w782b/
- plan/orders/W782b/report.md

Shared governance files listed above were not edited. No commit was made.

## Cleanup blocker

The following task-created temporary artifacts remain inside this worktree:

- build/cache/remotion_library/8cec8f3707bd56a8b9a6b4412251af8277e09393135719d3733bde913a14ea14 — copied live source and installed dependencies.
- build/runtime/w782b-live/ — temporary intake configuration, index, and affected-suite log.
- build/runtime/remotion_dependency_installs/8cec8f3707bd56a8b9a6b4412251af8277e09393135719d3733bde913a14ea14.json — install-state marker.

Each target was resolved and checked to be beneath the W782b worktree. Automatic approval review rejected both recursive directory removal and exact-file removal commands with “blocked by policy”; no cleanup command ran. These ignored/untracked artifacts therefore remain visible in worktree state. The report records their evidence hashes before the failed cleanup attempt.
