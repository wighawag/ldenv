# Migration dry run (ldenv 0.6/0.7 to 0.8, base layout)

The `->` lines show list fallbacks with `/` (`@@{A/B}`), as `scripts/migrate-0.8.mjs` writes them since ldenv 0.10 (`spec/shell-safe-syntax.md`); the dry run itself produced the 0.8 form `@@{A,B}`.

Output of `node scripts/migrate-0.8.mjs <copy> --compare` on copies of the projects (checkouts as of 2026-12-02, gitignored `.local` files included, `node_modules` excluded). Nothing was applied to the real repositories. The layout is the one of spec/monorepo-env.md: the root forwards with `ldrun`, packages load their environment with `ldenv` and `LDENV_BASE_FOLDER=..`. `VALUES` lines compare a DIRECT run in each folder with `.env` files, ldenv 0.6 before the migration against 0.8 after it; `undefined -> x` means the folder now gets the root value when run directly (it used to get it only through an ldenv at the root). No value that a folder already had changes in any of these projects.

## catacombs
## catacombs

```
30 change(s) in catacombs
  common/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/package.json "fork:execute": ROCKETH_SKIP_ESBUILD=true ldenv -m localhost tsx @=HARDHAT_FORK=@@MODE @@
    -> ROCKETH_SKIP_ESBUILD=true ldenv -m localhost HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile && ldenv hardhat @=HARDHAT_FORK=@@MODE --network @@MODE deploy @@
    -> pnpm compile && ldenv HARDHAT_FORK=@@MODE hardhat --network @@MODE deploy @@
  contracts-js/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  indexer/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  indexer/package.json "serve": ldenv eis run -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI -p ./dist/index.cjs --disable-cache --deployments ../contracts/deployments/@@MODE @@
    -> ldenv eis run -n @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI} -p ./dist/index.cjs --disable-cache --deployments ../contracts/deployments/@@MODE @@
  indexer/package.json "index": ldenv ei -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI -p ./dist/index.cjs -d src/contracts.ts -f indexed/@@MODE@:.json @@
    -> ldenv ei -n @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI} -p ./dist/index.cjs -d src/contracts.ts -f indexed/@@MODE.json @@
  package.json "local_node": ldenv pnpm --filter ./contracts local_node
    -> ldrun pnpm --filter ./contracts local_node
  package.json "contracts:export": ldenv -d localhost pnpm run --filter ./contracts export -n @@MODE --json ../helper-services/fuzd/contracts.json --ts ../indexer/src/contracts.ts,../web/src/data/contracts.ts @@
    -> ldrun -d localhost pnpm run --filter ./contracts export -n @@MODE --json ../helper-services/fuzd/contracts.json --ts ../indexer/src/contracts.ts,../web/src/data/contracts.ts @@
  package.json "contracts:docs": ldenv -d localhost pnpm run --filter ./contracts docgen @@MODE -o ../docs/contracts
    -> ldrun -d localhost pnpm run --filter ./contracts docgen @@MODE -o ../docs/contracts
  package.json "indexer:build": ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build ~~ @@
    -> ldrun pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build @@
  package.json "indexer:index": ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index-to-file -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI@:''@: -d src/contracts.ts -f ../web/static/indexed-states/@@MODE ~~ @@
    -> ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index-to-file -n @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-} -d src/contracts.ts -f ../web/static/indexed-states/@@MODE @@
  package.json "attach": ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv pnpm run zellij-remote-chain @@
    -> ldrun pnpm run zellij-remote-chain @@
  package.json "remote": ldenv pnpm run zellij-remote @@
    -> ldrun pnpm run zellij-remote @@
  package.json "build": ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./contracts-js build ~~ pnpm run --filter ./web build ~~ @@
    -> ldrun -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./contracts-js build ~~ pnpm run --filter ./web build @@
  package.json "contracts:deploy": ldenv -d localhost pnpm _contracts:deploy @@
    -> ldrun -d localhost pnpm _contracts:deploy @@
  package.json "contracts:deploy:prepare": ldenv -d localhost ask-env -f contracts/.env.local ETH_NODE_URI_@@MODE MNEMONIC_@@MODE ETHERSCAN_API_KEY:?:ETHERSCAN_API_KEY @@
    -> ldrun -d localhost ask-env -f contracts/.env.local ETH_NODE_URI_@@MODE MNEMONIC_@@MODE ETHERSCAN_API_KEY:?:ETHERSCAN_API_KEY @@
  package.json "contracts:deploy:watch": ldenv -d localhost pnpm _contracts:deploy:watch @@
    -> ldrun -d localhost pnpm _contracts:deploy:watch @@
  web/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/package.json "local_node" (got root values through the root ldenv): hardhat node --hostname 0.0.0.0
    -> ldenv hardhat node --hostname 0.0.0.0
  contracts/package.json "export" (got root values through the root ldenv): rocketh-export -b
    -> ldenv rocketh-export -b
  contracts/package.json "compile" (got root values through the root ldenv): hardhat compile
    -> ldenv hardhat compile
  common/package.json "build:esm" (got root values through the root ldenv): tsc -p tsconfig.lib.json --module nodenext --outDir dist/esm && echo '{"type": "module"}' > dist/esm/package.json
    -> ldenv tsc -p tsconfig.lib.json --module nodenext --outDir dist/esm && echo '{"type": "module"}' > dist/esm/package.json
  common/package.json "build:cjs" (got root values through the root ldenv): tsc -p tsconfig.lib.json --module commonjs --outDir dist/cjs && echo '{"type": "commonjs"}' > dist/cjs/package.json
    -> ldenv tsc -p tsconfig.lib.json --module commonjs --outDir dist/cjs && echo '{"type": "commonjs"}' > dist/cjs/package.json
  indexer/package.json "build" (got root values through the root ldenv): pkgroll
    -> ldenv pkgroll
  indexer/package.json "index-to-file" (got root values through the root ldenv): ei -p ./dist/index.cjs
    -> ldenv ei -p ./dist/index.cjs
  contracts-js/package.json "build" (got root values through the root ldenv): pkgroll
    -> ldenv pkgroll
  web/package.json "prepare" (got root values through the root ldenv): pwag static/icon.png src/web-config.json
    -> ldenv pwag static/icon.png src/web-config.json
  NOTE package.json "indexer:index" keeps ldenv (its own arguments use @@ETH_NODE_URI_) but leads to contracts, common, indexer, which load the root themselves: ldenv will stop with an error there. Fix by hand: move the @@ETH_NODE_URI_ argument into the package script, and use ldrun at the root.
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## stratagems

```
25 change(s) in stratagems
  common/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/package.json "fork:execute": ldenv -m localhost tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv -m localhost HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile && ldenv hardhat @=HARDHAT_FORK=@@MODE --network @@MODE deploy @@
    -> pnpm compile && ldenv HARDHAT_FORK=@@MODE hardhat --network @@MODE deploy @@
  indexer/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  package.json "local_node": ldenv pnpm --filter ./contracts node:local
    -> ldrun pnpm --filter ./contracts node:local
  package.json "contracts:export": ldenv -d localhost pnpm run --filter ./contracts export @@MODE --ts ../indexer/src/contracts.ts,../web/src/lib/deployments.ts @@
    -> ldrun -d localhost pnpm run --filter ./contracts export @@MODE --ts ../indexer/src/contracts.ts,../web/src/lib/deployments.ts @@
  package.json "contracts:docs": ldenv -d localhost pnpm run --filter ./contracts docgen @@MODE -o ../docs/contracts
    -> ldrun -d localhost pnpm run --filter ./contracts docgen @@MODE -o ../docs/contracts
  package.json "indexer:build": ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build ~~ @@
    -> ldrun pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build @@
  package.json "indexer:index": ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index --mode @@MODE -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI@:''@: ~~ @@
    -> ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index --mode @@MODE -n @@{ETH_NODE_URI_@@MODE/ETH_NODE_URI:-} @@
  package.json "attach": ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv pnpm run zellij-remote-chain @@
    -> ldrun pnpm run zellij-remote-chain @@
  package.json "remote": ldenv pnpm run zellij-remote @@
    -> ldrun pnpm run zellij-remote @@
  package.json "build": ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./web build ~~ @@
    -> ldrun -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./web build @@
  package.json "contracts:deploy": ldenv -d localhost pnpm _contracts:deploy @@
    -> ldrun -d localhost pnpm _contracts:deploy @@
  package.json "contracts:deploy:prepare": ldenv -d localhost ask-env -f contracts/.env.local ETH_NODE_URI_@@MODE MNEMONIC_@@MODE ETHERSCAN_API_KEY:?:ETHERSCAN_API_KEY @@
    -> ldrun -d localhost ask-env -f contracts/.env.local ETH_NODE_URI_@@MODE MNEMONIC_@@MODE ETHERSCAN_API_KEY:?:ETHERSCAN_API_KEY @@
  package.json "contracts:deploy:watch": ldenv -d localhost pnpm _contracts:deploy:watch @@
    -> ldrun -d localhost pnpm _contracts:deploy:watch @@
  web/.env: ENV_ROOT_FOLDER -> LDENV_BASE_FOLDER
  contracts/package.json "node:local" (got root values through the root ldenv): BLOCK_TIME=${BLOCK_TIME:-1} hardhat --network node node --hostname 0.0.0.0
    -> BLOCK_TIME=${BLOCK_TIME:-1} ldenv hardhat --network node node --hostname 0.0.0.0
  contracts/package.json "compile" (got root values through the root ldenv): hardhat compile
    -> ldenv hardhat compile
  common/package.json "build" (got root values through the root ldenv): tsup src/index.ts --dts --format esm,cjs
    -> ldenv tsup src/index.ts --dts --format esm,cjs
  indexer/package.json "build" (got root values through the root ldenv): tsup src/index.ts --dts --format esm && pnpm build:bundle
    -> ldenv tsup src/index.ts --dts --format esm && pnpm build:bundle
  indexer/package.json "build:bundle" (got root values through the root ldenv): esbuild ./src/processor.bundle.ts --bundle --format=esm --minify --outfile=dist/processor.bundle.js
    -> ldenv esbuild ./src/processor.bundle.ts --bundle --format=esm --minify --outfile=dist/processor.bundle.js
  indexer/package.json "index" (got root values through the root ldenv): tsx scripts/index.ts
    -> ldenv tsx scripts/index.ts
  web/package.json "prepare" (got root values through the root ldenv): pwag static/icon.png src/web-config.json
    -> ldenv pwag static/icon.png src/web-config.json
  NOTE @@MODE.db: 0.7 read the variable "MODE.db", 0.8 reads MODE followed by ".db"
  NOTE package.json "indexer:index" keeps ldenv (its own arguments use @@ETH_NODE_URI_) but leads to contracts, common, indexer, which load the root themselves: ldenv will stop with an error there. Fix by hand: move the @@ETH_NODE_URI_ argument into the package script, and use ldrun at the root.
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## mirror-etherplay-conquest-eth

