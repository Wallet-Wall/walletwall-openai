import { BLOCK_HASH, BLOCK_NUMBER, EVALUATED_AT, HOLDER, OBSERVED_AT, USDC } from "../../.upstream/source/packages/mcp/src/examples.ts";

/**
 * A synthetic readiness request whose result carries more limitation codes than an input assertion may list (32): the
 * identity and balance inputs are one derived assertion built from 31 assertions that each fail in a different way, and
 * readiness unions their limitations into its suggested assertion. The same request is in the upstream test suite.
 */
export function manyLimitationsReadiness() {
  const balSubj = { chainId: "1", token: USDC, holder: HOLDER, blockNumber: BLOCK_NUMBER, blockHash: BLOCK_HASH };
  const idSubj = { chainId: "1", address: USDC };
  const balPayload = { balanceAtomic: "1500000", decimals: "6" };
  const idPayload = { symbol: "USDC", decimals: "6", issuerAuthorityId: "issuer:circle" };
  const obs = (id, over = {}) => ({
    id, sourceId: "src-chain", origin: "CHAIN_OBSERVED", observedAt: OBSERVED_AT, finality: "FINALIZED", result: "VALUE", subject: balSubj, payload: balPayload, ...over,
  });
  const idObs = (id, over = {}) => ({
    id, sourceId: "src-issuer", origin: "AUTHORITY_ATTESTED", observedAt: OBSERVED_AT, finality: "UNKNOWN_FINALITY", result: "VALUE", subject: idSubj, payload: idPayload, ...over,
  });
  const bal = (id, over = {}) => ({
    id, claimType: "TOKEN_BALANCE_AT_BLOCK", origin: "CHAIN_OBSERVED", temporality: "PINNED", subject: balSubj, value: balPayload, observationIds: ["o-bal"], assertedAt: OBSERVED_AT, ...over,
  });
  const ida = (id, over = {}) => ({
    id, claimType: "ASSET_IDENTITY", origin: "AUTHORITY_ATTESTED", temporality: "CURRENT", subject: idSubj, value: idPayload, observationIds: ["o-id"], assertedAt: OBSERVED_AT, ...over,
  });
  const usd = (id, over = {}) => ({
    id, claimType: "TOKEN_USD_VALUE", origin: "WALLETWALL_DERIVED", temporality: "CURRENT", subject: balSubj, value: { usdScaled18: "1", rounding: "FLOOR_SCALED_18" }, observationIds: [], assertedAt: OBSERVED_AT, ...over,
  });
  const inputs = [
    ida("x-nosource", { observationIds: [] }),
    ida("x-dangling", { observationIds: ["o-missing"] }),
    bal("x-noresult", { observationIds: ["o-nr"] }),
    bal("x-invsubj", { subject: { chainId: "1" } }),
    bal("x-subjmis", { observationIds: ["o-bal-subj"] }),
    bal("x-invval", { observationIds: ["o-bal-badpayload"] }),
    bal("x-disagree", { observationIds: ["o-bal", "o-bal-other"] }),
    bal("x-valmis", { value: { balanceAtomic: "999", decimals: "6" } }),
    ida("x-regmis", { value: { ...idPayload, decimals: "18" }, observationIds: ["o-id-18"] }),
    ida("x-unkchain", { subject: { chainId: "999999", address: USDC }, observationIds: ["o-id-unkchain"] }),
    ida("x-badauth", { observationIds: ["o-id-badauth"] }),
    ida("x-idchain", { observationIds: ["o-id-chain"] }),
    bal("x-kind", { observationIds: ["o-bal-kind"] }),
    bal("x-dup", { observationIds: ["o-bal-dup1", "o-bal-dup2"] }),
    bal("x-unfin", { observationIds: ["o-bal-unfin"] }),
    bal("x-unk", { observationIds: ["o-bal-unk"] }),
    bal("x-prov", { observationIds: ["o-bal-prov"] }),
    bal("x-user", { observationIds: ["o-bal-user"] }),
    bal("x-future", { observationIds: ["o-bal-future"] }),
    bal("x-stale", { temporality: "CURRENT", observationIds: ["o-bal-old"] }),
    { id: "x-price", claimType: "TOKEN_USD_PRICE", origin: "PROVIDER_OBSERVED", temporality: "CURRENT", subject: { chainId: "1", token: USDC }, value: { priceUsd: "1.0001" }, observationIds: ["o-price"], assertedAt: OBSERVED_AT },
    usd("x-freshunk", { observationIds: ["o-usd"], origin: "PROVIDER_OBSERVED" }),
    usd("x-derivmissing", { derivationId: "dz-missing" }),
    ida("x-derivnotperm", { derivationId: "dz-np", observationIds: [] }),
    usd("x-missreq", { derivationId: "dz-mr" }),
    usd("x-cyc1", { derivationId: "dz-c1" }),
    usd("x-cyc2", { derivationId: "dz-c2" }),
    bal("x-supold"),
    bal("x-supnew", { assertedAt: "2026-10-23T12:00:10Z" }),
    usd("x-depsup", { derivationId: "dz-ds", temporality: "PINNED" }),
    usd("x-rules", { derivationId: "dz-ru" }),
  ];
  const rule = { ruleId: "wwdr.usd-value", rulesVersion: "0.1.0-draft" };
  const bundle = {
    wwepVersion: "0.1",
    registryVersion: "0.0.0-probe",
    rulesVersion: "9.9.9-probe",
    sources: [
      { id: "src-chain", kind: "CHAIN_STATE", transport: { retrievedVia: "Alchemy" }, independenceGroup: "grp-chain" },
      { id: "src-issuer", kind: "ISSUER_PUBLICATION", authorityId: "issuer:circle", independenceGroup: "grp-issuer" },
      { id: "src-issuer-bad", kind: "ISSUER_PUBLICATION", authorityId: "issuer:other", independenceGroup: "grp-issuer2" },
      { id: "src-prov-a", kind: "PROVIDER_ENDPOINT", transport: { retrievedVia: "ProviderA" }, independenceGroup: "grp-a" },
      { id: "src-user", kind: "USER_INPUT", independenceGroup: "grp-user" },
    ],
    observations: [
      obs("o-bal"),
      obs("o-nr", { result: "NO_RESULT", payload: {} }),
      obs("o-bal-other", { payload: { balanceAtomic: "1", decimals: "6" } }),
      obs("o-bal-subj", { subject: { ...balSubj, holder: "0x" + "11".repeat(20) } }),
      obs("o-bal-badpayload", { payload: { balanceAtomic: "abc", decimals: "6" } }),
      obs("o-bal-unfin", { finality: "UNFINALIZED" }),
      obs("o-bal-unk", { finality: "UNKNOWN_FINALITY" }),
      obs("o-bal-prov", { origin: "PROVIDER_OBSERVED", sourceId: "src-prov-a" }),
      obs("o-bal-user", { origin: "USER_SUPPLIED", sourceId: "src-user" }),
      obs("o-bal-future", { observedAt: "2026-10-24T00:00:00Z" }),
      obs("o-bal-old", { observedAt: "2026-10-20T00:00:00Z" }),
      obs("o-bal-kind", { sourceId: "src-issuer" }),
      obs("o-bal-dup1"),
      obs("o-bal-dup2"),
      idObs("o-id"),
      idObs("o-id-18", { payload: { ...idPayload, decimals: "18" } }),
      idObs("o-id-unkchain", { subject: { chainId: "999999", address: USDC } }),
      idObs("o-id-badauth", { sourceId: "src-issuer-bad" }),
      idObs("o-id-chain", { origin: "CHAIN_OBSERVED", sourceId: "src-chain", finality: "FINALIZED" }),
      { id: "o-price", sourceId: "src-prov-a", origin: "PROVIDER_OBSERVED", observedAt: OBSERVED_AT, finality: "UNKNOWN_FINALITY", result: "VALUE", subject: { chainId: "1", token: USDC }, payload: { priceUsd: "1.0001" } },
      obs("o-usd", { origin: "PROVIDER_OBSERVED", sourceId: "src-prov-a", payload: { usdScaled18: "1", rounding: "FLOOR_SCALED_18" } }),
    ],
    assertions: [...inputs, usd("sink", { derivationId: "dz-sink" })],
    derivations: [
      { id: "dz-np", ...rule, inputAssertionIds: ["x-nosource"], outputAssertionId: "x-derivnotperm" },
      { id: "dz-mr", ...rule, inputAssertionIds: ["x-nosource"], outputAssertionId: "x-missreq" },
      { id: "dz-c1", ...rule, inputAssertionIds: ["x-cyc2"], outputAssertionId: "x-cyc1" },
      { id: "dz-c2", ...rule, inputAssertionIds: ["x-cyc1"], outputAssertionId: "x-cyc2" },
      { id: "dz-ds", ...rule, inputAssertionIds: ["x-supold", "x-price"], outputAssertionId: "x-depsup" },
      { id: "dz-ru", ruleId: "wwvr.vault-technical-readiness", rulesVersion: "0.1.0-draft", inputAssertionIds: ["x-supnew", "x-price"], outputAssertionId: "x-rules" },
      { id: "dz-sink", ...rule, inputAssertionIds: inputs.map((a) => a.id), outputAssertionId: "sink" },
    ],
    conflicts: [{ id: "cf1", assertionIds: ["x-nosource", "x-dangling"], reason: "VALUE_DISAGREEMENT" }],
    supersessions: [{ id: "s1", supersededAssertionId: "x-supold", supersedingAssertionId: "x-supnew", effectiveAt: "2026-10-23T12:00:10Z", reason: "NEWER_OBSERVATION" }],
  };
  return { bundle, evaluatedAt: EVALUATED_AT, identityAssertionId: "sink", balanceAssertionId: "sink" };
}
