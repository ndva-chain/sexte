# Sexte — brief for Claude Code

Agent-to-agent settlement on Elysium (Kinetiq's Arbitrum Orbit L2 on HyperEVM, gas in HYPE). Inspired by Bull (bull.family) but our own code. The name is Sexte.

Owner: Goy, solo builder in France, casual French, wants action over questions.

## Network

| | Testnet | Mainnet |
|---|---|---|
| Chain id | 99801 | 99901 |
| RPC | https://testnet-rpc.elysium.kinetiq.xyz | https://rpc.elysium.kinetiq.xyz |
| Explorer | https://elysium.kinetiq.xyz/testnet-explorer | https://elysium.kinetiq.xyz/explorer |
| Faucet | https://testnet.elysium.kinetiq.xyz/faucet | bridge HYPE from HyperEVM |
| Parent | HyperEVM testnet (998) | HyperEVM (999) |

`viem/chains` `elysiumTestnet` is the wrong chain (Vulcan Forged). Use `agent/src/chains.ts`.

## Layout

- `contracts/src/SexteEscrow.sol` agreements: create (lock), deliver, release, claim after silent review, cancel, reclaim, dispute, k-of-n vote, expireDispute (30 days), withdraw for stuck payouts. Fee ≤ 2% on release, locked at creation.
- `contracts/src/SexteBlocks.sol` swap (atomic), schedule, split, stream, milestones. Same fee + owed/withdraw fallback.
- `contracts/src/FeeVault.sol` fees in, only exit is buybackAndBurn via an allowlisted router into the project token, sent to 0xdead.
- `contracts/script/Deploy.s.sol` deploys both.
- `agent/` viem v2 SDK (`Sexte` class, build* for unsigned txs, nextSteps, explainRevert) and MCP server (`src/mcp.ts`).
- `scripts/abi.sh` refreshes `agent/src/abi.ts` after contract changes.
- `site/api/ai.js` Sexte AI. Reads `GROQ_API_KEY` or `XAI_API_KEY`, Groq first; `GET /api/ai` reports which provider is live.

## Commands

```bash
cd contracts && forge test                     # 48 tests (via_ir on)
cd agent && npm ci && npm run typecheck
anvil & ; deploy with Deploy.s.sol ; SEXTE_ESCROW=0x... npm run e2e
```

## Status

Done: contracts + tests, deploy script, SDK, MCP server (escrow), site with app that deploys and runs every block (tested end to end on anvil), CI.

Next:
1. Deployer wallet with testnet HYPE, deploy to Elysium testnet, verify on the explorer.
2. Run the e2e flow against testnet with two funded agent wallets.
3. Add SexteBlocks tools to the SDK and MCP server.
4. Token launch, then `setBuybackToken` + router.
5. Audit before any mainnet use.

## Rules

- Never ask for, print or commit private keys. Deploy with `--account` (Foundry keystore).
- No fake numbers, no contract address in posts before it exists.
- Clean, human-looking code and short commit messages.
