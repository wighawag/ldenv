# Migration dry run (ldenv 0.6/0.7 to 0.8)

Output of `node scripts/migrate-0.8.mjs <copy> --compare` on copies of the projects (checkouts as of 2026-12-02, gitignored `.local` files included, `node_modules` excluded). Nothing was applied to the real repositories. `VALUES` lines compare a DIRECT run in each folder with `.env` files, ldenv 0.6 before the migration against 0.8 after it; `undefined -> x` means the folder now receives the root value directly (it used to get it only through an ldenv at the root).

## catacombs

```
13 change(s) in catacombs
  common/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  contracts/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  contracts/package.json "fork:execute": ROCKETH_SKIP_ESBUILD=true ldenv -m localhost tsx @=HARDHAT_FORK=@@MODE @@
    -> ROCKETH_SKIP_ESBUILD=true ldenv -m localhost HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile && ldenv hardhat @=HARDHAT_FORK=@@MODE --network @@MODE deploy @@
    -> pnpm compile && ldenv HARDHAT_FORK=@@MODE hardhat --network @@MODE deploy @@
  contracts-js/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  indexer/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  indexer/package.json "serve": ldenv eis run -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI -p ./dist/index.cjs --disable-cache --deployments ../contracts/deployments/@@MODE @@
    -> ldenv eis run -n @@{ETH_NODE_URI_@@MODE,ETH_NODE_URI} -p ./dist/index.cjs --disable-cache --deployments ../contracts/deployments/@@MODE @@
  indexer/package.json "index": ldenv ei -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI -p ./dist/index.cjs -d src/contracts.ts -f indexed/@@MODE@:.json @@
    -> ldenv ei -n @@{ETH_NODE_URI_@@MODE,ETH_NODE_URI} -p ./dist/index.cjs -d src/contracts.ts -f indexed/@@MODE.json @@
  package.json "indexer:build": ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build ~~ @@
    -> ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build @@
  package.json "indexer:index": ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index-to-file -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI@:''@: -d src/contracts.ts -f ../web/static/indexed-states/@@MODE ~~ @@
    -> ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index-to-file -n @@{ETH_NODE_URI_@@MODE,ETH_NODE_URI:-} -d src/contracts.ts -f ../web/static/indexed-states/@@MODE @@
  package.json "attach": ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach @@
  package.json "build": ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./contracts-js build ~~ pnpm run --filter ./web build ~~ @@
    -> ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./contracts-js build ~~ pnpm run --filter ./web build @@
  web/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  VALUES contracts [no mode] ETH_NODE_URI_localhost: "http://127.0.0.1:8545" -> "http://localhost:8545"
value comparison (direct runs, 0.6 -> 0.8): 1 difference(s)
```

## stratagems

```
10 change(s) in stratagems
  common/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  contracts/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  contracts/package.json "fork:execute": ldenv -m localhost tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv -m localhost HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile && ldenv hardhat @=HARDHAT_FORK=@@MODE --network @@MODE deploy @@
    -> pnpm compile && ldenv HARDHAT_FORK=@@MODE hardhat --network @@MODE deploy @@
  indexer/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  package.json "indexer:build": ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build ~~ @@
    -> ldenv pnpm run contracts:export @@MODE ~~ pnpm run --filter ./common build ~~ pnpm run --filter ./indexer build @@
  package.json "indexer:index": ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index --mode @@MODE -n @@ETH_NODE_URI_:MODE,ETH_NODE_URI@:''@: ~~ @@
    -> ldenv pnpm run indexer:build @@MODE ~~ pnpm --filter ./indexer index --mode @@MODE -n @@{ETH_NODE_URI_@@MODE,ETH_NODE_URI:-} @@
  package.json "attach": ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm run indexer:index @@MODE ~~ pnpm run zellij-attach @@
  package.json "build": ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./web build ~~ @@
    -> ldenv -d sepolia pnpm run indexer:index @@MODE ~~ pnpm run --filter ./web build @@
  web/.env: ENV_ROOT_FOLDER -> ENV_OVERRIDE_FOLDER
  NOTE @@MODE.db: 0.7 read the variable "MODE.db", 0.8 reads MODE followed by ".db"
  VALUES contracts [no mode] ETH_NODE_URI_localhost: "http://127.0.0.1:8545" -> "http://localhost:8545"
value comparison (direct runs, 0.6 -> 0.8): 1 difference(s)
```

## mirror-etherplay-conquest-eth

