# W782 report

## Execution

- Requested/returned model: `gpt-6-luna`, xhigh. Authority: Opus-dispatched Luna implementation lane; this session exposed no separate request or response ID. Exact token usage is unavailable.
- Protocol: current Codex session in the W782 worktree. No commit was made.
- Worktree HEAD at start: `d93de1d39ad10d2147cafc09ee2ebcb8af3ffb94`.

## Implementation

- Git repository sources are now checked against their own package manifest and lockfile before bundling. `bun.lock` uses pinned project-local Bun `1.4.3` with `install --frozen-lockfile --ignore-scripts`; `package-lock.json` uses the installed npm CLI through Node with `ci --ignore-scripts`. No child shell is used.
- Exact locked versions of `dependencies`, `devDependencies`, and `optionalDependencies` are audited through the existing `cdnPackageLicense` rules and `licence_grants.json`. A source fails closed with `licence-unverified:<package>` when any direct package cannot be verified.
- Successful installs are reusable only when the source lock hash, installer, and installer version match. Catalog items retain lockfile kind/hash and installer provenance. Legacy lockless offline fixtures continue to exercise parsing only; W782 fixtures cover the install gate.

## Live remocn intake

- The pinned checkout `7aebcbe6514ed9e54e3a4a6786f83f8425a4a9af` was copied from the main checkout into this worktree for the live run. The main checkout Bun reports `1.4.3`.
- The source lock is `bun.lock`, SHA-256 `705de47d9f8f81fb3d61857fdfd0e2059f5c399556a41d28dd9340c59af2a7e6`. The intake reported zero indexed compositions and excluded all thirteen registered entry points because ten direct dependency licences are unverified. It did not invoke Bun or create `node_modules`; installed size is zero bytes. Thus no bundle result or dependency install size is claimed.
- The index output SHA-256 is `a906bcdaead898a2850fc4c5572049fc4641213cd35331c0d53278bbfe63c577` (intake-reported index identity `a906bcdaead898a2850fc4c5572049fc4641213cd35331c0d53278bbfe63c577`).
- Direct dependency audit: sixty-three packages checked at their locked versions; fifty-three allowed and ten unverified. Parenthesized `OR` expressions pass only when every choice is on the current allow-list.

| Entry point | Reason code |
|---|---|
| `src/remotion/brand-guidelines-root.tsx` | `licence-unverified` |
| `src/remotion/canvas-spike-root.tsx` | `licence-unverified` |
| `src/remotion/demos-root.tsx` | `licence-unverified` |
| `src/remotion/fomo-root.tsx` | `licence-unverified` |
| `src/remotion/hero-bg-root.tsx` | `licence-unverified` |
| `src/remotion/independent-templates-root.tsx` | `licence-unverified` |
| `src/remotion/launch-anything-root.tsx` | `licence-unverified` |
| `src/remotion/motion-pack-root.tsx` | `licence-unverified` |
| `src/remotion/not-found-root.tsx` | `licence-unverified` |
| `src/remotion/release-teaser-root.tsx` | `licence-unverified` |
| `src/remotion/Root.tsx` | `licence-unverified` |
| `src/remotion/shader-presets-root.tsx` | `licence-unverified` |
| `src/remotion/workflow-console-root.tsx` | `licence-unverified` |

### Direct dependency registry licences

Evidence column is the SHA-256 of the exact-version npm registry metadata used for each row. `allowed` means the registry licence passed the allow-list/grant rules; every `unverified` row contributed to the typed source exclusion.

