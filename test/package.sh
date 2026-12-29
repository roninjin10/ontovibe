#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
case $# in
  0) npm pack --silent --pack-destination "$tmp" ;;
  1) cp "$1" "$tmp/ontovibe-candidate.tgz" ;;
  *) echo "Usage: bash test/package.sh [package.tgz]" >&2; exit 2 ;;
esac
cp examples/ecommerce.onto "$tmp/"
sed 's|../dist/examples/|./dist/|' test/consumer.ts > "$tmp/consumer.ts"
cd "$tmp"
printf '{"private":true,"type":"module"}\n' > package.json
npm install --no-fund --no-audit ./ontovibe-*.tgz
node_modules/.bin/ontovibe prompt | grep 'name: ontovibe'
node_modules/.bin/ontovibe check ecommerce.onto
node_modules/.bin/ontovibe build ecommerce.onto
node_modules/.bin/tsc --skipLibCheck --strict --module nodenext --target es2023 --noEmit consumer.ts
node --input-type=module <<'JS'
import { orderTotal } from "./dist/ecommerce.onto.js"
import assert from "node:assert/strict"
assert.equal(orderTotal({items:[{units:2,cents:42}]}),84)
JS