```
45 change(s) in mirror-etherplay-conquest-eth
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile --build-profile production && ldenv hardhat @=HARDHAT_FORK=@@MODE deploy @@
    -> pnpm compile --build-profile production && ldenv HARDHAT_FORK=@@MODE hardhat deploy @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  contracts/package.json "execute": ldenv tsx @=HARDHAT_NETWORK=@@MODE @@
    -> ldenv HARDHAT_NETWORK=@@MODE tsx @@
  package.json "contracts:local_node": ldenv pnpm run --filter ./contracts local_node
    -> ldrun pnpm run --filter ./contracts local_node
  package.json "contracts:deploy": ldenv pnpm run --filter ./contracts deploy @@MODE @@
    -> ldrun pnpm run --filter ./contracts deploy @@MODE @@
  package.json "contracts:test": ldenv pnpm run --filter ./contracts test
    -> ldrun pnpm run --filter ./contracts test
  package.json "contracts:execute": ldenv pnpm run --filter ./contracts execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts execute @@MODE @@
  package.json "contracts:fork:execute": ldenv pnpm run --filter ./contracts fork:execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts fork:execute @@MODE @@
  package.json "contracts:verify": ldenv pnpm run --filter ./contracts verify @@MODE @@
    -> ldrun pnpm run --filter ./contracts verify @@MODE @@
  package.json "contracts:compile": ldenv pnpm --filter ./contracts compile
    -> ldrun pnpm --filter ./contracts compile
  package.json "contracts:compile:watch": ldenv pnpm --filter ./contracts compile:watch
    -> ldrun pnpm --filter ./contracts compile:watch
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript
  package.json "web:dev": pnpm wait-on web/src/lib/contracts.json && ldenv pnpm --filter ./web dev
    -> pnpm wait-on web/src/lib/contracts.json && ldrun pnpm --filter ./web dev
  package.json "web:build": ldenv pnpm --filter ./web build @@
    -> ldrun pnpm --filter ./web build @@
  package.json "web:serve": ldenv pnpm --filter ./web serve
    -> ldrun pnpm --filter ./web serve
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build ~~ pnpm contracts:export @@MODE --json ../web/src/lib/contracts.json ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm common:build ~~ pnpm contracts:build ~~ pnpm contracts:export @@MODE --json ../web/src/lib/contracts.json ~~ pnpm web:build @@MODE @@
  package.json "subgraph:generate:codegen": ldenv pnpm run --filter ./subgraph generate:codegen @@MODE @@
    -> ldrun pnpm run --filter ./subgraph generate:codegen @@MODE @@
  package.json "subgraph:deploy": ldenv pnpm run --filter ./subgraph deploy:build @@MODE @@
    -> ldrun pnpm run --filter ./subgraph deploy:build @@MODE @@
  package.json "subgraph:deploy:local:watch": ldenv pnpm run --filter ./subgraph deploy:local:watch
    -> ldrun pnpm run --filter ./subgraph deploy:local:watch
  package.json "subgraph:schema:watch": ldenv pnpm run --filter ./subgraph schema:watch
    -> ldrun pnpm run --filter ./subgraph schema:watch
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
  package.json "remote": ldenv -d localhost pnpm run zellij-remote @@
    -> ldrun -d localhost pnpm run zellij-remote @@
  package.json "start": zellij-launcher a $npm_package_name || ldenv -d localhost zellij -n dev/zellij.kdl -s $npm_package_name
    -> zellij-launcher a $npm_package_name || ldrun -d localhost zellij -n dev/zellij.kdl -s $npm_package_name
  subgraph/package.json "generate": ldenv wait-on ../web/src/lib/contracts.json ~~ node generate.cjs ../contracts/deployments/@@MODE ~~ @@
    -> ldenv wait-on ../web/src/lib/contracts.json ~~ node generate.cjs ../contracts/deployments/@@MODE @@
  subgraph/package.json "deploy:local:build": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm deploy:local ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm deploy:local @@
  subgraph/package.json "create:local": ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph create --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME ~~
    -> ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph create --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME
  subgraph/package.json "remove:local": ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph remove --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME ~~
    -> ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph remove --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME
  subgraph/package.json "generate:codegen": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen @@
  subgraph/package.json "deploy:build": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy @@MODE ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy @@MODE @@
  subgraph/package.json "deploy:build:default": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy:graph:default @@MODE ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy:graph:default @@MODE @@
  contracts/package.json "local_node" (got root values through the root ldenv): anvil
    -> ldenv anvil
  contracts/package.json "compile" (got root values through the root ldenv): hardhat compile
    -> ldenv hardhat compile
  contracts/package.json "test" (got root values through the root ldenv): hardhat test
    -> ldenv hardhat test
  contracts/package.json "typescript" (got root values through the root ldenv): tsc
    -> ldenv tsc
  web/package.json "dev" (got root values through the root ldenv): svelte-kit dev --host 0.0.0.0
    -> ldenv svelte-kit dev --host 0.0.0.0
  web/package.json "build" (got root values through the root ldenv): svelte-kit build
    -> ldenv svelte-kit build
  web/package.json "serve" (got root values through the root ldenv): ipfs-emulator --only -d build -p 8080
    -> ldenv ipfs-emulator --only -d build -p 8080
  common-lib/package.json "build" (got root values through the root ldenv): tsc -p tsconfig-esm.json && tsc -p tsconfig-cjs.json
    -> ldenv tsc -p tsconfig-esm.json && ldenv tsc -p tsconfig-cjs.json
  subgraph/package.json "codegen" (got root values through the root ldenv): graph codegen
    -> ldenv graph codegen
  contracts/.env: created, declares LDENV_BASE_FOLDER=..
  subgraph/.env: declares LDENV_BASE_FOLDER=..
  web/.env: created, declares LDENV_BASE_FOLDER=..
  common-lib/.env: created, declares LDENV_BASE_FOLDER=..
  VALUES common-lib [no mode] SUBGRAPH_NAME: undefined -> "conquest-eth/conquest-eth"
  VALUES common-lib [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES common-lib [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES common-lib [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES common-lib [no mode] ETH_NODE_URI_localhost: undefined -> "http://127.0.0.1:8545"
  VALUES common-lib [no mode] VITE_CHAIN_ID: undefined -> "31337"
  VALUES common-lib [no mode] VITE_THE_GRAPH_HTTP: undefined -> "http://127.0.0.1:8000/subgraphs/name/conquest-eth/conquest-eth"
  VALUES common-lib [no mode] VITE_ETH_NODE_URI: undefined -> ""
  VALUES common-lib [no mode] VITE_WEB_WALLET_ETH_NODE_LOCALHOST: undefined -> "http://127.0.0.1:8545"
  VALUES common-lib [no mode] VITE_WEB_WALLET_ETH_NODE: undefined -> ""
  VALUES common-lib [no mode] VITE_SYNC_URI: undefined -> "http://127.0.0.1:34001"
  VALUES common-lib [no mode] VITE_MISSIV_URI: undefined -> "http://127.0.0.1:34003"
  VALUES common-lib [no mode] VITE_FUZD_URI: undefined -> "http://127.0.0.1:34002"
  VALUES common-lib [no mode] VITE_AGENT_SERVICE_URL: undefined -> "http://127.0.0.1:8787"
  VALUES common-lib [no mode] VITE_DEFAULT_SALE_PLUGIN_IFRAME: undefined -> "/default-plugins/basic-spaceships-marketplace/"
  VALUES common-lib [no mode] VITE_BASIC_ALLIANCES_URL: undefined -> "/basic-alliances/"
  VALUES common-lib [no mode] THEGRAPH_TOKEN: undefined -> ""
  VALUES common-lib [no mode] ALCHEMY_GRAPH_TOKEN: undefined -> ""
  VALUES common-lib [no mode] IPFS_DEPLOY_PINATA__API_KEY: undefined -> ""
  VALUES common-lib [no mode] IPFS_DEPLOY_PINATA__SECRET_API_KEY: undefined -> ""
  VALUES common-lib [no mode] ETH_NODE_URI_mainnet: undefined -> ""
  VALUES common-lib [no mode] ETH_NODE_URI: undefined -> ""
  VALUES common-lib [no mode] MNEMONIC_MAINNET: undefined -> ""
  VALUES common-lib [no mode] MNEMONIC: undefined -> "test test test test test test test test test test test junk"
  VALUES common-lib [no mode] COINMARKETCAP_API_KEY: undefined -> ""
  VALUES contracts [no mode] SUBGRAPH_NAME: undefined -> "conquest-eth/conquest-eth"
  VALUES contracts [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES contracts [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES contracts [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES contracts [no mode] ETH_NODE_URI_localhost: undefined -> "http://127.0.0.1:8545"
  VALUES contracts [no mode] VITE_CHAIN_ID: undefined -> "31337"
  VALUES contracts [no mode] VITE_THE_GRAPH_HTTP: undefined -> "http://127.0.0.1:8000/subgraphs/name/conquest-eth/conquest-eth"
  VALUES contracts [no mode] VITE_ETH_NODE_URI: undefined -> ""
  VALUES contracts [no mode] VITE_WEB_WALLET_ETH_NODE_LOCALHOST: undefined -> "http://127.0.0.1:8545"
  VALUES contracts [no mode] VITE_WEB_WALLET_ETH_NODE: undefined -> ""
  VALUES contracts [no mode] VITE_SYNC_URI: undefined -> "http://127.0.0.1:34001"
  VALUES contracts [no mode] VITE_MISSIV_URI: undefined -> "http://127.0.0.1:34003"
  VALUES contracts [no mode] VITE_FUZD_URI: undefined -> "http://127.0.0.1:34002"
  VALUES contracts [no mode] VITE_AGENT_SERVICE_URL: undefined -> "http://127.0.0.1:8787"
  VALUES contracts [no mode] VITE_DEFAULT_SALE_PLUGIN_IFRAME: undefined -> "/default-plugins/basic-spaceships-marketplace/"
  VALUES contracts [no mode] VITE_BASIC_ALLIANCES_URL: undefined -> "/basic-alliances/"
  VALUES contracts [no mode] THEGRAPH_TOKEN: undefined -> ""
  VALUES contracts [no mode] ALCHEMY_GRAPH_TOKEN: undefined -> ""
  VALUES contracts [no mode] IPFS_DEPLOY_PINATA__API_KEY: undefined -> ""
  VALUES contracts [no mode] IPFS_DEPLOY_PINATA__SECRET_API_KEY: undefined -> ""
  VALUES contracts [no mode] ETH_NODE_URI_mainnet: undefined -> ""
  VALUES contracts [no mode] ETH_NODE_URI: undefined -> ""
  VALUES contracts [no mode] MNEMONIC_MAINNET: undefined -> ""
  VALUES contracts [no mode] MNEMONIC: undefined -> "test test test test test test test test test test test junk"
  VALUES contracts [no mode] COINMARKETCAP_API_KEY: undefined -> ""
  VALUES subgraph [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES subgraph [no mode] VITE_CHAIN_ID: undefined -> "31337"
  VALUES subgraph [no mode] VITE_THE_GRAPH_HTTP: undefined -> "http://127.0.0.1:8000/subgraphs/name/conquest-eth/conquest-eth"
  VALUES subgraph [no mode] VITE_ETH_NODE_URI: undefined -> ""
  VALUES subgraph [no mode] VITE_WEB_WALLET_ETH_NODE_LOCALHOST: undefined -> "http://127.0.0.1:8545"
  VALUES subgraph [no mode] VITE_WEB_WALLET_ETH_NODE: undefined -> ""
  VALUES subgraph [no mode] VITE_SYNC_URI: undefined -> "http://127.0.0.1:34001"
  VALUES subgraph [no mode] VITE_MISSIV_URI: undefined -> "http://127.0.0.1:34003"
  VALUES subgraph [no mode] VITE_FUZD_URI: undefined -> "http://127.0.0.1:34002"
  VALUES subgraph [no mode] VITE_AGENT_SERVICE_URL: undefined -> "http://127.0.0.1:8787"
  VALUES subgraph [no mode] VITE_DEFAULT_SALE_PLUGIN_IFRAME: undefined -> "/default-plugins/basic-spaceships-marketplace/"
  VALUES subgraph [no mode] VITE_BASIC_ALLIANCES_URL: undefined -> "/basic-alliances/"
  VALUES subgraph [no mode] IPFS_DEPLOY_PINATA__API_KEY: undefined -> ""
  VALUES subgraph [no mode] IPFS_DEPLOY_PINATA__SECRET_API_KEY: undefined -> ""
  VALUES subgraph [no mode] MNEMONIC_MAINNET: undefined -> ""
  VALUES subgraph [no mode] MNEMONIC: undefined -> "test test test test test test test test test test test junk"
  VALUES subgraph [no mode] COINMARKETCAP_API_KEY: undefined -> ""
  VALUES web [no mode] SUBGRAPH_NAME: undefined -> "conquest-eth/conquest-eth"
  VALUES web [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES web [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES web [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES web [no mode] ETH_NODE_URI_localhost: undefined -> "http://127.0.0.1:8545"
  VALUES web [no mode] VITE_CHAIN_ID: undefined -> "31337"
  VALUES web [no mode] VITE_THE_GRAPH_HTTP: undefined -> "http://127.0.0.1:8000/subgraphs/name/conquest-eth/conquest-eth"
  VALUES web [no mode] VITE_ETH_NODE_URI: undefined -> ""
  VALUES web [no mode] VITE_WEB_WALLET_ETH_NODE_LOCALHOST: undefined -> "http://127.0.0.1:8545"
  VALUES web [no mode] VITE_WEB_WALLET_ETH_NODE: undefined -> ""
  VALUES web [no mode] VITE_SYNC_URI: undefined -> "http://127.0.0.1:34001"
  VALUES web [no mode] VITE_MISSIV_URI: undefined -> "http://127.0.0.1:34003"
  VALUES web [no mode] VITE_FUZD_URI: undefined -> "http://127.0.0.1:34002"
  VALUES web [no mode] VITE_AGENT_SERVICE_URL: undefined -> "http://127.0.0.1:8787"
  VALUES web [no mode] VITE_DEFAULT_SALE_PLUGIN_IFRAME: undefined -> "/default-plugins/basic-spaceships-marketplace/"
  VALUES web [no mode] VITE_BASIC_ALLIANCES_URL: undefined -> "/basic-alliances/"
  VALUES web [no mode] THEGRAPH_TOKEN: undefined -> ""
  VALUES web [no mode] ALCHEMY_GRAPH_TOKEN: undefined -> ""
  VALUES web [no mode] IPFS_DEPLOY_PINATA__API_KEY: undefined -> ""
  VALUES web [no mode] IPFS_DEPLOY_PINATA__SECRET_API_KEY: undefined -> ""
  VALUES web [no mode] ETH_NODE_URI_mainnet: undefined -> ""
  VALUES web [no mode] ETH_NODE_URI: undefined -> ""
  VALUES web [no mode] MNEMONIC_MAINNET: undefined -> ""
  VALUES web [no mode] MNEMONIC: undefined -> "test test test test test test test test test test test junk"
  VALUES web [no mode] COINMARKETCAP_API_KEY: undefined -> ""
  VALUES web [default] SUBGRAPH_NAME: undefined -> "conquest-eth/conquest-eth"
  VALUES web [default] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES web [default] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES web [default] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES web [default] ETH_NODE_URI_localhost: undefined -> "http://127.0.0.1:8545"
  VALUES web [default] VITE_WEB_WALLET_ETH_NODE_LOCALHOST: undefined -> "http://127.0.0.1:8545"
  VALUES web [default] VITE_WEB_WALLET_ETH_NODE: undefined -> ""
  VALUES web [default] VITE_MISSIV_URI: undefined -> "http://127.0.0.1:34003"
  VALUES web [default] VITE_FUZD_URI: undefined -> "http://127.0.0.1:34002"
  VALUES web [default] VITE_AGENT_SERVICE_URL: undefined -> "http://127.0.0.1:8787"
  VALUES web [default] VITE_DEFAULT_SALE_PLUGIN_IFRAME: undefined -> "/default-plugins/basic-spaceships-marketplace/"
  VALUES web [default] VITE_BASIC_ALLIANCES_URL: undefined -> "/basic-alliances/"
  VALUES web [default] THEGRAPH_TOKEN: undefined -> ""
  VALUES web [default] ALCHEMY_GRAPH_TOKEN: undefined -> ""
  VALUES web [default] ETH_NODE_URI_mainnet: undefined -> ""
  VALUES web [default] ETH_NODE_URI: undefined -> ""
  VALUES web [default] MNEMONIC_MAINNET: undefined -> ""
  VALUES web [default] MNEMONIC: undefined -> "test test test test test test test test test test test junk"
  VALUES web [default] COINMARKETCAP_API_KEY: undefined -> ""
value comparison (direct runs, 0.6 -> 0.8): 111 difference(s)
```