```
17 change(s) in mirror-etherplay-conquest-eth
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": pnpm compile --build-profile production && ldenv hardhat @=HARDHAT_FORK=@@MODE deploy @@
    -> pnpm compile --build-profile production && ldenv HARDHAT_FORK=@@MODE hardhat deploy @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  contracts/package.json "execute": ldenv tsx @=HARDHAT_NETWORK=@@MODE @@
    -> ldenv HARDHAT_NETWORK=@@MODE tsx @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build ~~ pnpm contracts:export @@MODE --json ../web/src/lib/contracts.json ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build ~~ pnpm contracts:export @@MODE --json ../web/src/lib/contracts.json ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE ~~ pnpm run zellij-attach @@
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
  contracts/.env: created, declares ENV_OVERRIDE_FOLDER=..
  subgraph/.env: declares ENV_OVERRIDE_FOLDER=..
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
value comparison (direct runs, 0.6 -> 0.8): 42 difference(s)
```

## bleeps

```
19 change(s) in bleeps
  booking-service/package.json "dev": ldenv -d localhost wait-on ../contracts/deployments/@@MODE@:@:/BleepsInitialSale.json ~~ pnpm generate @@MODE ~~ wrangler dev --port 8787 ~~ @@
    -> ldenv -d localhost wait-on ../contracts/deployments/@@{MODE:-}/BleepsInitialSale.json ~~ pnpm generate @@MODE ~~ wrangler dev --port 8787 @@
  booking-service/package.json "deploy": ldenv pnpm generate @@MODE ~~ wrangler deploy ~~ @@
    -> ldenv pnpm generate @@MODE ~~ wrangler deploy @@
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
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
  booking-service/.env: created, declares ENV_OVERRIDE_FOLDER=..
  contracts/.env: declares ENV_OVERRIDE_FOLDER=..
  subgraph/.env: created, declares ENV_OVERRIDE_FOLDER=..
  web/.env: declares ENV_OVERRIDE_FOLDER=..
  VALUES booking-service [no mode] SUBGRAPH_NAME: undefined -> "bleeps/bleeps"
  VALUES booking-service [no mode] GRAPH_DEPLOY_ENDPOINT: undefined -> "http://127.0.0.1:8020"
  VALUES booking-service [no mode] GRAPH_NODE_GRAPHQL: undefined -> "127.0.0.1:8000"
  VALUES booking-service [no mode] IPFS_URL: undefined -> "http://127.0.0.1:5001"
  VALUES booking-service [no mode] SUBGRAPH_DEPLOY_KEY: undefined -> ""
  VALUES booking-service [no mode] BOOKING_SERVICE_ETHEREUM_NODE: undefined -> "http://127.0.0.1:8545"
  VALUES booking-service [no mode] DATA_DOG_API_KEY: undefined -> ""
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
value comparison (direct runs, 0.6 -> 0.8): 35 difference(s)
```

## jolly-roger

```
6 change(s) in jolly-roger
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## mandalas

```
6 change(s) in mandalas
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm common:build ~~ pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## voxlings

```
6 change(s) in voxlings
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## infinite-gambit

```
6 change(s) in infinite-gambit
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```

## template-commit-reveal

```
6 change(s) in template-commit-reveal
  contracts/package.json "fork:execute": ldenv tsx @=HARDHAT_FORK=@@MODE @@
    -> ldenv HARDHAT_FORK=@@MODE tsx @@
  contracts/package.json "fork:deploy": ldenv pnpm @=HARDHAT_FORK=@@MODE compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used ~~ @@
    -> ldenv HARDHAT_FORK=@@MODE pnpm compile --build-profile production ~~ pnpm hardhat --network fork deploy --report-gas-used @@
  contracts/package.json "docgen": ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route ~~ @@
    -> ldenv -m default pnpm run deploy @@MODE --save-deployments true --skip-prompts ~~ pnpm rocketh-doc -e @@MODE --except-suffix _Implementation,_Proxy,_Router,_Route @@
  package.json "contracts:build": ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts ~~ @@
    -> ldenv pnpm --filter ./contracts compile ~~ pnpm --filter ./contracts typescript ~~ pnpm --filter ./contracts export @@MODE --ts ../web/src/lib/deployments.ts @@
  package.json "build": ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE ~~ @@
    -> ldenv --git -d localhost pnpm contracts:build @@MODE ~~ pnpm web:build @@MODE @@
  package.json "attach": ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach ~~ @@
    -> ldenv -d localhost pnpm contracts:export @@MODE --ts ../web/src/lib/deployments.ts ~~ pnpm run zellij-attach @@
value comparison (direct runs, 0.6 -> 0.8): 0 difference(s)
```
