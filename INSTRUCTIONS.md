# Sqlite state instructions

## For the agent
Connect the required services. Use durable request keys and authenticated context. Do not write another component's private state.

- Select package `pkg:clod/com.clodhub/sqlite-state` version `0.1.0`.
- No installer settings.
- Connect the provided `transactional-state` (com.clodhub/transactional-state 1.0.0) to the consumer that needs it.
- No accounts or keys are needed.

## For the developer
Supply the state provider and collaborators through the factory. Export and import require separate permissions.

## How to check
From the component directory:

- `node --test tests/web.test.mjs` (web, required-local; tools: node 26.5)
- `python3 -m clod review <digest> --store STORE --policy POLICY --trusted --allow-network` runs the packaged checks.