## bleeps

```
43 change(s) in bleeps
  booking-service/package.json "dev": ldenv -d localhost wait-on ../contracts/deployments/@@MODE@:@:/BleepsInitialSale.json ~~ pnpm generate @@MODE ~~ wrangler dev --port 8787 ~~ @@
    -> ldenv -d localhost wait-on ../contracts/deployments/@@{MODE:-}/BleepsInitialSale.json ~~ pnpm generate @@MODE ~~ wrangler dev --port 8787 @@
  booking-service/package.json "deploy": ldenv pnpm generate @@MODE ~~ wrangler deploy ~~ @@
    -> ldenv pnpm generate @@MODE ~~ wrangler deploy @@
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:node:local": ldenv pnpm run --filter ./contracts node:local
    -> ldrun pnpm run --filter ./contracts node:local
  package.json "contracts:deploy": ldenv pnpm run --filter ./contracts deploy @@MODE @@
    -> ldrun pnpm run --filter ./contracts deploy @@MODE @@
  package.json "contracts:deploy:watch": ldenv pnpm run --filter ./contracts deploy:watch @@MODE @@
    -> ldrun pnpm run --filter ./contracts deploy:watch @@MODE @@
  package.json "contracts:fork:deploy": ldenv pnpm run --filter ./contracts fork:deploy @@MODE @@
    -> ldrun pnpm run --filter ./contracts fork:deploy @@MODE @@
  package.json "contracts:test": ldenv pnpm run --filter ./contracts test
    -> ldrun pnpm run --filter ./contracts test
  package.json "contracts:execute": ldenv pnpm run --filter ./contracts execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts execute @@MODE @@
  package.json "contracts:fork:execute": ldenv pnpm run --filter ./contracts fork:execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts fork:execute @@MODE @@
  package.json "contracts:verify": ldenv pnpm run --filter ./contracts verify @@MODE @@
    -> ldrun pnpm run --filter ./contracts verify @@MODE @@
  package.json "contracts:compile": ldenv pnpm --filter ./contracts compile
    -> ldrun pnpm --filter ./contracts compile
  package.json "contracts:compile:watch": ldenv pnpm --filter ./contracts compile:watch
    -> ldrun pnpm --filter ./contracts compile:watch
  package.json "contracts:build:watch": ldenv pnpm --filter ./contracts typescript:watch
    -> ldrun pnpm --filter ./contracts typescript:watch
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "subgraph:generate:codegen": ldenv pnpm run --filter ./subgraph generate:codegen @@MODE @@
    -> ldrun pnpm run --filter ./subgraph generate:codegen @@MODE @@
  package.json "subgraph:deploy": ldenv pnpm run --filter ./subgraph deploy:build @@MODE @@
    -> ldrun pnpm run --filter ./subgraph deploy:build @@MODE @@
  package.json "subgraph:deploy:local": ldenv pnpm run --filter ./subgraph deploy:local:build @@MODE @@
    -> ldrun pnpm run --filter ./subgraph deploy:local:build @@MODE @@
  package.json "subgraph:deploy:local:watch": ldenv pnpm run --filter ./subgraph deploy:local:watch
    -> ldrun pnpm run --filter ./subgraph deploy:local:watch
  package.json "subgraph:schema:watch": ldenv pnpm run --filter ./subgraph schema:watch
    -> ldrun pnpm run --filter ./subgraph schema:watch
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
  package.json "zellij": expand-vars zellij-launcher a $npm_package_name || (pnpm contracts:compile && expand-vars ldenv -d localhost zellij -n dev/zellij.kdl -s $npm_package_name)
    -> expand-vars zellij-launcher a $npm_package_name || (pnpm contracts:compile && expand-vars ldrun -d localhost zellij -n dev/zellij.kdl -s $npm_package_name)
  subgraph/package.json "generate": ldenv wait-on ../contracts/deployments/@@MODE ~~ node generate.cjs ../contracts/deployments/@@MODE ~~ @@
    -> ldenv wait-on ../contracts/deployments/@@MODE ~~ node generate.cjs ../contracts/deployments/@@MODE @@
  subgraph/package.json "generate:codegen": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen @@
  subgraph/package.json "create:local": ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph create --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME ~~
    -> ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph create --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME
  subgraph/package.json "remove:local": ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph remove --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME ~~
    -> ldenv wait-on http://@@GRAPH_NODE_GRAPHQL ~~ graph remove --node @@GRAPH_DEPLOY_ENDPOINT @@SUBGRAPH_NAME
  subgraph/package.json "deploy:local:build": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm deploy:local ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm deploy:local @@
  subgraph/package.json "schema:watch": ldenv wait-on subgraph.yaml ~~ as-soon -w schema.graphql pnpm codegen ~~
    -> ldenv wait-on subgraph.yaml ~~ as-soon -w schema.graphql pnpm codegen
  subgraph/package.json "deploy:build": ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy @@MODE ~~ @@
    -> ldenv -m localhost pnpm generate @@MODE ~~ pnpm codegen ~~ pnpm run deploy @@MODE @@
  contracts/package.json "compile" (got root values through the root ldenv): hardhat compile
    -> ldenv hardhat compile
  contracts/package.json "test" (got root values through the root ldenv): hardhat test
    -> ldenv hardhat test
  contracts/package.json "typescript" (got root values through the root ldenv): tsc
    -> ldenv tsc
  subgraph/package.json "codegen" (got root values through the root ldenv): graph codegen
    -> ldenv graph codegen
  common-lib/package.json "build" (got root values through the root ldenv): tsc -p tsconfig.json
    -> ldenv tsc -p tsconfig.json
  booking-service/.env: created, declares LDENV_BASE_FOLDER=..
  contracts/.env: declares LDENV_BASE_FOLDER=..
  subgraph/.env: created, declares LDENV_BASE_FOLDER=..
  web/.env: declares LDENV_BASE_FOLDER=..
  common-lib/.env: created, declares LDENV_BASE_FOLDER=..
  VALUES booking-service [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES booking-service [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES booking-service [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES booking-service [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES booking-service [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES booking-service [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES booking-service [no mode] DATA_DOG_API_KEY: undefined -> ""
  VALUES common-lib [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES common-lib [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES common-lib [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES common-lib [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES common-lib [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES common-lib [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES common-lib [no mode] DATA_DOG_API_KEY: undefined -> ""
  VALUES contracts [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES contracts [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES contracts [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES contracts [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES contracts [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES contracts [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES contracts [no mode] DATA_DOG_API_KEY: undefined -> ""
  VALUES subgraph [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES subgraph [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES subgraph [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES subgraph [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES subgraph [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES subgraph [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES subgraph [no mode] DATA_DOG_API_KEY: undefined -> ""
  VALUES web [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES web [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES web [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES web [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES web [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES web [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES web [no mode] DATA_DOG_API_KEY: undefined -> ""
  VALUES web [localhost] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES web [localhost] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES web [localhost] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES web [localhost] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES web [localhost] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES web [localhost] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES web [localhost] DATA_DOG_API_KEY: undefined -> ""
value comparison (direct runs, 0.6 -> 0.8): 42 difference(s)
```