| Package | Locked version | Registry `license` field | Decision | Metadata SHA-256 |
|---|---|---|---|---|
| `@base-ui/react` | `1.3.0` | MIT | allowed: MIT | `53a2a1cace866e703821bb8f71a454a197e63113bb2380c055f8cf4cb4b6db22` |
| `@biomejs/biome` | `2.2.0` | MIT OR Apache-2.0 | allowed: MIT OR Apache-2.0 | `351d73c212eac2d74d780a8135879a8f1cf024f7f393657a9fdc0203c3502c4b` |
| `@fontsource/inter` | `5.3.0` | OFL-1.1 | allowed: OFL-1.1 | `ab3078ad8ddfe669705794b58cdee3ffc541b92501a9fc56d56c27b634be9a45` |
| `@fontsource/manrope` | `5.2.8` | OFL-1.1 | allowed: OFL-1.1 | `c1c38812d600522617a405173098e7fc6d8c73a2a8738eef67ccb86b8a5d24c7` |
| `@fontsource/roboto-mono` | `5.3.0` | OFL-1.1 | allowed: OFL-1.1 | `51e6db3e2000fe5511b25cd7f6076861fd4976f2daa479277839b3d68abfed96` |
| `@hugeicons/core-free-icons` | `4.3.0` | MIT | allowed: MIT | `ed3e44961e8b2afb7ad6620d282263e8817af6be65ab90d57a3041970b04377a` |
| `@hugeicons/react` | `1.1.10` | MIT | allowed: MIT | `95da9d94a5ac7291df4a7afbd42029ac7e17de1a6f476632b194c757e7834b8d` |
| `@modelcontextprotocol/server` | `2.3.1` | Apache-2.0 | allowed: Apache-2.0 | `57474de8df5743f026db812eb238d37ce94309e593659577e416c1671eac7050` |
| `@openpanel/nextjs` | `1.5.1` | MIT | allowed: MIT | `709ba70abdd3e7faa1ced9fddc31633dfe736d0a3f08a6fb415d7156b35f827f` |
| `@openpanel/sdk` | `1.3.1` | MIT | allowed: MIT | `352d7e3014e0ba249af68a060c1fd747a743757791174b1e486306a1425c8313` |
| `@paper-design/shaders-react` | `0.0.76` | SEE LICENSE IN https://github.com/paper-design/shaders/blob/main/LICENSE | unverified; source excluded | `db4eb657b8e55159c1e2e975aefd73cfc2dbe28fed5514a5c4b638adbf9a21ca` |
| `@remotion/bundler` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `a8e0445e014ed0d30f9b544630ec91cf8d7ae471bcc402af89560962a4729aeb` |
| `@remotion/captions` | `4.0.530` | MIT | allowed: MIT | `51f59cb047b935e017800d9f6fd4a9abbcd53f8a567b37674de9af613a0755e0` |
| `@remotion/cli` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `1f3495b0e8fcc1508088e91166e83bd6a519ef6a25a7765ad1ae7d6685d29591` |
| `@remotion/google-fonts` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `ff2efd9d717254cd230ece525ed2cb0941b95c9cf603b607a4fe8eed4bf8cd0e` |
| `@remotion/paths` | `4.0.530` | MIT | allowed: MIT | `336b3461431c0a726eccee9b08ae94f4fcd204433abc4a60a8e74f8d15d6f9b5` |
| `@remotion/player` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `dc7b38dfb5db4ce735161d24ded22f2b9ab704d805a07835890287146be8dfec` |
| `@remotion/renderer` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `27ce3dd143ef7f51739c839ba32aaedbdf4c650d6b94981340a514ca17c1b7d8` |
| `@remotion/studio-protocol` | `4.0.530` | Remotion License | unverified; source excluded | `45b8b5ebd1efa9099c3ea9da9f8c64c639a20867dd812e17bb4e815ce6d4a6ed` |
| `@remotion/transitions` | `4.0.530` | UNLICENSED | unverified; source excluded | `51bbadc9df322ddd2f07d032861743c1fd1dd9efd6af6f292c6fd3128f0c7451` |
| `@remotion/zod-types` | `4.0.530` | MIT | allowed: MIT | `181c37c1d0dfe23cd04b1e6ba34057532a5fb5921c941651fc338fc19d5c1f4f` |
| `@shadcn/react` | `0.1.0` | MIT | allowed: MIT | `80c4aa275f2f67aa61ca0ffe1712513bbd83d23ee4e7d3ccea179bf1eac3a895` |
| `@tailwindcss/postcss` | `4.2.2` | MIT | allowed: MIT | `22d7caf17d605b039d77f33f59b01c28e06f1614a05a7407c964421eccf57b57` |
| `@types/bun` | `1.3.14` | MIT | allowed: MIT | `ff8dc023d8cd4b3fa7aa5027917e506e79fea524b89c39027a9cf1d36692a6b7` |
| `@types/culori` | `4.0.1` | MIT | allowed: MIT | `08379e596164f6a307722d7ed3f179fb0dc43038f2099826e3b2c6ece83802c8` |
| `@types/node` | `20.19.39` | MIT | allowed: MIT | `1474ea2136afc675229423b2b55ae970ff5fb1924dddf48e850183820345438f` |
| `@types/opentype.js` | `1.3.10` | MIT | allowed: MIT | `84653ee476b01dac789660f7b988016c0688d24239ba0d75f08b222563c4ca8c` |
| `@types/react` | `19.2.14` | MIT | allowed: MIT | `363261e6959a57c96cfec590e370e9f55d4150b1e69e2c394dab082bc9e94abd` |
| `@types/react-dom` | `19.2.3` | MIT | allowed: MIT | `3bb4775ab13febd801c1b3e73364f7cfe51e54b82e8daa7b7940adab3ec47f26` |
| `@uidotdev/usehooks` | `2.4.1` | MIT | allowed: MIT | `b3ccaef9a2f560ab56781e14469e038134801c55b0ace78f823eb5d05c5ce7e2` |
| `class-variance-authority` | `0.7.1` | Apache-2.0 | allowed: Apache-2.0 | `db80b4d418696ce4d7c3f37fe2c2d7321b5340af3cff66e10ae49721fb61f520` |
| `clsx` | `2.1.1` | MIT | allowed: MIT | `9c31182e5608173479a064c05a10bfe600724781ae83fad18336a0945839b70a` |
| `cmdk` | `1.1.1` | MIT | allowed: MIT | `be17857fec65e20fc9765e2c202f14492cf6d5ced132fc54c061fec4d8f0d7ed` |
| `culori` | `4.0.2` | MIT | allowed: MIT | `0b7a4f2a832d5695a1d267751495e528a854da9b0135388ebc0f9f70348f9d2d` |
| `date-fns` | `4.1.0` | MIT | allowed: MIT | `49979d02d13c046a8cadeefd0959b9aa248cc5061f8eb061e817821c8b521358` |
| `fumadocs-core` | `16.7.10` | MIT | allowed: MIT | `c2f230caf2a9b6fa1d9438fd6efc8e3de332ca36b4474c7dd9754dead33b81ee` |
| `fumadocs-mdx` | `14.2.11` | MIT | allowed: MIT | `b19a39f2baf8e18846b8351681f2bffd09cdfe3e8e28bd53d35c23f30369aa63` |
| `fumadocs-ui` | `16.7.10` | MIT | allowed: MIT | `e2247816bf2485d766220af1dda65501bf1cea40973c210b320dd9cba5dfadb7` |
| `jotai` | `2.19.1` | MIT | allowed: MIT | `8b45354306ab742a01e55da0fdb162757a15f95289e8bc30a6db1330e7938c1b` |
| `json5` | `2.2.3` | MIT | allowed: MIT | `775402cf4d2ca885a5b12b103924f27f0d567cbf9ef33f528b5ee208629af866` |
| `lucide-react` | `1.7.0` | ISC | allowed: ISC | `14efd2d879c55eced24f06e6abc50fd46babd380c39561450a984bd0b56f98f8` |
| `motion` | `12.40.0` | MIT | allowed: MIT | `7278b97404da7cbfa565ee5986b48ca75eb0ae55296638097cef58a842b809f4` |
| `next` | `16.3.0` | MIT | allowed: MIT | `4e3b9b9c46a58116485e52710718980f6d365df67f3b8d34f8f56d3a758daf88` |
| `next-themes` | `0.4.6` | MIT | allowed: MIT | `dc113f96951d9b11c824ad5060a7e0ae622c86b31580657b91402458fcb55863` |
| `nuqs` | `2.8.9` | MIT | allowed: MIT | `60c3f8e54024b95661766b844df63dc959b103a16fd4e3121ce44ff2e2c06288` |
| `ogl` | `1.0.11` | Unlicense | unverified; source excluded | `da3c947cb38cd4f75ad9af7a2991309a190f978b36900cb1337ef3ad1c8c18b2` |
| `opentype.js` | `2.0.0` | MIT | allowed: MIT | `e2d094aa2f1f0990fdc5d1597ea3c3b7b6ceeee0f2947a9d4b2fd394dad03a57` |
| `p-limit` | `6.2.0` | MIT | allowed: MIT | `b151892ec04a033801941e7e8ab2dd1e41aed33e7d66f670da6af88986b1d8d9` |
| `react` | `19.2.4` | MIT | allowed: MIT | `4981210ff850998246993d37ba2736905982c4ea9447f3defebced0f67261ffb` |
| `react-dom` | `19.2.4` | MIT | allowed: MIT | `b9780f2ab193474aa929c056b7795e8dcc360d9e0a641d984d4c4ccb1799305b` |
| `react-resizable-panels` | `4.9.0` | MIT | allowed: MIT | `0cb7b7dda8f62b59f6a84a38be11ca0e95f07572b697f0236fe4364df5710a2e` |
| `rehype-pretty-code` | `0.14.4` | MIT | allowed: MIT | `57e0cd9ae09a44862ef588556f0a0fc45f1efa09f80a5e4e3bd26cd71bf1db68` |
| `remotion` | `4.0.530` | SEE LICENSE IN LICENSE.md | unverified; source excluded | `b0bc4ce6ddd9f8bc35f3232a91458f72e6276afaf6a7ee91f87d28d2a23ce445` |
| `server-only` | `0.0.1` | MIT | allowed: MIT | `582afeb39de054dae176460e6e632230a1aa23e66e6d693bb5b50e5bbbae45d3` |
| `shadcn` | `4.11.0` | MIT | allowed: MIT | `538f84d81ffd735a68c45f9133c818f99cd2b2823ed64b8bee41432403bdf3a9` |
| `sonner` | `2.0.7` | MIT | allowed: MIT | `55859cd03bdd6997ba01b640c7e7ffac309033f84a1f092b8fc181c25528c757` |
| `tailwind-merge` | `3.5.0` | MIT | allowed: MIT | `0c54b0e8815d76638e90575d74851731eace18381c72451eb34ac513bc972f08` |
| `tailwindcss` | `4.2.2` | MIT | allowed: MIT | `53a8d1ece0555889e569868021ee846f78f08babbc9b3e8cfe2c9c95a44d4849` |
| `takumi-js` | `2.3.0` | (MIT OR Apache-2.0) | allowed: (MIT OR Apache-2.0) | `f34a42eaca7c2cae75074a45bed39dca966677d718d546b71cce726ebaa8b719` |
| `tw-animate-css` | `1.4.0` | MIT | allowed: MIT | `67f23e96bde86b44ffedd3cb2c83d442f0122272dbacc38e35e6facb31d7ff37` |
| `typescript` | `5.9.3` | Apache-2.0 | allowed: Apache-2.0 | `80f0d5d237c08c433b4cee823d75c4f54469beee86cc2fad5e1800f86b6243d8` |
| `vaul` | `1.1.2` | MIT | allowed: MIT | `a22e6e3b18235809d8292a48026768afd8e5c7df596e87cf90e8dabbf9a95740` |
| `zod` | `4.5.4` | MIT | allowed: MIT | `3790412c51f5d4e3ca57c9e6c8c64f4f75dfbd8288c407d7bbc27925626eba42` |

