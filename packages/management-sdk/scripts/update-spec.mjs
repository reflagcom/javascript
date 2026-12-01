// Downloads the latest Management API spec into openapi.json.
// Builds generate the client from this committed file, so a spec update is a
// reviewable change. Run `yarn update-spec && yarn generate`, then commit both.
import { writeFile } from "node:fs/promises";

const url = "https://app.reflag.com/openapi.json";
const res = await fetch(url);
if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
const spec = await res.json();
await writeFile("openapi.json", `${JSON.stringify(spec, null, 2)}\n`);
console.log(
  `Updated openapi.json (OpenAPI ${spec.openapi}, ${spec.info?.version})`,
);