## jolly-roger

```
8 change(s) in jolly-roger
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## mandalas

```
20 change(s) in mandalas
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:node:local": ldenv pnpm run --filter ./contracts node:local
    -> ldrun pnpm run --filter ./contracts node:local
  package.json "contracts:deploy": ldenv pnpm run --filter ./contracts deploy @@MODE @@
    -> ldrun pnpm run --filter ./contracts deploy @@MODE @@
  package.json "contracts:deploy:watch": ldenv pnpm run --filter ./contracts deploy:watch @@MODE @@
    -> ldrun pnpm run --filter ./contracts deploy:watch @@MODE @@
  package.json "contracts:fork:deploy": ldenv pnpm run --filter ./contracts fork:deploy @@MODE @@
    -> ldrun pnpm run --filter ./contracts fork:deploy @@MODE @@
  package.json "contracts:test": ldenv pnpm run --filter ./contracts test
    -> ldrun pnpm run --filter ./contracts test
  package.json "contracts:execute": ldenv pnpm run --filter ./contracts execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts execute @@MODE @@
  package.json "contracts:fork:execute": ldenv pnpm run --filter ./contracts fork:execute @@MODE @@
    -> ldrun pnpm run --filter ./contracts fork:execute @@MODE @@
  package.json "contracts:verify": ldenv pnpm run --filter ./contracts verify @@MODE @@
    -> ldrun pnpm run --filter ./contracts verify @@MODE @@
  package.json "contracts:compile": ldenv pnpm --filter ./contracts compile
    -> ldrun pnpm --filter ./contracts compile
  package.json "contracts:compile:watch": ldenv pnpm --filter ./contracts compile:watch
    -> ldrun pnpm --filter ./contracts compile:watch
  package.json "contracts:build:watch": ldenv pnpm --filter ./contracts typescript:watch
    -> ldrun pnpm --filter ./contracts typescript:watch
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
  package.json "zellij": expand-vars zellij-launcher a $npm_package_name || expand-vars ldenv -d localhost zellij -n dev/zellij.kdl -s $npm_package_name
    -> expand-vars zellij-launcher a $npm_package_name || expand-vars ldrun -d localhost zellij -n dev/zellij.kdl -s $npm_package_name
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## voxlings

```
8 change(s) in voxlings
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## infinite-gambit

```
8 change(s) in infinite-gambit
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## template-commit-reveal

```
8 change(s) in template-commit-reveal
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  dev/zellij-remote-chain.kdl: ldenv commands rewritten
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldrun pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldrun --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldrun -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
  package.json "remote-chain": ldenv -d localhost pnpm run zellij-remote-chain @@
    -> ldrun -d localhost pnpm run zellij-remote-chain @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