## Acceptance

- `node build/tools/test_w769_remotion_catalog.mjs` — PASS, including Bun flags, npm `ci` flags, licence rejection, missing-Bun exclusion, reuse, and catalog provenance.
- `node build/tools/test_w751b_catalog_treatments.mjs` — PASS.
- `npm.cmd run test:affected -- --base HEAD` — completed with 276 passed and 6 failed across 282 selected tests. Failures: `test_provider_qualification_genesis.mjs` (pool timeout), `test_qualification_identity.mjs` (stale treatment qualification hash), `test_treatment_ranking.mjs` (qualification-derived rows unavailable/stale), `test_w358_p00_p03_real.mjs` (62 profile treatments not qualified), `test_w751a_catalog_index.mjs` (expected data slot absent), and `test_w769_remotion_catalog.mjs` (pool timeout; passed when run alone). The final-tree dry run after cache cleanup selected the same 282 tests. A redundant second pool run was stopped after confirming the same selection; it is not included in the completed run's result.
- The PowerShell `npm` shim was blocked by execution policy; the equivalent `npm.cmd` command started the requested script successfully.
- A standalone diagnostic rerun of `test_provider_qualification_genesis.mjs` produced no output for more than three minutes and was stopped; it is not counted as a completed test result.

The failures attributed to stale or pending qualification evidence are `test_qualification_identity.mjs`, `test_treatment_ranking.mjs`, `test_w358_p00_p03_real.mjs`, and `test_w751a_catalog_index.mjs`. Several other run logs reported incomplete requalification/trace evidence in `test_p_stage_trace_paths_only.mjs`, `test_resume_anytime.mjs`, `test_title_safe_containment.mjs`, `test_w771_catalog_harness.mjs`, `test_w777_chapter_motion_intent.mjs`, `test_provider_revalidation.mjs`, and `test_w358_p04_p06_real.mjs`; those files were not among the six failed tests.

## Changed paths and remaining blocker

- `build/tools/remotion_library_intake.mjs`
- `build/tools/lib/remotion_catalog.mjs`
- `build/tools/test_w769_remotion_catalog.mjs`
- `build/tools/fixtures/w782/`
- `plan/orders/W782/report.md`

No shared policy/test-map files were changed. The live remocn source remains excluded by the existing licence gate; a licence disposition is needed before its dependencies can be installed and entry points bundled. The copied source cache was removed after the live run; no source checkout remains in this worktree.

Next permitted action: retain the typed exclusion and obtain an authorized licence disposition for the ten named direct dependency records before retrying intake.
